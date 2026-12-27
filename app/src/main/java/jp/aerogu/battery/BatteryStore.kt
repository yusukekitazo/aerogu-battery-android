package jp.aerogu.battery

import android.content.Context

/** Selected keyboard and last known values, shared by the app and the widget. */
class BatteryStore(context: Context) {
    private val prefs = context.applicationContext
        .getSharedPreferences("aerogu_battery", Context.MODE_PRIVATE)

    val address: String? get() = prefs.getString("device_address", null)
    val name: String? get() = prefs.getString("device_name", null)
    val slots: List<Slot> get() = BatteryState.decode(prefs.getString("slots", null))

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
        val next = if (outcome.error != null && outcome.readings.isEmpty()) {
            BatteryState.failed(slots)
        } else {
            BatteryState.merge(
                slots,
                outcome.labels.zip(outcome.readings.map { it.percent }),
                System.currentTimeMillis()
            )
        }
        prefs.edit().putString("slots", BatteryState.encode(next)).apply()
    }
}
