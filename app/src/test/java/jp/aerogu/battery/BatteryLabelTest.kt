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
}
