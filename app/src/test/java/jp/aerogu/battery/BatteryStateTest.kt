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
    fun swingingReadingsShowTheMiddle() {
        val slots = run(
            Triple(0L, 89, 80), Triple(minute, 89, 44),
            Triple(minute + 23_000, 89, 41), Triple(minute + 35_000, 90, 84)
        )
        assertEquals(listOf("L 90%", "R 約80%"), slots.map { it.text })
        assertEquals("R 82%", (0..1).fold(slots) { s, i ->
            BatteryState.merge(s, listOf("L" to 90, "R" to 82), (10 + i) * minute)
        }[1].text)
    }

    @Test
    fun oneStepIsACableAndNotUnstable() {
        assertEquals("R 95%", run(Triple(0L, 89, 70), Triple(minute, 89, 95), Triple(2 * minute, 89, 95))[1].text)
    }

    @Test
    fun zeroAfterRestartKeepsTheOldValueUnlessItLasts() {
        val slots = run(Triple(0L, 89, 72), Triple(minute, 89, 0))
        assertEquals("R 72%", slots[1].text)
        assertFalse(slots[1].fresh)
        assertFalse(run(Triple(0L, 89, 72), Triple(minute, 89, 0), Triple(2 * minute, 89, 71))[1].unstable)
        assertEquals("R 0%", run(Triple(0L, 89, 72), Triple(minute, 89, 0), Triple(5 * minute, 89, 0))[1].text)
        assertEquals("R --", run(Triple(0L, 89, 0))[1].text)
        assertEquals("R 0%", run(Triple(0L, 89, 5), Triple(minute, 89, 0))[1].text)
    }

    @Test
    fun lowFromTwentyPercent() {
        val slots = run(Triple(0L, 20, 21))
        assertEquals(listOf(true, false), slots.map { it.low })
        assertFalse(run(Triple(0L, 89, 84), Triple(minute, 89, 5), Triple(2 * minute, 89, 80))[1].low)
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
    fun interruptedReadKeepsLeftRightAndTheGraph() {
        val before = run(Triple(0L, 89, 72))
        val log = BatteryState.log(emptyMap(), before, 0L)
        val partial = BatteryLabel.labels(listOf(null, null)).zip(listOf(72, null))
        for ((error, described) in listOf("時間切れ" to false, null to false)) {
            val after = BatteryState.record(before, partial, error, described, 40 * minute)
            assertEquals(listOf("L 89%", "R 72%"), after.map { it.text })
            assertTrue(after.none { it.fresh })
            assertEquals(log, BatteryState.log(log, after, 40 * minute))
        }
        // Really other batteries now: the old graph stays for its seven days.
        val other = BatteryState.record(before, listOf("1" to 50), null, true, 40 * minute)
        assertEquals(listOf("1 50%"), other.map { it.text })
        assertEquals(setOf("L", "R", "1"), BatteryState.log(log, other, 40 * minute).keys)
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
