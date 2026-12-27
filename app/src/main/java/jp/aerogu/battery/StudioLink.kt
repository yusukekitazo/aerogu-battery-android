package jp.aerogu.battery

import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONObject
import java.util.UUID

/**
 * ZMK Studio's RPC characteristic of the already paired and connected keyboard,
 * exposed to the bundled pages as `AeroguBle`. State lives on the main thread.
 */
@SuppressLint("MissingPermission")
class StudioLink(context: Context, private val web: WebView) {

    companion object {
        private val SERVICE = UUID.fromString("00000000-0196-6107-c967-c5cfb1c2482a")
        private val RPC = UUID.fromString("00000001-0196-6107-c967-c5cfb1c2482a")
        private val CCCD = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
        private const val OPEN_TIMEOUT_MS = 15_000L
        private const val WRITE_TIMEOUT_MS = 10_000L

        /** While set, the widget leaves the keyboard alone. Main thread only. */
        var active = 0
            private set
    }

    private val app = context.applicationContext
    private val handler = Handler(Looper.getMainLooper())
    private var gatt: BluetoothGatt? = null
    private var rpc: BluetoothGattCharacteristic? = null
    private var open = false
    private var mtu = 23
    private val chunks = ArrayDeque<ByteArray>()
    private val timeout = Runnable { fail("キーボードが応答しません") }

    @JavascriptInterface
    fun connect() { handler.post { start() } }

    @JavascriptInterface
    fun write(base64: String) {
        val bytes = Base64.decode(base64, Base64.DEFAULT)
        handler.post { send(bytes) }
    }

    @JavascriptInterface
    fun close() { handler.post { stop() } }

    private fun emit(event: String, payload: String) {
        web.evaluateJavascript(
            "window.__aeroguBle&&window.__aeroguBle(${JSONObject.quote(event)},${JSONObject.quote(payload)})",
            null
        )
    }

    private fun start() {
        stop()
        guarded {
            val address = BatteryStore(app).address
            val manager = app.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
            val device = if (!BatteryReader.hasPermission(app)) null else
                manager?.getConnectedDevices(BluetoothProfile.GATT)?.firstOrNull { it.address == address }
            if (device == null) {
                emit("closed", "キーボードがつながっていません")
                return@guarded
            }
            handler.postDelayed(timeout, OPEN_TIMEOUT_MS)
            active++
            gatt = device.connectGatt(
                app, false, callback, BluetoothDevice.TRANSPORT_LE,
                BluetoothDevice.PHY_LE_1M_MASK, handler
            )
            if (gatt == null) {
                active--
                handler.removeCallbacks(timeout)
                emit("closed", "接続できませんでした")
            }
        }
    }

    /** Releases the connection without telling the page. */
    fun stop() {
        handler.removeCallbacks(timeout)
        chunks.clear()
        rpc = null
        open = false
        mtu = 23
        val g = gatt ?: return
        gatt = null
        active--
        try {
            g.disconnect()
            g.close()
        } catch (e: SecurityException) {
            // Permission revoked; the system has already dropped the connection.
        }
    }

    private fun fail(message: String) {
        if (gatt == null) return
        stop()
        emit("closed", message)
    }

    private inline fun guarded(block: () -> Unit) {
        try {
            block()
        } catch (e: SecurityException) {
            stop()
            emit("closed", "Bluetoothの許可がありません")
        }
    }

    private fun send(bytes: ByteArray) {
        if (!open) return emit("closed", "Bluetooth接続が切れました")
        // At most 20 bytes per write until a larger MTU is agreed.
        for (start in bytes.indices step mtu - 3) {
            chunks.addLast(bytes.copyOfRange(start, minOf(bytes.size, start + mtu - 3)))
        }
        if (chunks.isEmpty()) emit("written", "") else writeNext()
    }

    private fun writeNext() = guarded {
        val chunk = chunks.firstOrNull() ?: return@guarded
        val g = gatt ?: return@guarded
        val c = rpc ?: return@guarded
        handler.postDelayed(timeout, WRITE_TIMEOUT_MS)
        val started = if (Build.VERSION.SDK_INT >= 33) {
            g.writeCharacteristic(c, chunk, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT) ==
                BluetoothStatusCodes.SUCCESS
        } else {
            @Suppress("DEPRECATION")
            run {
                c.writeType = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
                c.value = chunk
                g.writeCharacteristic(c)
            }
        }
        if (!started) fail("キーボードに送れませんでした")
    }

    private val callback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
            if (g !== gatt) return
            if (newState != BluetoothProfile.STATE_CONNECTED) return fail("Bluetooth接続が切れました")
            guarded { if (!g.requestMtu(247)) g.discoverServices() }
        }

        override fun onMtuChanged(g: BluetoothGatt, value: Int, status: Int) {
            if (g !== gatt) return
            if (status == BluetoothGatt.GATT_SUCCESS) mtu = value.coerceIn(23, 247)
            if (rpc == null) guarded { g.discoverServices() }
        }

        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
            if (g !== gatt || rpc != null) return
            val c = g.getService(SERVICE)?.getCharacteristic(RPC)
                ?: return fail("このキーボードのFWはStudioに対応していません")
            val config = c.getDescriptor(CCCD) ?: return fail("Studioの受信を始められませんでした")
            rpc = c
            val value = if (c.properties and BluetoothGattCharacteristic.PROPERTY_INDICATE != 0) {
                BluetoothGattDescriptor.ENABLE_INDICATION_VALUE
            } else {
                BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
            }
            guarded {
                g.setCharacteristicNotification(c, true)
                val started = if (Build.VERSION.SDK_INT >= 33) {
                    g.writeDescriptor(config, value) == BluetoothStatusCodes.SUCCESS
                } else {
                    @Suppress("DEPRECATION")
                    run {
                        config.value = value
                        g.writeDescriptor(config)
                    }
                }
                if (!started) fail("Studioの受信を始められませんでした")
            }
        }

        override fun onDescriptorWrite(g: BluetoothGatt, d: BluetoothGattDescriptor, status: Int) {
            if (g !== gatt || open) return
            if (status != BluetoothGatt.GATT_SUCCESS) {
                return fail("Studioの受信を始められませんでした (status=$status)")
            }
            handler.removeCallbacks(timeout)
            open = true
            emit("open", BatteryStore(app).name ?: "keyboard")
        }

        override fun onCharacteristicWrite(
            g: BluetoothGatt, c: BluetoothGattCharacteristic, status: Int
        ) {
            if (g !== gatt || chunks.isEmpty()) return
            handler.removeCallbacks(timeout)
            if (status != BluetoothGatt.GATT_SUCCESS) return fail("キーボードに送れませんでした (status=$status)")
            chunks.removeFirst()
            if (chunks.isEmpty()) emit("written", "") else writeNext()
        }

        @Deprecated("Used on API 31-32")
        @Suppress("DEPRECATION")
        override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic) =
            received(g, c, c.value)

        override fun onCharacteristicChanged(
            g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray
        ) = received(g, c, value)

        private fun received(g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray) {
            if (g === gatt && c.uuid == RPC) emit("data", Base64.encodeToString(value, Base64.NO_WRAP))
        }
    }
}
