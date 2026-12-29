package jp.aerogu.battery

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Shader
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * Which face a widget of a given size gets, with the smallest size in dp. The
 * bigger ones come last and win.
 */
enum class FaceKind(val width: Float, val height: Float, val buttons: List<String>) {
    MINI(0f, 0f, emptyList()),
    SHORT(105f, 0f, emptyList()),
    SMALL(105f, 130f, listOf("refresh", "keys")),
    TALL(105f, 240f, listOf("keys", "fw")),
    ROW(240f, 0f, listOf("keys", "fw")),
    WIDE(240f, 130f, listOf("keys", "combos", "ball", "fw")),
    LARGE(240f, 240f, listOf("keys", "combos", "ball", "fw"));

    companion object {
        fun of(width: Float, height: Float): FaceKind =
            entries.last { width >= it.width && height >= it.height }
    }
}

class FaceButton(val text: String, val hot: Boolean)

class FaceModel(
    val title: String, val status: String, val units: List<Slot>,
    val versions: List<String>, val logs: List<List<Sample>>, val nowMs: Long
)

/** Colors of the panel: white armor by day, gunmetal by night, or shades of the user's own color. */
class FacePalette(night: Boolean, look: WidgetLook) {
    private val tint = look.rgb
    private val clear = look.clear / 100f
    /** At this brightness black and white letters are equally easy to read. */
    private val dark = if (tint == null) night else Color.luminance(tint) < .179f
    private val pick = { light: String, dark: String -> Color.parseColor(if (this.dark) dark else light) }
    private val shade = { armor: Int, to: Int, part: Float -> if (tint == null) armor else mix(tint, to, part) }
    private val veil = { color: Int, solid: Float -> (color and 0xFFFFFF) or ((255 * solid).roundToInt() shl 24) }
    private val ground = if (dark) Color.BLACK else Color.WHITE

    // The plate can vanish; what lies under numbers and names never does, or some wallpaper would hide them.
    private val plate = 1 - clear
    private val line = 1 - clear * .7f
    private val glass = 1 - clear * .3f
    val plateHigh = veil(shade(pick("#FFFFFF", "#3A4149"), Color.WHITE, .16f), plate)
    val plateLow = veil(shade(pick("#CCD3DA", "#20242A"), Color.BLACK, .2f), plate)
    val edge = veil(shade(pick("#7F8A95", "#0B0D0F"), Color.BLACK, .5f), line)
    val rim = veil(shade(pick("#FFFFFF", "#5B6570"), Color.WHITE, .35f), line)
    val bolt = pick("#9AA5B0", "#8A95A0")
    val screen = veil(shade(pick("#E6EBEF", "#0C1013"), ground, .78f), glass)
    val screenRim = veil(shade(pick("#AAB4BE", "#3F4852"), if (dark) Color.WHITE else Color.BLACK, .22f), line)
    val text = pick("#1A2025", "#EEF3F7")
    val sub = if (clear == 0f) pick("#57626D", "#97A3AF") else pick("#39424B", "#C6CFD8")
    val dim = if (clear == 0f) pick("#98A3AE", "#5D6873") else pick("#6C7680", "#8E99A4")
    val on = pick("#0FA06C", "#6CF0B4")
    val off = pick("#CBD3DA", "#1F282D")
    val low = pick("#D3352A", "#FF5B4C")
    val lowInk = pick("#FFFFFF", "#1B1400")
    val amber = pick("#F6B22D", "#F6B22D")
    val amberInk = pick("#1B1400", "#1B1400")
    val letter = pick("#8A5F00", "#F6B22D")
    val keyHigh = veil(shade(pick("#FFFFFF", "#4B545E"), if (dark) Color.WHITE else ground, if (dark) .14f else .7f), glass)
    val keyLow = veil(shade(pick("#D9DFE5", "#2C323A"), ground, if (dark) .3f else .5f), glass)
    val keyRim = veil(shade(pick("#FFFFFF", "#6D7883"), Color.WHITE, .4f), line)

    /** Letters right on the plate. When that is clear, they get a strip of the inner plates beneath them. */
    val plain = tint == null && clear == 0f
    val plateText = if (plain) text else if (dark) Color.WHITE else Color.parseColor("#101418")
    val plateSub = if (plain) sub else plateText
    val strip = if (clear == 0f) 0 else veil(shade(pick("#E6EBEF", "#0C1013"), ground, .78f), min(.75f, clear * 1.5f))

    private fun mix(a: Int, b: Int, part: Float): Int {
        val at = { shift: Int -> ((a shr shift and 255) * (1 - part) + (b shr shift and 255) * part).roundToInt() shl shift }
        return at(16) or at(8) or at(0) or (255 shl 24)
    }
}

/** Draws the widget as an armored panel. All sizes are in dp. */
class WidgetFace(context: Context, night: Boolean, look: WidgetLook) {
    private val c = FacePalette(night, look)
    private val semi = context.resources.getFont(R.font.chakra_petch_600)
    private val bold = context.resources.getFont(R.font.chakra_petch_700)
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private lateinit var canvas: Canvas

    fun draw(w: Float, h: Float, scale: Float, kind: FaceKind, m: FaceModel, buttons: List<FaceButton>): Bitmap {
        val bitmap = Bitmap.createBitmap(
            max(1, (w * scale).roundToInt()), max(1, (h * scale).roundToInt()), Bitmap.Config.ARGB_8888
        )
        canvas = Canvas(bitmap)
        canvas.scale(scale, scale)
        plate(w, h)
        val left = m.units[0]
        val right = m.units[1]
        when (kind) {
            FaceKind.MINI -> {
                mini(left, w, 7f, h / 2 - 2)
                mini(right, w, h / 2 + 2, h - 7)
            }
            FaceKind.SHORT -> {
                unit(m, 0, PAD, 8f, w / 2 - 3, h - 17, bar = 6f, letter = true)
                unit(m, 1, w / 2 + 3, 8f, w - PAD, h - 17, bar = 6f, letter = true)
                hazard(PAD + 4, h - 12, PAD + 34, h - 7)
                onPlate(m.status, w - PAD - 9, h - 6, 9.5f, c.plateSub, Paint.Align.RIGHT)
            }
            FaceKind.ROW -> {
                val x = w - 118
                val mid = (PAD + x - 6) / 2
                unit(m, 0, PAD, 8f, mid - 3, h - 8, bar = 7f)
                unit(m, 1, mid + 3, 8f, x - 6, h - 8, bar = 7f)
                buttons(buttons, x, 8f, w - PAD, 8 + min(38f, h - 30), 5f)
                onPlate(m.status, w - PAD - 10, h - 9, 9.5f, c.plateSub, Paint.Align.RIGHT)
            }
            else -> {
                val top = h - PAD - BUTTON
                val wide = kind == FaceKind.WIDE || kind == FaceKind.LARGE
                buttons(buttons, if (wide) PAD + 10 else PAD, top, w - PAD, h - PAD, 6f)
                if (wide) {
                    val name = onPlate(m.title, 20f, 21f, 12.5f, c.plateText, strong = true)
                    val status = onPlate(m.status, w - 20, 20.5f, 10f, c.plateSub, Paint.Align.RIGHT)
                    hazard(28 + name, 12f, w - 28 - status, 19f)
                    bolt(11f, h - 11)
                    bolt(w - 11, 11f)
                    val graph = kind == FaceKind.LARGE
                    unit(m, 0, PAD, 28f, w / 2 - 3, top - 7, bar = 9f, version = true, graph = graph)
                    unit(m, 1, w / 2 + 3, 28f, w - PAD, top - 7, bar = 9f, version = true, graph = graph)
                } else {
                    val bottom = top - 20
                    if (kind == FaceKind.TALL) {
                        val mid = (PAD + bottom) / 2
                        unit(m, 0, PAD, PAD, w - PAD, mid - 3, bar = 9f, version = true)
                        unit(m, 1, PAD, mid + 3, w - PAD, bottom, bar = 9f, version = true)
                    } else {
                        unit(m, 0, PAD, PAD, w / 2 - 3, bottom, bar = 8f)
                        unit(m, 1, w / 2 + 3, PAD, w - PAD, bottom, bar = 8f)
                    }
                    hazard(PAD + 4, top - 14, PAD + 38, top - 8)
                    onPlate(m.status, w - PAD - 6, top - 7, 10f, c.plateSub, Paint.Align.RIGHT)
                }
            }
        }
        return bitmap
    }

    // --- shapes ---------------------------------------------------------------
    private fun poly(points: List<Pair<Float, Float>>, fill: Int? = null, stroke: Int? = null, width: Float = 1f, shader: Shader? = null) {
        val path = Path()
        points.forEachIndexed { i, (x, y) -> if (i == 0) path.moveTo(x, y) else path.lineTo(x, y) }
        path.close()
        if (fill != null || shader != null) {
            paint.style = Paint.Style.FILL
            paint.color = fill ?: Color.BLACK
            paint.shader = shader
            canvas.drawPath(path, paint)
            paint.shader = null
        }
        if (stroke != null) {
            pen(stroke, width)
            canvas.drawPath(path, paint)
        }
    }

    private fun pen(color: Int, width: Float) {
        paint.style = Paint.Style.STROKE
        paint.color = color
        paint.strokeWidth = width
    }

    private fun line(x: Float, y: Float, x2: Float, y2: Float, color: Int, width: Float = 1f) {
        pen(color, width)
        canvas.drawLine(x, y, x2, y2, paint)
    }

    /** Returns the text's width. */
    private fun text(
        t: String, x: Float, y: Float, size: Float, color: Int,
        align: Paint.Align = Paint.Align.LEFT, strong: Boolean = false
    ): Float {
        paint.style = Paint.Style.FILL
        paint.color = color
        paint.textAlign = align
        val width = measure(t, size, strong)
        canvas.drawText(t, x, y, paint)
        return width
    }

    private fun onPlate(
        t: String, x: Float, y: Float, size: Float, color: Int,
        align: Paint.Align = Paint.Align.LEFT, strong: Boolean = false
    ): Float {
        if (c.strip != 0) {
            val width = measure(t, size, strong)
            val left = if (align == Paint.Align.RIGHT) x - width else x
            poly(cut(left - 4, y - size * .95f, left + width + 4, y + size * .32f, 3f, 1f), fill = c.strip)
        }
        return text(t, x, y, size, color, align, strong)
    }

    private fun measure(t: String, size: Float, strong: Boolean): Float {
        paint.typeface = if (strong) bold else semi
        paint.textSize = size
        return paint.measureText(t)
    }

    /** A plate with cut corners: [a] top left and bottom right, [b] the others. */
    private fun cut(x: Float, y: Float, x2: Float, y2: Float, a: Float, b: Float) = listOf(
        x + a to y, x2 - b to y, x2 to y + b, x2 to y2 - a, x2 - a to y2, x + b to y2, x to y2 - b, x to y + a
    )

    private fun fade(y: Float, y2: Float, from: Int, to: Int) =
        LinearGradient(0f, y, 0f, y2, from, to, Shader.TileMode.CLAMP)

    private fun plate(w: Float, h: Float) {
        val big = min(w, h) > 100
        val a = if (big) 16f else 10f
        val b = if (big) 5f else 4f
        poly(cut(1f, 1f, w - 1, h - 1, a, b), stroke = c.edge, width = 2f, shader = fade(0f, h, c.plateHigh, c.plateLow))
        poly(cut(2.5f, 2.5f, w - 2.5f, h - 2.5f, a - .6f, b - .6f), stroke = c.rim)
    }

    private fun bolt(x: Float, y: Float) {
        val r = 3.4f
        poly((0..5).map {
            val angle = it * PI.toFloat() / 3 + .4f
            x + r * cos(angle) to y + r * sin(angle)
        }, fill = c.bolt, stroke = c.edge)
        line(x - r * .55f, y - r * .3f, x + r * .55f, y + r * .3f, c.edge, 1.1f)
    }

    private fun hazard(x: Float, y: Float, x2: Float, y2: Float) {
        val lean = (y2 - y) * .6f
        var q = x
        while (q + 5 <= x2) {
            poly(listOf(q + lean to y, q + 5 + lean to y, q + 5 to y2, q to y2), fill = c.amber)
            q += 10
        }
    }

    // --- parts ----------------------------------------------------------------
    private fun gauge(slot: Slot, x: Float, y: Float, x2: Float, height: Float) {
        val n = floor((x2 - x) / 7).toInt().coerceIn(6, 20)
        val pitch = (x2 - x) / n
        val lean = height * .45f
        val percent = slot.shown ?: 0
        val lit = max(if (percent > 0) 1 else 0, (percent / 100f * n).roundToInt())
        val on = if (slot.low) c.low else if (slot.fresh) c.on else c.dim
        for (i in 0 until n) {
            val a = x + i * pitch
            val b = a + pitch - 2
            poly(
                listOf(a + lean to y, min(b + lean, x2 + lean - 2) to y, b to y + height, a to y + height),
                fill = if (i < lit) on else c.off
            )
        }
    }

    private fun number(slot: Slot, x: Float, base: Float, size: Float, center: Boolean = false) {
        val percent = slot.shown
        if (percent == null) {
            text(
                "--", x, base, size, c.sub,
                if (center) Paint.Align.CENTER else Paint.Align.LEFT, strong = true
            )
            return
        }
        val digits = measure("$percent", size, true)
        val start = if (center) x - (digits + 2 + measure("%", size / 2, true)) / 2 else x
        text("$percent", start, base, size, if (slot.low) c.low else if (slot.fresh) c.text else c.sub, strong = true)
        text("%", start + digits + 2, base, size / 2, if (slot.low) c.low else c.sub, strong = true)
    }

    private fun mini(slot: Slot, w: Float, y: Float, y2: Float) {
        poly(cut(7f, y, w - 7, y2, 5f, 2f), fill = c.screen, stroke = c.screenRim)
        val size = min(min((y2 - y) * .62f, (w - 14) / 3.1f), 24f)
        val base = (y + y2) / 2 + size * .18f
        text(slot.label, 12f, base, size * .62f, if (slot.low) c.low else c.letter, strong = true)
        number(slot, w / 2 + 5, base, size, center = true)
        gauge(slot, 12f, y2 - 6, w - 13, 3f)
    }

    private fun unit(
        m: FaceModel, index: Int, x: Float, y: Float, x2: Float, y2: Float,
        bar: Float, letter: Boolean = false, version: Boolean = false, graph: Boolean = false
    ) {
        val slot = m.units[index]
        poly(cut(x, y, x2, y2, 8f, 3f), fill = c.screen, stroke = c.screenRim)
        val name = if (letter) slot.label else when (slot.label) { "L" -> "LEFT"; "R" -> "RIGHT"; else -> slot.label }
        val tag = measure(name, 10f, true) + if (letter) 11 else 16
        poly(
            listOf(x + 8 to y, x + 8 + tag to y, x + tag + 2 to y + 14, x to y + 14, x to y + 8),
            fill = if (slot.low) c.low else c.amber
        )
        text(name, x + 8, y + 11, 10f, if (slot.low) c.lowInk else c.amberInk, strong = true)
        if (version && m.versions[index].isNotEmpty()) {
            text("FW ${m.versions[index]}", x2 - 8, y + 12, 9.5f, c.sub, Paint.Align.RIGHT)
        }
        val graphHeight = if (graph) max(30f, (y2 - y) * .42f) else 0f
        val gaugeTop = y2 - 8 - bar - if (graph) graphHeight + 8 else 0f
        val room = gaugeTop - (y + 16)
        // Both halves in the same size: the longer number decides.
        val digits = m.units.maxOf { it.shown?.toString()?.length ?: 2 }
        val size = min(min(room * .98f, (x2 - x - 20) / (digits * .62f + .5f)), 54f)
        number(slot, x + 9, y + 16 + (room + size * .7f) / 2, size)
        gauge(slot, x + 8, gaugeTop, x2 - 8, bar)
        if (graph) graph(m.logs[index], m.nowMs, x + 8, gaugeTop + bar + 8, x2 - 8, graphHeight)
    }

    /** 0 to 100% over 7 days, a mark per day. Where nothing was read for long, the line has a gap. */
    private fun graph(samples: List<Sample>, nowMs: Long, x: Float, y: Float, x2: Float, height: Float) {
        for (part in listOf(0f, .5f, 1f)) {
            var q = x
            while (q < x2) {
                line(q, y + height * part, q + 2, y + height * part, c.screenRim)
                q += 5
            }
        }
        for (day in 1..6) {
            val q = x + (x2 - x) * day / 7
            line(q, y + height - 3, q, y + height, c.sub)
        }
        if (samples.size < 2) {
            text("記録中", (x + x2) / 2, y + height * .3f + 3, 10f, c.sub, Paint.Align.CENTER)
        }
        val path = Path()
        var last: Sample? = null
        for (s in samples) {
            val px = x + (x2 - x) * (1f - (nowMs - s.timeMs).toFloat() / BatteryState.LOG_MS)
            val py = y + height * (100 - s.percent) / 100f
            val before = last
            if (before == null || s.timeMs - before.timeMs > GAP_MS) path.moveTo(px, py)
            path.lineTo(px, py) // a lone sample stays visible as a dot
            last = s
        }
        pen(c.on, 1.8f)
        paint.strokeCap = Paint.Cap.ROUND
        paint.strokeJoin = Paint.Join.ROUND
        canvas.drawPath(path, paint)
        paint.strokeCap = Paint.Cap.BUTT
        paint.strokeJoin = Paint.Join.MITER
    }

    private fun buttons(list: List<FaceButton>, x: Float, y: Float, x2: Float, y2: Float, gap: Float) {
        val width = (x2 - x - (list.size - 1) * gap) / list.size
        list.forEachIndexed { i, b ->
            val a = x + i * (width + gap)
            val e = a + width
            poly(
                cut(a, y, e, y2, 7f, 2f), fill = if (b.hot) c.amber else null, stroke = c.edge, width = 1.2f,
                shader = if (b.hot) null else fade(y, y2, c.keyHigh, c.keyLow)
            )
            if (!b.hot) {
                line(a + 7, y + 1.5f, e - 3, y + 1.5f, c.keyRim)
                poly(listOf(e - 2 to y2 - 10, e - 2 to y2 - 7, e - 7 to y2 - 2, e - 10 to y2 - 2), fill = c.amber)
            }
            val size = min(12f, 12f * (width - 8) / measure(b.text, 12f, true))
            text(b.text, (a + e) / 2, (y + y2) / 2 + size * .36f, size, if (b.hot) c.amberInk else c.text, Paint.Align.CENTER, strong = true)
        }
    }

    private companion object {
        const val PAD = 9f
        const val BUTTON = 34f
        const val GAP_MS = 12 * 60 * 60 * 1000L
    }
}
