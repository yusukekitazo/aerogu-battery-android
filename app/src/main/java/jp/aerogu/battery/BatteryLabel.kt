package jp.aerogu.battery

/**
 * Left/right judgement for the Battery Level characteristics.
 *
 * aerogu34: right half = BLE central, left half = peripheral. ZMK proxies the
 * peripheral battery with a User Description (0x2901) such as "Peripheral 0".
 * The central's own Battery Service (Zephyr BAS) has no User Description, so
 * the right half can only be recognised by comparing it with the other one.
 */
object BatteryLabel {
    const val LEFT = "L"
    const val RIGHT = "R"

    /** Labels for all characteristics of one read, in discovery order. */
    fun labels(descriptions: List<String?>): List<String> {
        val peripheral = descriptions.map { it.orEmpty().contains("Peripheral", ignoreCase = true) }
        // Only an unambiguous pair is judged; anything else stays "1", "2", ...
        if (descriptions.size == 2 && peripheral.count { it } == 1) {
            return peripheral.map { if (it) LEFT else RIGHT }
        }
        return descriptions.indices.map { (it + 1).toString() }
    }

    /** All halves in one line, for the notification. */
    fun sentence(slots: List<Slot>): String = slots.joinToString("　") {
        val hand = when (it.label) {
            LEFT -> "左"
            RIGHT -> "右"
            else -> if (slots.size == 1) "" else "${it.label}:"
        }
        "$hand ${it.value}".trim()
    }
}
