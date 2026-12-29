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

    /** Background of the widgets. */
    var look: WidgetLook
        get() = WidgetLook.of(prefs.getString("widget_color", null).orEmpty(), prefs.getInt("widget_clear", 0))
        set(value) = prefs.edit().putString("widget_color", value.color).putInt("widget_clear", value.clear).apply()

    /** Widgets in real time, at the price of a lasting notification. */
    var live: Boolean
        get() = prefs.getBoolean("live", false)
        set(value) = prefs.edit().putBoolean("live", value).apply()

    /** Minutes between two readings for the widgets when they are not in real time. */
    var minutes: Int
        get() = prefs.getInt("minutes", 15)
        set(value) = prefs.edit().putInt("minutes", value).apply()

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
        if (outcome.address != address || outcome.busy) return
        val now = System.currentTimeMillis()
        val next = BatteryState.record(
            slots, outcome.labels.zip(outcome.readings.map { it.percent }), outcome.error, outcome.described, now
        )
        prefs.edit().putString("slots", BatteryState.encode(next))
            .putString("log_$address", BatteryState.encodeLog(BatteryState.log(log, next, now)))
            .apply()
    }
}
