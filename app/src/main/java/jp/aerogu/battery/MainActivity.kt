package jp.aerogu.battery

import android.Manifest
import android.app.Activity
import android.appwidget.AppWidgetManager
import android.bluetooth.BluetoothManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.Toast
import android.window.OnBackInvokedDispatcher
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors

/** Hosts the screens of studio/src/app.ts and gives them the phone's functions. */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var store: BatteryStore
    private lateinit var link: StudioLink
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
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

    override fun onResume() {
        super.onResume()
        script("window.__aeroguResume&&window.__aeroguResume()")
    }

    override fun onPause() {
        script("window.__aeroguPause&&window.__aeroguPause()")
        super.onPause()
    }

    override fun onDestroy() {
        link.stop()
        worker.shutdownNow()
        web.destroy()
        super.onDestroy()
    }

    /** Declared in the manifest: the page keeps running and only changes its colors. */
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        val ground = getColor(R.color.app_background)
        web.setBackgroundColor(ground)
        window.decorView.setBackgroundColor(ground)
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
        if (requestCode != REQUEST_DRIVE) return
        val uri = if (resultCode == RESULT_OK) data?.data ?: Uri.EMPTY else Uri.EMPTY
        Thread { flasher.answer(uri) }.start()
    }

    private fun script(code: String) {
        main.post { if (!isDestroyed) web.evaluateJavascript(code, null) }
    }

    private fun toast(text: String) = Toast.makeText(this, text, Toast.LENGTH_LONG).show()

    private fun parsed(json: String?): Any = json?.let { JSONObject(it) } ?: JSONObject.NULL

    private fun slots() = JSONArray(store.slots.map {
        JSONObject().put("label", it.label).put("percent", it.percent ?: JSONObject.NULL)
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
                .download(argument.getString("repo"), argument.getLong("artifact"), firmware)
            JSONObject().put("files", JSONArray(files))
        } catch (e: java.io.IOException) {
            JSONObject().put("files", JSONArray()).put("error", e.message ?: "ダウンロードできません")
        }
        "flash" -> try {
            val file = firmware.listFiles().orEmpty().first { it.name == argument.getString("file") }
            JSONObject().put("ok", true).put("message", flasher.flash(file))
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("message", e.message ?: "書き込めませんでした")
        }
        else -> throw IllegalArgumentException(kind)
    }

    private fun readBattery(done: (JSONObject) -> Unit) {
        BatteryReader(this).read(store.address.orEmpty(), 20_000L) { outcome ->
            store.record(outcome)
            BatteryWidget.render(this, outcome.error)
            done(JSONObject().put("slots", slots()).put("error", outcome.error ?: JSONObject.NULL))
        }
    }

    inner class Bridge {
        @JavascriptInterface
        fun info(): String = JSONObject()
            .put("dark", BundledWeb.isDark(this@MainActivity))
            .put("permission", BatteryReader.hasPermission(this@MainActivity))
            .put("bluetooth", bluetoothOn())
            .put("devices", devices())
            .put("address", store.address ?: JSONObject.NULL)
            .put("name", store.name.orEmpty())
            .put("hasToken", TokenVault(this@MainActivity).load() != null)
            .put("slots", slots())
            .put("target", parsed(store.load("target")))
            .put("job", parsed(store.load("work")))
            .put("project", parsed(store.load("project")))
            .toString()

        @JavascriptInterface
        fun select(address: String, name: String) {
            store.select(address, name)
            main.post { BatteryWidget.render(this@MainActivity) }
        }

        /** Work is kept per keyboard; "null" clears it. */
        @JavascriptInterface
        fun save(address: String, key: String, json: String) {
            val name = mapOf("target" to "target", "job" to "work", "project" to "project")[key] ?: return
            store.save(address, name, json.takeIf { it != "null" })
        }

        @JavascriptInterface
        fun setToken(token: String) = TokenVault(this@MainActivity).save(token)

        @JavascriptInterface
        fun openUrl(url: String) {
            if (!url.startsWith("https://github.com/")) return
            main.post { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
        }

        @JavascriptInterface
        fun addWidget() {
            main.post {
                val manager = AppWidgetManager.getInstance(this@MainActivity)
                val widget = ComponentName(this@MainActivity, BatteryWidget::class.java)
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
                    this@MainActivity.askPermission()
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
        fun call(id: Int, kind: String, argument: String) {
            val done = { result: JSONObject -> script("window.__aeroguApp($id,$result)") }
            if (kind == "battery") main.post { readBattery(done) }
            else worker.execute { done(perform(kind, JSONObject(argument))) }
        }
    }

    private companion object {
        const val REQUEST_DRIVE = 1
        const val REQUEST_BLUETOOTH = 2
    }
}
