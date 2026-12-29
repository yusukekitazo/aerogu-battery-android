package jp.aerogu.battery

/**
 * Background of the widgets. [color]: "#rrggbb", or empty for the armor, which
 * is white by day and gunmetal by night. [clear]: how much of the wallpaper
 * shows through, 0 to 100.
 */
class WidgetLook private constructor(val color: String, val clear: Int) {
    val rgb: Int? get() = color.takeIf { it.isNotEmpty() }?.let { it.substring(1).toInt(16) or OPAQUE }

    companion object {
        private const val OPAQUE = 0xFF shl 24
        private val HEX = Regex("#[0-9a-f]{6}")

        fun of(color: String, clear: Int) =
            WidgetLook(color.lowercase().takeIf { HEX.matches(it) }.orEmpty(), clear.coerceIn(0, 100))
    }
}
