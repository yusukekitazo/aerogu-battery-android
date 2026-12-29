package jp.aerogu.battery

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Resources
import android.graphics.Bitmap
import android.graphics.drawable.Icon
import android.os.Bundle
import android.util.SizeF
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Home screen widgets. Every size is the same widget: the size it has on the
 * home screen decides what it shows (FaceKind), so a resized one gains or loses
 * functions as well. The subclasses only make each size show up in the list.
 *
 * The panel is one picture (WidgetFace) under invisible buttons.
 */
open class BatteryWidget : AppWidgetProvider() {

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        render(context)
        BatteryJob.schedule(context)
    }

    override fun onAppWidgetOptionsChanged(
        context: Context, manager: AppWidgetManager, id: Int, options: Bundle
    ) = render(context)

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
                render(context, outcome.error.takeUnless { outcome.busy })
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

        /** Android refuses updates with more picture data than 1.5 screens: stay at half of that. */
        private const val BYTES_PER_PIXEL = 4 * 1.5f / 2

        private fun ids(context: Context): IntArray {
            val manager = AppWidgetManager.getInstance(context)
            return SIZES.values.flatMap { manager.getAppWidgetIds(ComponentName(context, it)).asList() }
                .toIntArray()
        }

        fun exists(context: Context): Boolean = ids(context).isNotEmpty()

        fun render(context: Context, note: String? = null) {
            val ids = ids(context)
            if (ids.isEmpty()) return
            val manager = AppWidgetManager.getInstance(context)
            val store = BatteryStore(context)
            // By default both versions are sent and the launcher shows the one for its mode.
            // A color of the user's own is the same by day and by night.
            val look = store.look
            val faces = when {
                store.theme == "light" || look.color.isNotEmpty() -> listOf(WidgetFace(context, night = false, look))
                store.theme == "dark" -> listOf(WidgetFace(context, night = true, look))
                else -> listOf(WidgetFace(context, night = false, look), WidgetFace(context, night = true, look))
            }
            val screen = context.resources.displayMetrics
            val budget = screen.widthPixels.toFloat() * screen.heightPixels * BYTES_PER_PIXEL
            for (id in ids) {
                val sizes = sizes(manager, id)
                val area = sizes.sumOf { (it.width * it.height).toDouble() }.toFloat()
                val scale = min(screen.density, sqrt(budget / 4 / faces.size / area))
                manager.updateAppWidget(
                    id, RemoteViews(sizes.associateWith { views(context, store, faces, it, scale, note) })
                )
            }
        }

        /** The 4x2 one with the last values, for the settings screen. */
        fun sample(context: android.app.Activity, look: WidgetLook): Bitmap {
            val store = BatteryStore(context)
            val night = when (store.theme) { "light" -> false; "dark" -> true; else -> BundledWeb.isDark(context) }
            val units = listOf("L" to 84, "R" to 83).mapIndexed { i, (label, percent) ->
                store.slots.getOrNull(i) ?: Slot(label, percent, 0, fresh = true)
            }
            val model = FaceModel(store.name ?: "キーボード", "12:34 更新", units, listOf("", ""), listOf(emptyList(), emptyList()), 0)
            val buttons = listOf("キー", "コンボ", "ボール").map { FaceButton(it, false) } + FaceButton("反映 1", true)
            return WidgetFace(context, night, look).draw(328f, 164f, 2f, FaceKind.WIDE, model, buttons)
        }

        /** The sizes the launcher shows this widget in: portrait, landscape, folded, unfolded. */
        private fun sizes(manager: AppWidgetManager, id: Int): List<SizeF> {
            val options = manager.getAppWidgetOptions(id)
            @Suppress("DEPRECATION")
            val given = options.getParcelableArrayList<SizeF>(AppWidgetManager.OPTION_APPWIDGET_SIZES)
                .orEmpty().filter { it.width >= 30 && it.height >= 30 }.distinct().take(8)
            if (given.isNotEmpty()) return given
            val density = Resources.getSystem().displayMetrics.density
            val info = manager.getAppWidgetInfo(id) ?: return listOf(SizeF(160f, 160f))
            return listOf(SizeF(max(60f, info.minWidth / density), max(60f, info.minHeight / density)))
        }

        private fun views(
            context: Context, store: BatteryStore, faces: List<WidgetFace>, size: SizeF, scale: Float, note: String?
        ): RemoteViews {
            val slots = store.slots
            val ready = store.address != null && BatteryReader.hasPermission(context)
            // What the app last knew: see saveWidgetState in studio/src/app.ts.
            val state = store.load("widget")?.let { JSONObject(it) } ?: JSONObject()
            val units = listOf("L", "R").mapIndexed { i, label ->
                slots.getOrNull(i) ?: Slot(label, null, 0, fresh = false)
            }
            val time = slots.maxOfOrNull { it.timeMs }
                ?.let { SimpleDateFormat("H:mm", Locale.JAPAN).format(Date(it)) }
            val kind = FaceKind.of(size.width, size.height)
            val narrow = kind == FaceKind.SHORT || kind == FaceKind.ROW || kind == FaceKind.SMALL
            val status = when {
                !ready -> if (narrow) "押して選ぶ" else "押してキーボードを選ぶ"
                note != null && time != null -> if (narrow) "$note $time" else "$note・$time の値"
                note != null -> note
                time != null -> "$time 更新"
                else -> "押して開く"
            }

            val changes = state.optInt("changes")
            val names = kind.buttons.filter { it != "ball" || state.optBoolean("ball", true) }
            val buttons = names.map {
                when (it) {
                    "refresh" -> FaceButton("更新", false)
                    "keys" -> FaceButton("キー", false)
                    "combos" -> FaceButton("コンボ", false)
                    "ball" -> FaceButton("ボール", false)
                    else -> when {
                        changes > 0 -> FaceButton("反映 $changes", true)
                        state.optBoolean("update") -> FaceButton("新しい版", true)
                        else -> FaceButton("FW", false)
                    }
                }
            }
            val model = FaceModel(
                store.name ?: "キーボード", status, units,
                listOf(state.optString("left"), state.optString("right")),
                store.log.let { log -> units.map { log[it.label].orEmpty() } }, System.currentTimeMillis()
            )

            val side = kind == FaceKind.ROW
            val views = RemoteViews(context.packageName, if (side) R.layout.widget_side else R.layout.widget_bottom)
            val icons = faces.map {
                Icon.createWithBitmap(it.draw(size.width, size.height, scale, kind, model, buttons))
            }
            views.setIcon(R.id.face, "setImageIcon", icons.first(), icons.last())
            views.setContentDescription(R.id.face, units.joinToString("、") { it.text } + "、$status")
            val refresh = if (ready) refreshIntent(context) else open(context, "home")
            // Anywhere but on a button: the app itself, as it was left.
            views.setOnClickPendingIntent(R.id.face, open(context, if (ready) "" else "home"))
            for ((i, id) in listOf(R.id.button_1, R.id.button_2, R.id.button_3, R.id.button_4).withIndex()) {
                val name = names.getOrNull(i)
                views.setViewVisibility(id, if (name == null) View.GONE else View.VISIBLE)
                if (name == null) continue
                views.setContentDescription(id, buttons[i].text)
                views.setOnClickPendingIntent(
                    id,
                    when {
                        name == "refresh" -> refresh
                        name == "fw" -> open(context, if (changes > 0) "review" else "home")
                        else -> open(context, name)
                    }
                )
            }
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
            Intent(context, StudioActivity::class.java).setAction("${StudioActivity.OPEN}$screen"),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
    }
}

class Widget1x1 : BatteryWidget()
class Widget2x1 : BatteryWidget()
class Widget2x2 : BatteryWidget()
class Widget4x1 : BatteryWidget()
class Widget4x2 : BatteryWidget()
class Widget4x3 : BatteryWidget()
