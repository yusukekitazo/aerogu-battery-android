package jp.aerogu.battery

import android.content.Context

/** Selected keyboard and last known values, shared by the app and the widget. */
class BatteryStore(context: Context) {
    private val prefs = context.applicationContext
        .getSharedPreferences("aerogu_battery", Context.MODE_PRIVATE)

    val address: String? get() = prefs.getString("device_address", null)
    /** "auto" follows the phone, or "light" or "dark". For the app and the widgets. */
    var theme: String
        get() = prefs.getString("theme", null) ?: "auto"
        set(value) = prefs.edit().putString("theme", value).apply()

    val name: String? get() = prefs.getString("device_name", null)
    val slots: List<Slot> get() = BatteryState.decode(prefs.getString("slots", null))

    /** Kept per keyboard. */
    val log: Map<String, List<Sample>> get() = BatteryState.decodeLog(prefs.getString("log_$address", null))

    fun select(address: String, name: String) {
        val editor = prefs.edit()
        // Values of another keyboard must not be shown for this one.
        if (address != this.address) editor.remove("slots")
        editor.putString("device_address", address).putString("device_name", name).apply()
    }

    // Keymap work is kept per keyboard, so each one has its own repository.
    fun load(key: String): String? = prefs.getString("${key}_$address", null)
    fun save(address: String, key: String, json: String?) =
        prefs.edit().putString("${key}_$address", json).apply()

    fun record(outcome: ReadOutcome) {
        // The user switched keyboards while this read was running.
        if (outcome.address != address) return
        val now = System.currentTimeMillis()
        val next = if (outcome.error != null && outcome.readings.isEmpty()) {
            BatteryState.failed(slots)
        } else {
            BatteryState.merge(
                slots,
                outcome.labels.zip(outcome.readings.map { it.percent }),
                now
            )
        }
        prefs.edit().putString("slots", BatteryState.encode(next))
            .putString("log_$address", BatteryState.encodeLog(BatteryState.log(log, next, now)))
            .apply()
    }
}
