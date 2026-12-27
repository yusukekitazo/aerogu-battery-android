package jp.aerogu.battery

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Window
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.Toast

/** DYA Studio on the paired keyboard. Keys can be tried out, never stored. */
class StudioActivity : Activity() {
    private lateinit var web: WebView
    private var link: StudioLink? = null
    private var lastNotice = 0L

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        requestWindowFeature(Window.FEATURE_NO_TITLE)
        val address = BatteryStore(this).address ?: return finish()
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        web = BundledWeb(this, "studio").create()
        link = StudioLink(this, web, address).also { web.addJavascriptInterface(it, "AeroguBle") }
        web.addJavascriptInterface(Host(), "AeroguHost")
        web.loadUrl("${BundledWeb.ORIGIN}/keymap")
        onBackInvokedDispatcherCompat { if (web.canGoBack()) web.goBack() else finish() }
    }

    private fun onBackInvokedDispatcherCompat(action: () -> Unit) {
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, action
            )
        }
    }

    override fun onDestroy() {
        link?.stop()
        if (::web.isInitialized) web.destroy()
        super.onDestroy()
    }

    inner class Host {
        private val main = Handler(Looper.getMainLooper())

        @JavascriptInterface
        fun apply(json: String) {
            main.post {
                val store = BatteryStore(this@StudioActivity)
                store.setKeymap(json)
                // One GATT client at a time: the next screen needs the link.
                link?.stop()
                startActivity(Intent(this@StudioActivity, ApplyActivity::class.java))
                finish()
            }
        }

        @JavascriptInterface
        fun refused() {
            main.post {
                val now = SystemClock.elapsedRealtime()
                if (lastNotice != 0L && now - lastNotice < 10_000) return@post
                lastNotice = now
                Toast.makeText(
                    this@StudioActivity,
                    "この設定はアプリからは変えられません（キーの割り当てだけ変えられます）",
                    Toast.LENGTH_LONG
                ).show()
            }
        }
    }
}
