package jp.aerogu.battery

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.view.View
import android.widget.RemoteViews
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Home screen widget: "L 85%  R 72%". Tap to read again. */
class BatteryWidget : AppWidgetProvider() {

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        render(context)
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == ACTION_REFRESH) refresh(context) else super.onReceive(context, intent)
    }

    private fun refresh(context: Context) {
        val store = BatteryStore(context)
        val address = store.address ?: return render(context)
        val pending = goAsync()
        render(context, "読み取り中…")
        BatteryReader(context).read(address, WIDGET_TIMEOUT_MS) { outcome ->
            try {
                store.record(outcome)
                render(context, outcome.error)
            } finally {
                pending.finish()
            }
        }
    }

    companion object {
        private const val ACTION_REFRESH = "jp.aerogu.battery.REFRESH"

        /** A receiver has about 10 seconds before the system complains. */
        private const val WIDGET_TIMEOUT_MS = 8_000L

        fun render(context: Context, note: String? = null) {
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(ComponentName(context, BatteryWidget::class.java))
            if (ids.isNotEmpty()) manager.updateAppWidget(ids, views(context, note))
        }

        private fun views(context: Context, note: String?): RemoteViews {
            val store = BatteryStore(context)
            val slots = store.slots
            val ready = store.address != null && BatteryReader.hasPermission(context)
            val views = RemoteViews(context.packageName, R.layout.widget_battery)

            bind(views, R.id.first, slots.getOrNull(0)?.text ?: "L --", slots.getOrNull(0)?.fresh)
            bind(views, R.id.second, slots.getOrNull(1)?.text ?: "R --", slots.getOrNull(1)?.fresh)

            val time = slots.maxOfOrNull { it.timeMs }
                ?.let { SimpleDateFormat("H:mm", Locale.JAPAN).format(Date(it)) }
            views.setTextViewText(
                R.id.status,
                when {
                    !ready -> "タップしてキーボードを選ぶ"
                    note != null && time != null -> "$note・$time の値"
                    note != null -> note
                    time != null -> "$time 更新"
                    else -> "タップで読み取り"
                }
            )
            views.setViewVisibility(R.id.status, View.VISIBLE)
            views.setOnClickPendingIntent(
                R.id.widget_root,
                if (ready) {
                    PendingIntent.getBroadcast(
                        context, 0,
                        Intent(context, BatteryWidget::class.java).setAction(ACTION_REFRESH)
                            .addFlags(Intent.FLAG_RECEIVER_FOREGROUND),
                        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
                    )
                } else {
                    PendingIntent.getActivity(
                        context, 0, Intent(context, MainActivity::class.java),
                        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
                    )
                }
            )
            return views
        }

        private fun bind(views: RemoteViews, id: Int, text: String, fresh: Boolean?) {
            views.setTextViewText(id, text)
            // Resolved by the launcher, so it follows light/dark mode.
            views.setColor(
                id, "setTextColor",
                if (fresh == true) R.color.widget_text else R.color.widget_text_old
            )
        }
    }
}
