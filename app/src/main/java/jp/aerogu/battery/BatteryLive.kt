package jp.aerogu.battery

import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Handler
import android.os.Looper
import android.os.PowerManager

/**
 * Keeps the stored values and the widgets up to date for as long as someone holds
 * it: the app's home screen, or [BatteryService] for the widgets. Both share one
 * connection. Main thread only.
 *
 * ZMK measures once a minute and only while it is in use, so more often than that
 * there is nothing new.
 */
@SuppressLint("StaticFieldLeak") // Only ever the application context.
object BatteryLive {
    private const val TIMEOUT_MS = 20_000L
    private const val AGAIN_MS = 60_000L
    private const val BUSY_MS = 3_000L
    private const val RETRY_MS = 15_000L
    private const val SOON_MS = 1_000L
    private const val SOON_TRIES = 10

    private val handler = Handler(Looper.getMainLooper())
    private val holders = LinkedHashMap<Any, (String?) -> Unit>()
    private var app: Context? = null
    private var reader: BatteryReader? = null
    private var lastError: String? = null

    /** Tries left that follow quickly: the keyboard has just connected. */
    private var soon = 0
    val held: Boolean get() = holders.isNotEmpty()
    private val begin = Runnable { begin() }
    private val again = Runnable { again() }

    private val screenOn = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = again()
    }

    /** @param changed called after the store has new values, with the error if there is one */
    fun hold(context: Context, who: Any, changed: (String?) -> Unit) {
        val first = holders.isEmpty()
        holders[who] = changed
        if (!first) {
            // Already running for the other holder: the stored values are the newest.
            if (reader != null) changed(null)
            return
        }
        app = context.applicationContext
        app?.registerReceiver(screenOn, IntentFilter(Intent.ACTION_SCREEN_ON))
        lastError = null
        begin()
    }

    fun release(who: Any) {
        if (holders.remove(who) == null || holders.isNotEmpty()) return
        app?.unregisterReceiver(screenOn)
        end()
    }

    /** The keyboard has just connected: no waiting for the next turn. */
    fun connected() {
        soon = SOON_TRIES
        if (holders.isEmpty() || reader != null) return
        handler.removeCallbacks(begin)
        begin()
    }

    /** Another keyboard was chosen. */
    fun restart() {
        if (holders.isEmpty()) return
        end()
        lastError = null
        begin()
    }

    private fun end() {
        handler.removeCallbacks(begin)
        handler.removeCallbacks(again)
        reader?.stop()
        reader = null
    }

    private fun begin() {
        val context = app ?: return
        val address = BatteryStore(context).address ?: return
        val next = BatteryReader(context)
        reader = next
        next.follow(address, TIMEOUT_MS) { if (reader === next) got(context, it) }
    }

    private fun again() {
        val context = app ?: return
        handler.removeCallbacks(again)
        handler.postDelayed(again, AGAIN_MS)
        // Nobody is looking; the screen coming on asks at once.
        if (context.getSystemService(PowerManager::class.java).isInteractive) reader?.again(TIMEOUT_MS)
    }

    private fun got(context: Context, outcome: ReadOutcome) {
        val error = outcome.error
        if (error == null) {
            soon = 0
            handler.removeCallbacks(again)
            handler.postDelayed(again, AGAIN_MS)
        } else {
            reader = null
            handler.removeCallbacks(again)
            handler.removeCallbacks(begin)
            handler.postDelayed(begin, if (outcome.busy) BUSY_MS else if (soon > 0) SOON_MS else RETRY_MS)
            if (soon > 0) soon--
        }
        // The same failure over and over is no news.
        if (outcome.busy || error != null && error == lastError) return
        lastError = error
        BatteryStore(context).record(outcome)
        BatteryWidget.render(context, error)
        for (changed in holders.values.toList()) changed(error)
    }
}
