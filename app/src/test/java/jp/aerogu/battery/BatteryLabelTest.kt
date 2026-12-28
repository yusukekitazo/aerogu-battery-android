package jp.aerogu.battery

import org.junit.Assert.assertEquals
import org.junit.Test

class BatteryLabelTest {
    @Test
    fun aerogu34PairAsSeenOnTheDevice() {
        assertEquals(listOf("R", "L"), BatteryLabel.labels(listOf(null, "Peripheral 0")))
        assertEquals(listOf("L", "R"), BatteryLabel.labels(listOf("Peripheral 0", null)))
    }

    @Test
    fun ambiguousReadingsAreOnlyNumbered() {
        assertEquals(listOf("1", "2"), BatteryLabel.labels(listOf(null, null)))
        assertEquals(listOf("1", "2"), BatteryLabel.labels(listOf("Peripheral 0", "Peripheral 1")))
        assertEquals(listOf("1"), BatteryLabel.labels(listOf(null)))
        assertEquals(emptyList<String>(), BatteryLabel.labels(emptyList()))
    }

    @Test
    fun oneLineForTheNotification() {
        val slot = { label: String, percent: Int? -> Slot(label, percent, 0L, true) }
        assertEquals("左 89%　右 --", BatteryLabel.sentence(listOf(slot("L", 89), slot("R", null))))
        assertEquals("61%", BatteryLabel.sentence(listOf(slot("1", 61))))
        assertEquals("", BatteryLabel.sentence(emptyList()))
    }
}
