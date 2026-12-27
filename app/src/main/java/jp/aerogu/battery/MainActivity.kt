package jp.aerogu.battery

import android.Manifest
import android.app.Activity
import android.appwidget.AppWidgetManager
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.view.View
import android.view.Window
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Choose the keyboard, read once, add the widget. */
class MainActivity : Activity() {

    private lateinit var store: BatteryStore
    private lateinit var status: TextView
    private lateinit var values: TextView
    private lateinit var devices: LinearLayout
    private lateinit var readButton: Button
    private lateinit var details: TextView
    private lateinit var resumeButton: Button

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        requestWindowFeature(Window.FEATURE_NO_TITLE)
        store = BatteryStore(this)

        val pad = (20 * resources.displayMetrics.density).toInt()
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad, pad, pad)
        }
        fun text(size: Float) = TextView(this).apply {
            textSize = size
            setPadding(0, pad / 2, 0, pad / 2)
            root.addView(this)
        }
        fun button(label: String, action: () -> Unit) = Button(this).apply {
            text = label
            isAllCaps = false
            setOnClickListener { action() }
            root.addView(this)
        }

        text(20f).text = "aerogu バッテリー"
        values = text(28f)
        status = text(15f)
        readButton = button("残量を読む") { read() }
        button("キーマップを編集（DYA Studio）") { open(StudioActivity::class.java) }
        resumeButton = button("FWへの反映の続き") { open(ApplyActivity::class.java) }
        button("ホーム画面にウィジェットを追加") { addWidget() }
        text(16f).text = "使うキーボード"
        devices = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(devices)
        details = text(13f).apply { setTextIsSelectable(true) }

        val scroll = ScrollView(this).apply { addView(root) }
        setContentView(scroll)
        BundledWeb.fitSystemBars(this, scroll)
        BatteryJob.schedule(this)

        if (!BatteryReader.hasPermission(this)) {
            requestPermissions(arrayOf(Manifest.permission.BLUETOOTH_CONNECT), 1)
        }
    }

    override fun onResume() {
        super.onResume()
        showDevices()
        showValues()
    }

    override fun onRequestPermissionsResult(
        requestCode: Int, permissions: Array<out String>, grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        showDevices()
        BatteryWidget.render(this)
    }

    private fun open(screen: Class<out Activity>) {
        if (store.address == null || !BatteryReader.hasPermission(this)) {
            status.text = "先に下から使うキーボードを選んでください。"
            return
        }
        startActivity(Intent(this, screen))
    }

    private fun showValues() {
        resumeButton.visibility = if (store.job != null) View.VISIBLE else View.GONE
        val slots = store.slots
        values.text = if (slots.isEmpty()) "L --   R --" else slots.joinToString("   ") { it.text }
    }

    private fun showDevices() {
        devices.removeAllViews()
        if (!BatteryReader.hasPermission(this)) {
            status.text = "Bluetooth（付近のデバイス）の許可が必要です。"
            return
        }
        val adapter = (getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
        if (adapter?.isEnabled != true) {
            status.text = "Bluetoothをオンにしてください。"
            return
        }
        val bonded: List<BluetoothDevice> = try {
            adapter.bondedDevices.orEmpty().sortedBy { nameOf(it) }
        } catch (e: SecurityException) {
            emptyList()
        }
        for (device in bonded) {
            val name = nameOf(device)
            devices.addView(Button(this).apply {
                isAllCaps = false
                text = (if (device.address == store.address) "● " else "○ ") + name
                setOnClickListener {
                    store.select(device.address, name)
                    details.text = ""
                    status.text = "$name を選びました。"
                    showDevices()
                    showValues()
                    BatteryWidget.render(this@MainActivity)
                }
            })
        }
        if (store.address == null) status.text = "下から使うキーボードを選んでください。"
    }

    private fun nameOf(device: BluetoothDevice): String = try {
        device.name ?: device.address
    } catch (e: SecurityException) {
        device.address
    }

    private fun read() {
        val address = store.address
        if (address == null) {
            status.text = "下から使うキーボードを選んでください。"
            return
        }
        readButton.isEnabled = false
        status.text = "読み取り中…"
        BatteryReader(this).read(address, 20_000L) { outcome ->
            store.record(outcome)
            BatteryWidget.render(this, outcome.error)
            readButton.isEnabled = true
            showValues()
            showDetails(outcome)
        }
    }

    private fun showDetails(outcome: ReadOutcome) {
        val time = SimpleDateFormat("HH:mm:ss", Locale.JAPAN).format(Date())
        status.text = when {
            outcome.error != null -> "読めませんでした: ${outcome.error}"
            store.slots.any { it.unstable } ->
                "$time 読み取り。30分以内に${BatteryState.UNSTABLE_RANGE}%以上動いたため" +
                    "「測定不安定」と表示しています。充電を始めた直後や終えた直後にも出ます。"
            outcome.readings.size == 1 -> "$time 読み取り。値が1つしかありません。"
            else -> "$time 読み取り"
        }
        val labels = outcome.labels
        details.text = buildString {
            appendLine("詳細: サービス${outcome.serviceCount} / 電池サービス${outcome.batteryServiceCount}")
            outcome.readings.forEachIndexed { i, r ->
                appendLine(
                    "${labels[i]} 生の値=${r.percent ?: "読めず"} ${r.status}" +
                        " 説明=${r.description ?: if (r.hasDescription) "読めず" else "なし"} id=${r.instanceId}"
                )
            }
            for (slot in store.slots) {
                appendLine("${slot.label} 履歴: " + slot.history.joinToString(" → ") { "${it.percent}" })
            }
        }
    }

    private fun addWidget() {
        val manager = AppWidgetManager.getInstance(this)
        if (manager.isRequestPinAppWidgetSupported) {
            manager.requestPinAppWidget(ComponentName(this, BatteryWidget::class.java), null, null)
        } else {
            status.text = "ホーム画面の長押し→ウィジェットから追加してください。"
        }
    }
}
