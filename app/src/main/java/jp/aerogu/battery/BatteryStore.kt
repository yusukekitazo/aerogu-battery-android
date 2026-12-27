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
    /** Bindings handed over by Studio, waiting to be written into the firmware. */
    val keymap: String? get() = prefs.getString("keymap_$address", null)
    val target: String? get() = prefs.getString("target_$address", null)
    val job: String? get() = prefs.getString("job_$address", null)

    fun setKeymap(json: String?) = prefs.edit().putString("keymap_$address", json).apply()
    fun setTarget(json: String) = prefs.edit().putString("target_$address", json).apply()

    /** A finished job (null) also settles the handed over bindings. */
    fun setJob(json: String?) {
        val editor = prefs.edit().putString("job_$address", json)
        if (json == null) editor.remove("keymap_$address")
        editor.apply()
    }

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
