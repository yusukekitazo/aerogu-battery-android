package jp.aerogu.battery

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BatteryStateTest {
    private val minute = 60_000L

    private fun run(vararg reads: Triple<Long, Int?, Int?>): List<Slot> {
        var slots = emptyList<Slot>()
        for ((time, left, right) in reads) {
            slots = BatteryState.merge(slots, listOf("R" to right, "L" to left), time)
        }
        return slots
    }

    @Test
    fun leftComesFirst() {
        assertEquals(listOf("L 85%", "R 72%"), run(Triple(0L, 85, 72)).map { it.text })
    }

    @Test
    fun realReadingsOf20261227AreUnstableOnTheRightOnly() {
        val slots = run(
            Triple(0L, 89, 0), Triple(13 * minute, 89, 44),
            Triple(13 * minute + 23_000, 89, 41), Triple(13 * minute + 35_000, 90, 84)
        )
        assertEquals(listOf("L 90%", "R 測定不安定"), slots.map { it.text })
    }

    @Test
    fun lowFromTwentyPercent() {
        val slots = run(Triple(0L, 20, 21))
        assertEquals(listOf(true, false), slots.map { it.low })
        assertFalse(run(Triple(0L, 89, 84), Triple(minute, 89, 5))[1].low)
    }

    @Test
    fun oldSamplesLeaveTheWindow() {
        val slots = run(Triple(0L, 89, 40), Triple(31 * minute, 88, 84))
        assertEquals("R 84%", slots[1].text)
    }

    @Test
    fun leftZeroMeansDisconnectedAndIsNotInstability() {
        val slots = run(Triple(0L, 89, 72), Triple(minute, 0, 72), Triple(2 * minute, 89, 72))
        assertFalse(slots[0].unstable)
        assertEquals("L --", run(Triple(0L, 89, 72), Triple(minute, 0, 72))[0].text)
    }

    @Test
    fun failureKeepsOldValuesButMarksThem() {
        val before = run(Triple(0L, 89, 72))
        val after = BatteryState.merge(before, emptyList(), minute)
        assertEquals(before.map { it.text }, after.map { it.text })
        assertTrue(after.none { it.fresh })
        assertEquals(0L, after[0].timeMs)
        val half = run(Triple(0L, 89, 72), Triple(minute, 88, null))
        assertEquals("R 72%", half[1].text)
        assertTrue(half[0].fresh)
        assertFalse(half[1].fresh)
    }

    @Test
    fun logKeepsOneValuePerHalfHourForSevenDays() {
        var log = emptyMap<String, List<Sample>>()
        val day = 24 * 60 * minute
        for (time in 0L..8 * day step 15 * minute) {
            log = BatteryState.log(log, listOf(Slot("L", 80, time, true), Slot("R", 70, time, false)), time)
        }
        assertEquals(7 * 48 + 1, log["L"]!!.size)
        assertEquals(day, log["L"]!!.first().timeMs)
        assertEquals(emptyList<Sample>(), log["R"])
        assertEquals(log, BatteryState.decodeLog(BatteryState.encodeLog(log)))
        assertEquals(emptyMap<String, List<Sample>>(), BatteryState.decodeLog(null))
    }

    @Test
    fun faceFollowsTheSize() {
        // Pixel's cells, and shorter ones such as on an unfolded screen.
        val sizes = mapOf(
            "MINI" to (78f to 101f), "SHORT" to (171f to 101f), "SMALL" to (171f to 224f),
            "TALL" to (171f to 343f), "ROW" to (358f to 101f), "WIDE" to (358f to 224f), "LARGE" to (358f to 260f)
        )
        for ((name, size) in sizes) assertEquals(name, FaceKind.of(size.first, size.second).name)
    }

    @Test
    fun encodingRoundTrips() {
        val slots = run(Triple(0L, 89, 0), Triple(minute, 0, 44))
        assertEquals(slots, BatteryState.decode(BatteryState.encode(slots)))
        val empty = run(Triple(0L, 0, null))
        assertEquals(empty, BatteryState.decode(BatteryState.encode(empty)))
        assertEquals(emptyList<Slot>(), BatteryState.decode(null))
        assertEquals(emptyList<Slot>(), BatteryState.decode("broken"))
    }
}
