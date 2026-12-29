package jp.aerogu.battery

import android.Manifest
import android.app.Activity
import android.appwidget.AppWidgetManager
import android.bluetooth.BluetoothManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.provider.Settings
import android.util.Base64
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.Toast
import android.window.OnBackInvokedDispatcher
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/** Hosts the screens of studio/src/app.ts and gives them the phone's functions. */
class StudioActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var store: BatteryStore
    private lateinit var link: StudioLink
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private var resumed = false
    @Volatile private var opening: String? = null
    private val picked = LinkedBlockingQueue<List<Uri>>()
    private val usb by lazy { UsbLink(applicationContext) }
    private val firmware by lazy { File(filesDir, "firmware") }
    private val flasher by lazy {
        Flasher(this, { intent ->
            main.post {
                @Suppress("DEPRECATION")
                startActivityForResult(intent, REQUEST_DRIVE)
            }
        }, { text -> script("window.__aeroguProgress(${JSONObject.quote(text)})") })
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = BatteryStore(this)
        if (savedInstanceState == null) opening = screenOf(intent)
        web = BundledWeb(this, "ui").create()
        link = StudioLink(this, web)
        web.addJavascriptInterface(link, "AeroguBle")
        web.addJavascriptInterface(Bridge(), "AeroguApp")
        web.loadUrl("${BundledWeb.ORIGIN}/index.html")
        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT
            ) { back() }
        }
        BatteryJob.schedule(this)
        if (!BatteryReader.hasPermission(this)) askPermission()
    }

    /** A widget's button was pressed: the page asks for it through info(). */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        opening = screenOf(intent)
    }

    private fun screenOf(intent: Intent?): String? =
        intent?.action?.takeIf { it.startsWith(OPEN) }?.removePrefix(OPEN)

    override fun onResume() {
        super.onResume()
        resumed = true
        script("window.__aeroguResume&&window.__aeroguResume()")
        if (store.live) BatteryService.sync(this)
    }

    override fun onPause() {
        resumed = false
        BatteryLive.release(this)
        script("window.__aeroguPause&&window.__aeroguPause()")
        super.onPause()
    }

    override fun onDestroy() {
        BatteryLive.release(this)
        link.stop()
        worker.shutdownNow()
        usb.close()
        web.destroy()
        super.onDestroy()
    }

    /** Declared in the manifest: the page keeps running and only changes its colors. */
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        showTheme()
    }

    private fun showTheme() {
        web.setBackgroundColor(BundledWeb.ground(this))
        BundledWeb.fitTheme(this)
        script("window.__aeroguTheme&&window.__aeroguTheme(${BundledWeb.isDark(this)})")
    }

    @Deprecated("Only called below Android 13")
    override fun onBackPressed() = back()

    private fun back() {
        web.evaluateJavascript("window.__aeroguBack?window.__aeroguBack():false") { handled ->
            if (handled != "true") finish()
        }
    }

    private fun askPermission() =
        requestPermissions(arrayOf(Manifest.permission.BLUETOOTH_CONNECT), REQUEST_BLUETOOTH)

    override fun onRequestPermissionsResult(
        requestCode: Int, permissions: Array<out String>, grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        BatteryWidget.render(this)
        script("window.__aeroguResume&&window.__aeroguResume()")
    }

    @Deprecated("The framework offers no replacement without androidx")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        val uri = if (resultCode == RESULT_OK) data?.data ?: Uri.EMPTY else Uri.EMPTY
        if (requestCode == REQUEST_FILE) {
            val many = data?.clipData?.let { clip -> (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri } }
            picked.offer(if (resultCode == RESULT_OK && !many.isNullOrEmpty()) many else listOf(uri))
        }
        if (requestCode != REQUEST_DRIVE) return
        Thread { flasher.answer(uri) }.start()
    }

    private fun script(code: String) {
        main.post { if (!isDestroyed) web.evaluateJavascript(code, null) }
    }

    private fun toast(text: String) = Toast.makeText(this, text, Toast.LENGTH_LONG).show()

    private fun parsed(json: String?): Any = json?.let { JSONObject(it) } ?: JSONObject.NULL

    private fun slots() = JSONArray(store.slots.map {
        JSONObject().put("label", it.label).put("percent", it.shown ?: JSONObject.NULL)
            .put("fresh", it.fresh).put("low", it.low).put("unstable", it.unstable)
            .put("timeMs", it.timeMs)
    })

    private fun devices(): JSONArray = try {
        val adapter = (getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
        JSONArray(adapter?.bondedDevices.orEmpty()
            .map { it.address to (it.name ?: it.address) }.sortedBy { it.second }
            .map { (address, name) -> JSONObject().put("address", address).put("name", name) })
    } catch (e: SecurityException) {
        JSONArray()
    }

    private fun bluetoothOn() =
        (getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter?.isEnabled == true

    private fun github() = Github(TokenVault(this).load().orEmpty())

    /** Slow work, on the worker thread. */
    private fun perform(kind: String, argument: JSONObject): JSONObject = when (kind) {
        "github" -> {
            val reply = try {
                github().request(
                    argument.getString("method"), argument.getString("path"),
                    if (argument.isNull("body")) null else argument.getString("body")
                )
            } catch (e: java.io.IOException) {
                Github.Reply(0, "")
            }
            JSONObject().put("status", reply.status).put("body", reply.body)
        }
        "download" -> try {
            val files = github()
                .download(
                    argument.getString("repo"), argument.getLong("artifact"),
                    if (argument.isNull("digest")) null else argument.getString("digest"), firmware
                )
            JSONObject().put("files", JSONArray(files))
        } catch (e: java.io.IOException) {
            JSONObject().put("files", JSONArray()).put("error", e.message ?: "ダウンロードできません")
        }
        "image" -> try {
            val data = firmwareFile(argument.getString("file")).readBytes()
            Uf2.check(data)?.let { throw java.io.IOException(it) }
            JSONObject().put("data", Base64.encodeToString(data, Base64.NO_WRAP))
        } catch (e: java.io.IOException) {
            JSONObject().put("error", e.message ?: "FWのファイルを読めません")
        }
        "pickFile" -> pickFile()
        "usbList" -> JSONObject().put("devices", usb.list())
        "usbOpen" -> usb.open(argument.getString("name"))
        "usbTouch" -> usb.touch(argument.getString("name"))
        "usbWrite" -> usb.write(Base64.decode(argument.getString("data"), Base64.DEFAULT))
        "usbRead" -> usb.read(argument.getInt("timeout"))
        "usbClose" -> JSONObject().also { usb.close() }
        "flash" -> try {
            val file = firmwareFile(argument.getString("file"))
            JSONObject().put("ok", true).put("message", flasher.flash(file))
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("message", e.message ?: "書き込めませんでした")
        }
        else -> throw IllegalArgumentException(kind)
    }

    private fun firmwareFile(name: String): File =
        firmware.listFiles().orEmpty().firstOrNull { it.name == name }
            ?: throw java.io.IOException("FWのファイルがありません。はじめからやり直してください")

    /** Copies one or both halves' files of the user's choice to where the downloaded ones go. */
    private fun pickFile(): JSONObject {
        picked.clear()
        main.post {
            val intent = Intent(Intent.ACTION_OPEN_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            @Suppress("DEPRECATION")
            startActivityForResult(intent, REQUEST_FILE)
        }
        val uris = picked.poll(10, TimeUnit.MINUTES).orEmpty().filter { it != Uri.EMPTY }
        if (uris.isEmpty()) return JSONObject()
        return try {
            if (uris.size > 2) throw java.io.IOException("一度に選べるのは、左右の2つまでです")
            val files = LinkedHashMap<String, ByteArray>()
            for (uri in uris) {
                val (name, data) = readUf2(uri)
                if (files.put(name, data) != null) throw java.io.IOException("同じ名前のファイルが2つあります")
            }
            firmware.deleteRecursively()
            firmware.mkdirs()
            for ((name, data) in files) File(firmware, name).writeBytes(data)
            JSONObject().put("files", JSONArray(files.map { JSONObject().put("name", it.key).put("size", it.value.size) }))
        } catch (e: Exception) {
            JSONObject().put("error", (e as? java.io.IOException)?.message ?: "ファイルを読めません")
        }
    }

    private fun readUf2(uri: Uri): Pair<String, ByteArray> {
        val name = contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
            ?.use { if (it.moveToFirst()) it.getString(0) else null }
            ?.replace(Regex("[/\\\\]"), "_") ?: "firmware.uf2"
        val out = java.io.ByteArrayOutputStream()
        contentResolver.openInputStream(uri)!!.use { input ->
            val part = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(part)
                if (n < 0) break
                out.write(part, 0, n)
                if (out.size() > MAX_FILE) throw java.io.IOException("ファイルが大きすぎます")
            }
        }
        val data = out.toByteArray()
        Uf2.check(data)?.let { throw java.io.IOException("$name: $it") }
        return name to data
    }

    private fun readBattery(done: (JSONObject) -> Unit) {
        BatteryReader(this).read(store.address.orEmpty(), 20_000L) { outcome ->
            store.record(outcome)
            BatteryWidget.render(this, outcome.error.takeUnless { outcome.busy })
            done(JSONObject().put("slots", slots()).put("error", outcome.error ?: JSONObject.NULL))
        }
    }

    inner class Bridge {
        @JavascriptInterface
        fun info(): String = JSONObject()
            .put("theme", store.theme)
            .put("look", store.look.let { JSONObject().put("color", it.color).put("clear", it.clear) })
            .put("icon", AppIcon.current(this@StudioActivity))
            .put("live", store.live).put("minutes", store.minutes)
            .put("dark", BundledWeb.isDark(this@StudioActivity))
            .put("open", opening ?: JSONObject.NULL).also { opening = null }
            .put("permission", BatteryReader.hasPermission(this@StudioActivity))
            .put("bluetooth", bluetoothOn())
            .put("devices", devices())
            .put("address", store.address ?: JSONObject.NULL)
            .put("name", store.name.orEmpty())
            .put("hasToken", TokenVault(this@StudioActivity).load() != null)
            .put("slots", slots())
            .put("target", parsed(store.load("target")))
            .put("job", parsed(store.load("work")))
            .put("project", parsed(store.load("project")))
            .put("versions", parsed(store.load("versions")))
            .put("hosts", parsed(store.load("hosts")))
            .toString()

        @JavascriptInterface
        fun select(address: String, name: String) {
            store.select(address, name)
            main.post {
                BatteryWidget.render(this@StudioActivity)
                BatteryLive.restart()
            }
        }

        /** The home screen is open: new values arrive in window.__aeroguBattery. */
        @JavascriptInterface
        fun watch(on: Boolean) {
            main.post {
                if (!on || !resumed) return@post BatteryLive.release(this@StudioActivity)
                BatteryLive.hold(this@StudioActivity, this@StudioActivity) { error ->
                    val state = JSONObject().put("slots", slots()).put("error", error ?: JSONObject.NULL)
                    script("window.__aeroguBattery&&window.__aeroguBattery($state)")
                }
            }
        }

        /** How often the widgets get new values: minutes, or 0 for real time. */
        @JavascriptInterface
        fun setWidgetTime(minutes: Int) {
            val on = minutes == 0
            store.live = on
            if (minutes in BatteryJob.CHOICES) store.minutes = minutes
            main.post {
                BatteryJob.schedule(this@StudioActivity)
                // Without this permission it works all the same, only the notification stays hidden.
                if (on && Build.VERSION.SDK_INT >= 33 &&
                    checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                ) requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQUEST_NOTIFICATIONS)
                BatteryService.sync(this@StudioActivity)
            }
        }

        /** Only what the user asked to copy: the report of the diagnosis screen. */
        @JavascriptInterface
        fun copy(text: String) {
            main.post {
                getSystemService(android.content.ClipboardManager::class.java)
                    .setPrimaryClip(android.content.ClipData.newPlainText("aerogu Studio", text))
            }
        }

        /** Work is kept per keyboard; "null" clears it. */
        @JavascriptInterface
        fun save(address: String, key: String, json: String) {
            val name = mapOf("target" to "target", "job" to "work", "project" to "project", "versions" to "versions", "widget" to "widget", "hosts" to "hosts")[key]
                ?: return
            store.save(address, name, json.takeIf { it != "null" })
            if (key == "widget") main.post { BatteryWidget.render(this@StudioActivity) }
        }

        /** [color]: "#rrggbb", or empty for the armor. [clear]: 0 to 100. */
        @JavascriptInterface
        fun setWidgetLook(color: String, clear: Int) {
            store.look = WidgetLook.of(color, clear)
            main.post { BatteryWidget.render(this@StudioActivity) }
        }

        /** What a widget would look like: a PNG in base64. */
        @JavascriptInterface
        fun widgetPicture(color: String, clear: Int): String {
            val out = java.io.ByteArrayOutputStream()
            BatteryWidget.sample(this@StudioActivity, WidgetLook.of(color, clear))
                .compress(android.graphics.Bitmap.CompressFormat.PNG, 100, out)
            return android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP)
        }

        @JavascriptInterface
        fun setIcon(name: String) = AppIcon.choose(this@StudioActivity, name)

        @JavascriptInterface
        fun setTheme(theme: String) {
            if (theme !in setOf("auto", "light", "dark")) return
            store.theme = theme
            main.post {
                showTheme()
                BatteryWidget.render(this@StudioActivity)
            }
        }

        @JavascriptInterface
        fun setToken(token: String) = TokenVault(this@StudioActivity).save(token)

        @JavascriptInterface
        fun openUrl(url: String) {
            if (!url.startsWith("https://github.com/")) return
            main.post { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
        }

        /** Removing a pairing on the phone's side is up to the user. */
        @JavascriptInterface
        fun openBluetooth() {
            main.post { startActivity(Intent(Settings.ACTION_BLUETOOTH_SETTINGS)) }
        }

        @JavascriptInterface
        fun addWidget(size: String) {
            main.post {
                val manager = AppWidgetManager.getInstance(this@StudioActivity)
                val widget = ComponentName(this@StudioActivity, BatteryWidget.SIZES[size] ?: return@post)
                if (!manager.isRequestPinAppWidgetSupported ||
                    !manager.requestPinAppWidget(widget, null, null)
                ) toast("ホーム画面の長押し→ウィジェットから追加してください。")
            }
        }

        @JavascriptInterface
        fun askPermission() {
            main.post {
                // After two refusals Android shows no dialog any more.
                if (shouldShowRequestPermissionRationale(Manifest.permission.BLUETOOTH_CONNECT)) {
                    this@StudioActivity.askPermission()
                } else {
                    startActivity(
                        Intent(
                            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.fromParts("package", packageName, null)
                        )
                    )
                }
            }
        }

        @JavascriptInterface
        fun keepAwake(on: Boolean) {
            main.post {
                val flag = WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                if (on) window.addFlags(flag) else window.clearFlags(flag)
            }
        }

        @JavascriptInterface
        fun stopDrive() = flasher.stop()

        @JavascriptInterface
        fun call(id: Int, kind: String, argument: String) {
            val done = { result: JSONObject -> script("window.__aeroguApp($id,$result)") }
            if (kind == "battery") main.post { readBattery(done) }
            else worker.execute { done(perform(kind, JSONObject(argument))) }
        }
    }

    companion object {
        /** Followed by the name of a screen in studio/src/app.ts. */
        const val OPEN = "jp.aerogu.battery.OPEN_"
        private const val REQUEST_DRIVE = 1
        private const val REQUEST_BLUETOOTH = 2
        private const val REQUEST_FILE = 3
        private const val REQUEST_NOTIFICATIONS = 4
        private const val MAX_FILE = 4 * 1024 * 1024
    }
}
