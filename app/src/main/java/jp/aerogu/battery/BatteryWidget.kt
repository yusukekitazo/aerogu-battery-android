package jp.aerogu.battery

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.drawable.Icon
import android.util.SizeF
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Home screen widgets. Every size is the same widget: the launcher picks the
 * layout that fits, so a resized one gains or loses functions as well. The
 * subclasses only make each size show up in the launcher's list.
 */
open class BatteryWidget : AppWidgetProvider() {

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

        val SIZES: Map<String, Class<out BatteryWidget>> = mapOf(
            "1x1" to Widget1x1::class.java, "2x1" to Widget2x1::class.java,
            "2x2" to Widget2x2::class.java, "2x3" to BatteryWidget::class.java,
            "4x1" to Widget4x1::class.java, "4x2" to Widget4x2::class.java,
            "4x3" to Widget4x3::class.java
        )

        /** The smallest size, in dp, at which each layout is used. */
        private val LAYOUTS = mapOf(
            SizeF(40f, 40f) to R.layout.widget_mini,
            SizeF(110f, 40f) to R.layout.widget_battery,
            SizeF(110f, 130f) to R.layout.widget_small,
            SizeF(110f, 215f) to R.layout.widget_battery_tall,
            SizeF(250f, 50f) to R.layout.widget_row,
            SizeF(250f, 130f) to R.layout.widget_wide,
            SizeF(250f, 235f) to R.layout.widget_large
        )

        private fun ids(context: Context): IntArray {
            val manager = AppWidgetManager.getInstance(context)
            return SIZES.values.flatMap { manager.getAppWidgetIds(ComponentName(context, it)).asList() }
                .toIntArray()
        }

        fun exists(context: Context): Boolean = ids(context).isNotEmpty()

        fun render(context: Context, note: String? = null) {
            val ids = ids(context)
            if (ids.isEmpty()) return
            val store = BatteryStore(context)
            AppWidgetManager.getInstance(context).updateAppWidget(
                ids, RemoteViews(LAYOUTS.mapValues { (_, layout) -> views(context, store, note, layout) })
            )
        }

        private fun views(context: Context, store: BatteryStore, note: String?, layout: Int): RemoteViews {
            val slots = store.slots
            val ready = store.address != null && BatteryReader.hasPermission(context)
            val views = RemoteViews(context.packageName, layout)
            // What the app last knew: see widgetState in studio/src/app.ts.
            val state = store.load("widget")?.let { JSONObject(it) } ?: JSONObject()

            val short = layout == R.layout.widget_battery || layout == R.layout.widget_mini
            bind(views, short, "L", slots.getOrNull(0), R.id.first, R.id.first_label, R.id.first_bar)
            bind(views, short, "R", slots.getOrNull(1), R.id.second, R.id.second_label, R.id.second_bar)
            for ((id, key) in listOf(R.id.first_fw to "left", R.id.second_fw to "right")) {
                val version = state.optString(key)
                views.setTextViewText(id, if (version.isEmpty()) "" else "FW $version")
            }
            if (layout == R.layout.widget_large) {
                val log = store.log
                graph(context, views, R.id.first_graph, log[slots.getOrNull(0)?.label ?: "L"].orEmpty())
                graph(context, views, R.id.second_graph, log[slots.getOrNull(1)?.label ?: "R"].orEmpty())
                views.setTextViewText(
                    R.id.graph_note,
                    if (log.values.any { it.size > 1 }) "この7日間の残量" else "残量の記録がたまると、7日間のグラフが出ます"
                )
            }

            val time = slots.maxOfOrNull { it.timeMs }
                ?.let { SimpleDateFormat("H:mm", Locale.JAPAN).format(Date(it)) }
            views.setTextViewText(R.id.name, store.name ?: "キーボード")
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

            val changes = state.optInt("changes")
            views.setTextViewText(
                R.id.open_fw,
                when {
                    changes > 0 -> "反映 $changes"
                    state.optBoolean("update") -> "新しい版"
                    else -> "FW"
                }
            )
            views.setViewVisibility(
                R.id.open_ball, if (state.optBoolean("ball", true)) View.VISIBLE else View.GONE
            )
            val refresh = if (ready) refreshIntent(context) else open(context, "home")
            views.setOnClickPendingIntent(R.id.widget_root, refresh)
            views.setOnClickPendingIntent(R.id.open_refresh, refresh)
            views.setOnClickPendingIntent(R.id.open_keys, open(context, "keys"))
            views.setOnClickPendingIntent(R.id.open_combos, open(context, "combos"))
            views.setOnClickPendingIntent(R.id.open_ball, open(context, "ball"))
            views.setOnClickPendingIntent(R.id.open_fw, open(context, if (changes > 0) "review" else "home"))
            return views
        }

        private fun refreshIntent(context: Context) = PendingIntent.getBroadcast(
            context, 0,
            Intent(context, BatteryWidget::class.java).setAction(ACTION_REFRESH)
                .addFlags(Intent.FLAG_RECEIVER_FOREGROUND),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        /** The action makes each screen its own PendingIntent. */
        private fun open(context: Context, screen: String) = PendingIntent.getActivity(
            context, 0,
            Intent(context, MainActivity::class.java).setAction("${MainActivity.OPEN}$screen"),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        private fun bind(
            views: RemoteViews, short: Boolean, label: String, slot: Slot?,
            value: Int, name: Int, bar: Int
        ) {
            val shown = slot ?: Slot(label, null, 0, fresh = false)
            // Colors are resolved by the launcher, so they follow light/dark mode.
            val color = when {
                shown.low -> R.color.widget_low
                shown.fresh -> R.color.widget_text
                else -> R.color.widget_text_old
            }
            views.setTextViewText(value, if (short) shown.text else shown.value)
            views.setColor(value, "setTextColor", color)
            if (short) return
            views.setTextViewText(name, when (shown.label) { "L" -> "LEFT"; "R" -> "RIGHT"; else -> shown.label })
            views.setProgressBar(bar, 100, if (shown.unstable) 0 else shown.percent ?: 0, false)
            views.setColorStateList(
                bar, "setProgressTintList",
                if (shown.low) R.color.widget_low else R.color.widget_bar
            )
        }

        /** Drawn once for light and once for dark mode; the launcher switches. */
        private fun graph(context: Context, views: RemoteViews, id: Int, samples: List<Sample>) {
            val (day, night) = listOf(Configuration.UI_MODE_NIGHT_NO, Configuration.UI_MODE_NIGHT_YES).map { mode ->
                val config = Configuration(context.resources.configuration)
                config.uiMode = config.uiMode and Configuration.UI_MODE_NIGHT_MASK.inv() or mode
                Icon.createWithBitmap(draw(context.createConfigurationContext(config), samples))
            }
            views.setIcon(id, "setImageIcon", day, night)
        }

        /** 0 to 100% over 7 days. Where nothing was read for long, the line has a gap. */
        private fun draw(context: Context, samples: List<Sample>): Bitmap {
            val bitmap = Bitmap.createBitmap(GRAPH_W, GRAPH_H, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bitmap)
            val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
            val pad = 6f
            fun y(percent: Int) = pad + (GRAPH_H - 2 * pad) * (100 - percent) / 100f

            paint.color = context.getColor(R.color.widget_line)
            paint.strokeWidth = 2f
            for (percent in listOf(0, 50, 100)) canvas.drawLine(0f, y(percent), GRAPH_W.toFloat(), y(percent), paint)

            val now = System.currentTimeMillis()
            paint.color = context.getColor(R.color.widget_bar)
            paint.strokeWidth = 5f
            paint.strokeCap = Paint.Cap.ROUND
            paint.strokeJoin = Paint.Join.ROUND
            fun x(timeMs: Long) = pad + (GRAPH_W - 2 * pad) * (1f - (now - timeMs).toFloat() / BatteryState.LOG_MS)
            val path = Path()
            var last: Sample? = null
            for (s in samples) {
                val before = last
                if (before == null || s.timeMs - before.timeMs > GAP_MS) path.moveTo(x(s.timeMs), y(s.percent))
                path.lineTo(x(s.timeMs), y(s.percent)) // a lone sample stays visible as a dot
                last = s
            }
            canvas.drawPath(path, paint)
            return bitmap
        }

        private const val GRAPH_W = 480
        private const val GRAPH_H = 200
        private const val GAP_MS = 12 * 60 * 60 * 1000L
    }
}

class Widget1x1 : BatteryWidget()
class Widget2x1 : BatteryWidget()
class Widget2x2 : BatteryWidget()
class Widget4x1 : BatteryWidget()
class Widget4x2 : BatteryWidget()
class Widget4x3 : BatteryWidget()
