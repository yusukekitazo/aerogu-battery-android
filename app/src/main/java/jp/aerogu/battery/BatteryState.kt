package jp.aerogu.battery

import kotlin.math.abs

/** One accepted measurement. */
data class Sample(val timeMs: Long, val percent: Int)

/**
 * What is known about one half.
 *
 * @param percent last known value, null when there is none (shown as "--")
 * @param timeMs when that value was read
 * @param fresh false when the latest attempt did not deliver this half
 * @param history recent samples, used only to detect an unstable measurement
 */
data class Slot(
    val label: String,
    val percent: Int?,
    val timeMs: Long,
    val fresh: Boolean,
    val history: List<Sample> = emptyList()
) {
    val unstable: Boolean get() = BatteryState.isUnstable(history)

    /** The value to show: the middle of the last minutes while the reading swings. */
    val shown: Int? get() = if (percent != null && unstable) BatteryState.middle(history) else percent

    val low: Boolean get() = !unstable && percent != null && percent <= BatteryState.LOW

    /** Value without the label, for layouts that show the label separately. */
    val value: String
        get() = when {
            percent == null -> "--"
            unstable -> "約$shown%"
            else -> "$percent%"
        }

    val text: String get() = "$label $value"
}

/** Pure state logic, kept free of Android classes so it can be unit tested. */
object BatteryState {
    const val WINDOW_MS = 30 * 60 * 1000L

    /** Only this much of the history counts: one odd value must not mark a half for long. */
    private const val UNSTABLE_MS = 6 * 60 * 1000L

    /** A battery does not move this much within minutes in normal use (it is 0.15 V). */
    const val UNSTABLE_RANGE = 20

    const val LOW = 20

    private const val ZERO_MS = 3 * 60 * 1000L

    private const val MAX_SAMPLES = 20

    /** Zeros are left out: ZMK reports 0 until its first measurement after a restart. */
    private fun recent(history: List<Sample>): List<Sample> {
        val now = history.lastOrNull()?.timeMs ?: return emptyList()
        return history.filter { now - it.timeMs <= UNSTABLE_MS && it.percent > 0 }
    }

    fun middle(history: List<Sample>): Int? = recent(history).map { it.percent }.sorted().let { it.getOrNull(it.size / 2) }

    fun isUnstable(history: List<Sample>): Boolean {
        val recent = recent(history)
        // A single step is a cable, a charger or a restart. Going back and forth is not.
        val steps = recent.zipWithNext { a, b -> b.percent - a.percent }.filter { abs(it) >= UNSTABLE_RANGE }
        return steps.any { it > 0 } && steps.any { it < 0 } || steps.size > 1
    }

    /** The latest attempt failed as a whole: keep the values, mark them old. */
    fun failed(previous: List<Slot>): List<Slot> = previous.map { it.copy(fresh = false) }

    /**
     * One finished read. An interrupted one must change nothing but the age: half of the
     * descriptions would name the halves "1" and "2", and drop left, right and their graph.
     *
     * @param described false when a half's description was announced but could not be read
     */
    fun record(
        previous: List<Slot>, values: List<Pair<String, Int?>>, error: String?, described: Boolean, nowMs: Long
    ): List<Slot> =
        if (error != null || !described && previous.isNotEmpty()) failed(previous) else merge(previous, values, nowMs)

    /** @param values label to percent (null = that half could not be read) */
    fun merge(previous: List<Slot>, values: List<Pair<String, Int?>>, nowMs: Long): List<Slot> {
        if (values.isEmpty()) return failed(previous)
        return values.map { (label, percent) ->
            val old = previous.firstOrNull { it.label == label }
            val recent = old?.history.orEmpty()
                .filter { nowMs - it.timeMs in 0..WINDOW_MS }
            when {
                percent == null ->
                    old?.copy(fresh = false, history = recent)
                        ?: Slot(label, null, nowMs, fresh = false)
                // ZMK reports 0 for a disconnected peripheral: not a measurement.
                label == BatteryLabel.LEFT && percent == 0 ->
                    Slot(label, null, nowMs, fresh = true, history = recent)
                // The connected half says 0 right after a restart. Only believe it when it lasts
                // or when the battery was nearly empty before.
                percent == 0 && (old?.percent ?: 100) > LOW && recent.none { it.percent == 0 && nowMs - it.timeMs >= ZERO_MS } ->
                    Slot(label, old?.percent, old?.timeMs ?: nowMs, fresh = false, history = (recent + Sample(nowMs, 0)).takeLast(MAX_SAMPLES))
                else ->
                    Slot(
                        label, percent, nowMs, fresh = true,
                        history = (recent + Sample(nowMs, percent)).takeLast(MAX_SAMPLES)
                    )
            }
        }.sortedBy { it.label }
    }

    /** The graph's memory: a value per half every 30 minutes, for 7 days. */
    const val LOG_MS = 7 * 24 * 60 * 60 * 1000L
    private const val LOG_STEP_MS = 30 * 60 * 1000L

    fun log(previous: Map<String, List<Sample>>, slots: List<Slot>, nowMs: Long): Map<String, List<Sample>> =
        previous.mapValues { (_, old) -> old.filter { nowMs - it.timeMs in 0..LOG_MS } } + slots.associate { s ->
            val old = previous[s.label].orEmpty().filter { nowMs - it.timeMs in 0..LOG_MS }
            val due = old.isEmpty() || nowMs - old.last().timeMs >= LOG_STEP_MS
            s.label to if (s.fresh && s.percent != null && !s.unstable && due) {
                old + Sample(nowMs, s.percent)
            } else old
        }

    fun encodeLog(log: Map<String, List<Sample>>): String = log.entries.joinToString(";") { (label, samples) ->
        "$label|" + samples.joinToString(",") { "${it.timeMs}:${it.percent}" }
    }

    fun decodeLog(text: String?): Map<String, List<Sample>> = text.orEmpty().split(";").mapNotNull { part ->
        val f = part.split("|")
        if (f.size == 2) f[0] to samples(f[1]) else null
    }.toMap()

    private fun samples(text: String): List<Sample> = text.split(",").mapNotNull { s ->
        val p = s.split(":")
        val t = p.getOrNull(0)?.toLongOrNull()
        val v = p.getOrNull(1)?.toIntOrNull()
        if (t != null && v != null) Sample(t, v) else null
    }

    fun encode(slots: List<Slot>): String = slots.joinToString(";") { s ->
        listOf(
            s.label,
            s.percent?.toString() ?: "-",
            s.timeMs.toString(),
            if (s.fresh) "1" else "0",
            s.history.joinToString(",") { "${it.timeMs}:${it.percent}" }
        ).joinToString("|")
    }

    fun decode(text: String?): List<Slot> {
        if (text.isNullOrEmpty()) return emptyList()
        return text.split(";").mapNotNull { part ->
            val f = part.split("|")
            if (f.size != 5) return@mapNotNull null
            val time = f[2].toLongOrNull() ?: return@mapNotNull null
            Slot(f[0], f[1].toIntOrNull(), time, f[3] == "1", samples(f[4]))
        }
    }
}
