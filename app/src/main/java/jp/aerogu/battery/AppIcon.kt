package jp.aerogu.battery

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager

/** The launcher icon. Android offers only those built in, each as its own entry of the manifest. */
object AppIcon {
    /** Names as in studio/src/app.ts. The first is the one enabled in the manifest. */
    private val ENTRIES = linkedMapOf(
        "smoke" to "MainActivity", "gray" to "IconGray", "blue" to "IconBlue",
        "green" to "IconGreen", "wine" to "IconWine", "orange" to "IconOrange"
    )

    private fun entry(context: Context, name: String) =
        ComponentName(context.packageName, "jp.aerogu.battery.${ENTRIES.getValue(name)}")

    fun current(context: Context): String = ENTRIES.keys.firstOrNull {
        context.packageManager.getComponentEnabledSetting(entry(context, it)) ==
            PackageManager.COMPONENT_ENABLED_STATE_ENABLED
    } ?: ENTRIES.keys.first()

    fun choose(context: Context, name: String) {
        if (name !in ENTRIES || name == current(context)) return
        // The new one first: the app must never be without an entry.
        for (key in listOf(name) + (ENTRIES.keys - name)) {
            context.packageManager.setComponentEnabledSetting(
                entry(context, key),
                if (key == name) PackageManager.COMPONENT_ENABLED_STATE_ENABLED
                else PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                PackageManager.DONT_KILL_APP
            )
        }
    }
}
