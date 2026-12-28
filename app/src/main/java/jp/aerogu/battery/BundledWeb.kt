package jp.aerogu.battery

import android.annotation.SuppressLint
import android.app.Activity
import android.content.res.Configuration
import android.graphics.Color
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import java.io.ByteArrayInputStream
import java.io.IOException

/**
 * Serves one folder of the app's assets at https://aerogu.invalid/ and refuses
 * everything else, so the bundled pages cannot send anything out or load
 * foreign code next to the JavaScript interfaces.
 */
class BundledWeb(private val activity: Activity, private val folder: String) : WebViewClient() {

    companion object {
        const val ORIGIN = "https://aerogu.invalid"
        private val TYPES = mapOf(
            "html" to "text/html", "js" to "text/javascript", "css" to "text/css",
            "svg" to "image/svg+xml", "png" to "image/png", "jpg" to "image/jpeg",
            "jpeg" to "image/jpeg", "woff2" to "font/woff2", "json" to "application/json",
            "txt" to "text/plain"
        )

        /** Keeps content clear of the system bars and their icons readable. */
        fun fitSystemBars(activity: Activity, content: android.view.View) {
            content.setOnApplyWindowInsetsListener { view, insets ->
                val bars = insets.getInsets(
                    WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or
                        WindowInsets.Type.ime()
                )
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                WindowInsets.CONSUMED
            }
            fitTheme(activity)
        }

        /** The user's own choice wins over the phone's mode. */
        fun isDark(activity: Activity) = when (BatteryStore(activity).theme) {
            "light" -> false
            "dark" -> true
            else -> activity.resources.configuration.uiMode and
                Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        }

        /** --ground in studio/src/app.css. */
        fun ground(activity: Activity) = Color.parseColor(if (isDark(activity)) "#181818" else "#F0F0F0")

        /** The page and the system bar icons follow light and dark mode. */
        fun fitTheme(activity: Activity) {
            activity.window.decorView.setBackgroundColor(ground(activity))
            val light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            activity.window.decorView.post {
                activity.window.insetsController?.setSystemBarsAppearance(if (isDark(activity)) 0 else light, light)
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    fun create(): WebView {
        val web = WebView(activity)
        web.setBackgroundColor(ground(activity))
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.allowFileAccess = false
        web.settings.allowContentAccess = false
        web.webViewClient = this
        val frame = FrameLayout(activity)
        frame.addView(
            web, ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
            )
        )
        activity.setContentView(frame)
        fitSystemBars(activity, frame)
        return web
    }

    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
        request.url.host != "aerogu.invalid"

    override fun shouldInterceptRequest(
        view: WebView, request: WebResourceRequest
    ): WebResourceResponse {
        val url = request.url
        if (url.scheme != "https" || url.host != "aerogu.invalid") return empty(403, "Blocked")
        val path = url.path.orEmpty().trimStart('/')
        if (path.contains("..")) return empty(403, "Blocked")
        return open(path) ?: empty(404, "Not Found")
    }

    private fun open(path: String): WebResourceResponse? {
        val type = TYPES[path.substringAfterLast('.', "").lowercase()] ?: return null
        val stream = try {
            activity.assets.open("$folder/$path")
        } catch (e: IOException) {
            return null
        }
        val text = type.startsWith("text/") || type.endsWith("json") || type.endsWith("xml")
        return WebResourceResponse(type, if (text) "utf-8" else null, stream)
    }

    private fun empty(code: Int, reason: String) = WebResourceResponse(
        "text/plain", "utf-8", code, reason, emptyMap(), ByteArrayInputStream(ByteArray(0))
    )
}
