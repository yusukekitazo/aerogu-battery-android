package jp.aerogu.battery

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.util.SizeF
import android.widget.RemoteViews
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Home screen widget, 2 x 3 cells or a single row. Tap to read again. */
class BatteryWidget : AppWidgetProvider() {

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        render(context)
        BatteryJob.schedule(context)
    }

    override fun onDisabled(context: Context) = BatteryJob.schedule(context)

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

        private fun ids(context: Context): IntArray = AppWidgetManager.getInstance(context)
            .getAppWidgetIds(ComponentName(context, BatteryWidget::class.java))

        fun exists(context: Context): Boolean = ids(context).isNotEmpty()

        fun render(context: Context, note: String? = null) {
            val ids = ids(context)
            if (ids.isEmpty()) return
            // The launcher picks the largest layout that fits the widget's size.
            val views = RemoteViews(
                mapOf(
                    SizeF(100f, 40f) to views(context, note, R.layout.widget_battery),
                    SizeF(100f, 130f) to views(context, note, R.layout.widget_battery_tall)
                )
            )
            AppWidgetManager.getInstance(context).updateAppWidget(ids, views)
        }

        private fun views(context: Context, note: String?, layout: Int): RemoteViews {
            val store = BatteryStore(context)
            val slots = store.slots
            val ready = store.address != null && BatteryReader.hasPermission(context)
            val views = RemoteViews(context.packageName, layout)

            val tall = layout == R.layout.widget_battery_tall
            bind(views, tall, "L", slots.getOrNull(0), R.id.first, R.id.first_label, R.id.first_bar)
            bind(views, tall, "R", slots.getOrNull(1), R.id.second, R.id.second_label, R.id.second_bar)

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

        private fun bind(
            views: RemoteViews, tall: Boolean, label: String, slot: Slot?,
            value: Int, name: Int, bar: Int
        ) {
            val shown = slot ?: Slot(label, null, 0, fresh = false)
            // Colors are resolved by the launcher, so they follow light/dark mode.
            val color = when {
                shown.low -> R.color.widget_low
                shown.fresh -> R.color.widget_text
                else -> R.color.widget_text_old
            }
            views.setTextViewText(value, if (tall) shown.value else shown.text)
            views.setColor(value, "setTextColor", color)
            if (!tall) return
            views.setTextViewText(name, when (shown.label) { "L" -> "LEFT"; "R" -> "RIGHT"; else -> shown.label })
            views.setProgressBar(bar, 100, if (shown.unstable) 0 else shown.percent ?: 0, false)
            views.setColorStateList(
                bar, "setProgressTintList",
                if (shown.low) R.color.widget_low else R.color.widget_bar
            )
        }
    }
}
