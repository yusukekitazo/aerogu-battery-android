package jp.aerogu.battery

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock

/**
 * The batteries right after the keyboard has connected. Android announces the connection
 * before the keyboard can be asked, and the other half may still be on its way, so this
 * tries again every second for as long as a receiver may take. Main thread only.
 */
class FirstRead(private val context: Context, private val done: () -> Unit) {
    private val handler = Handler(Looper.getMainLooper())
    private var end = 0L
    private var best: ReadOutcome? = null

    fun start(address: String) {
        end = SystemClock.uptimeMillis() + LIMIT_MS
        BatteryWidget.render(context, "読み取り中…")
        attempt(address)
    }

    private fun attempt(address: String) {
        BatteryReader(context).read(address, TRY_MS) { outcome ->
            // Somebody else reads at this moment, and shows it as well.
            if (outcome.busy) return@read finish()
            if (outcome.error == null && outcome.readings.any { it.percent != null }) best = outcome
            // 0 is what a half says that has not measured yet or is not connected yet.
            val complete = outcome.error == null && outcome.readings.all { (it.percent ?: 0) > 0 }
            if (complete || SystemClock.uptimeMillis() + PAUSE_MS + TRY_MS > end) return@read finish()
            handler.postDelayed({ attempt(address) }, PAUSE_MS)
        }
    }

    private fun finish() {
        best?.let { BatteryStore(context).record(it) }
        BatteryWidget.render(context, null)
        done()
    }

    private companion object {
        /** A receiver has about 10 seconds before the system complains. */
        const val LIMIT_MS = 9_000L
        const val TRY_MS = 3_000L
        const val PAUSE_MS = 1_000L
    }
}
