package jp.aerogu.battery

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Window
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors

/** From edited keys to flashed firmware; the steps live in studio/src/apply.ts. */
class ApplyActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var store: BatteryStore
    private var link: StudioLink? = null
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
        requestWindowFeature(Window.FEATURE_NO_TITLE)
        store = BatteryStore(this)
        val address = store.address ?: return finish()
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        web = BundledWeb(this, "apply").create()
        link = StudioLink(this, web, address).also { web.addJavascriptInterface(it, "AeroguBle") }
        web.addJavascriptInterface(Bridge(), "AeroguApp")
        web.loadUrl("${BundledWeb.ORIGIN}/index.html")
    }

    override fun onDestroy() {
        link?.stop()
        worker.shutdownNow()
        if (::web.isInitialized) web.destroy()
        super.onDestroy()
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

    private fun github() = Github(TokenVault(this).load().orEmpty())

    inner class Bridge {
        @JavascriptInterface
        fun info(): String = JSONObject()
            .put("device", store.name.orEmpty())
            .put("keymap", store.keymap?.let { JSONObject(it) } ?: JSONObject.NULL)
            .put("target", store.target?.let { JSONObject(it) } ?: JSONObject.NULL)
            .put("job", store.job?.let { JSONObject(it) } ?: JSONObject.NULL)
            .put("hasToken", TokenVault(this@ApplyActivity).load() != null)
            .toString()

        @JavascriptInterface
        fun setToken(token: String) = TokenVault(this@ApplyActivity).save(token)

        @JavascriptInterface
        fun saveTarget(json: String) = store.setTarget(json)

        @JavascriptInterface
        fun saveJob(json: String) = store.setJob(json.takeIf { it != "null" })

        @JavascriptInterface
        fun openUrl(url: String) {
            if (!url.startsWith("https://github.com/")) return
            main.post { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
        }

        @JavascriptInterface
        fun close() { main.post { finish() } }

        @JavascriptInterface
        fun call(id: Int, kind: String, argument: String) {
            worker.execute {
                val result = perform(kind, JSONObject(argument))
                script("window.__aeroguApp($id,$result)")
            }
        }
    }

    private companion object {
        const val REQUEST_DRIVE = 1
    }
}
