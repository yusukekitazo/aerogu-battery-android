package jp.aerogu.battery

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.content.Context
import android.content.pm.PackageManager
import android.os.Handler
import android.os.Looper
import java.util.UUID

class RawReading(
    val instanceId: Int,
    val hasDescription: Boolean
) {
    var description: String? = null
    var percent: Int? = null
    var status: String = "未読"
}

class ReadOutcome(
    val address: String,
    val readings: List<RawReading>,
    val serviceCount: Int,
    val batteryServiceCount: Int,
    val error: String?
) {
    /** Another read or the app itself is using the keyboard: this says nothing about it. */
    val busy: Boolean get() = error == BUSY
    val described: Boolean get() = readings.none { it.hasDescription && it.description == null }
    val labels: List<String> get() = BatteryLabel.labels(readings.map { it.description })

    companion object {
        /** Also known to readBattery in studio/src/app.ts. */
        const val BUSY = "読み取り中です"
    }
}

/**
 * Reads every Battery Level (0x2A19) of the selected keyboard once and closes.
 *
 * - Reads only while the keyboard is already connected; it is never woken up.
 * - GATT operations run strictly one at a time.
 * - All callbacks and state live on the main thread.
 * - Lint cannot see that [guarded] handles a revoked permission.
 */
@SuppressLint("MissingPermission")
class BatteryReader(context: Context) {

    companion object {
        private val BATTERY_SERVICE = uuid16("180f")
        private val BATTERY_LEVEL = uuid16("2a19")
        private val USER_DESCRIPTION = uuid16("2901")

        /** Main thread only. The app and the widget must not read at once. */
        private var busy = false

        private fun uuid16(short: String): UUID =
            UUID.fromString("0000$short-0000-1000-8000-00805f9b34fb")

        fun hasPermission(context: Context): Boolean =
            context.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) ==
                PackageManager.PERMISSION_GRANTED
    }

    private val app = context.applicationContext
    private val handler = Handler(Looper.getMainLooper())
    private val queue = ArrayDeque<(BluetoothGatt) -> Boolean>()
    private val readings = mutableListOf<RawReading>()
    private var current: RawReading? = null
    private var gatt: BluetoothGatt? = null
    private var serviceCount = 0
    private var batteryServiceCount = 0
    private var address = ""
    private var onDone: ((ReadOutcome) -> Unit)? = null
    private val timeout = Runnable { finish("時間切れ") }

    /** Call on the main thread. [done] is always called exactly once. */
    fun read(address: String, timeoutMs: Long, done: (ReadOutcome) -> Unit) {
        this.address = address
        if (busy || StudioLink.active > 0) {
            done(ReadOutcome(address, emptyList(), 0, 0, ReadOutcome.BUSY))
            return
        }
        busy = true
        onDone = done
        handler.postDelayed(timeout, timeoutMs)
        try {
            val manager = app.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
            if (!hasPermission(app)) return finish("Bluetoothの許可がありません")
            if (manager?.adapter?.isEnabled != true) return finish("Bluetoothがオフです")
            val device = manager.getConnectedDevices(BluetoothProfile.GATT)
                .firstOrNull { it.address == address } ?: return finish("未接続")
            gatt = device.connectGatt(
                app, false, callback, BluetoothDevice.TRANSPORT_LE,
                BluetoothDevice.PHY_LE_1M_MASK, handler
            ) ?: return finish("接続できませんでした")
        } catch (e: SecurityException) {
            finish("Bluetoothの許可がありません")
        }
    }

    private val callback = object : BluetoothGattCallback() {

        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
            if (onDone == null) return
            if (status != BluetoothGatt.GATT_SUCCESS || newState != BluetoothProfile.STATE_CONNECTED) {
                finish("接続が切れました (status=$status)")
                return
            }
            guarded { if (!g.discoverServices()) finish("サービスを調べられませんでした") }
        }

        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
            if (onDone == null) return
            if (status != BluetoothGatt.GATT_SUCCESS) {
                finish("サービスを調べられませんでした (status=$status)")
                return
            }
            // getService(uuid) returns only the first match, but a split
            // keyboard has one Battery Service per half: walk all of them.
            serviceCount = g.services.size
            val batteryServices = g.services.filter { it.uuid == BATTERY_SERVICE }
            batteryServiceCount = batteryServices.size
            for (service in batteryServices) {
                for (level in service.characteristics.filter { it.uuid == BATTERY_LEVEL }) {
                    val descriptor = level.getDescriptor(USER_DESCRIPTION)
                    val reading = RawReading(service.instanceId, descriptor != null)
                    readings.add(reading)
                    if (descriptor != null) {
                        queue.addLast { current = reading; it.readDescriptor(descriptor) }
                    }
                    queue.addLast { current = reading; it.readCharacteristic(level) }
                }
            }
            if (readings.isEmpty()) finish("Battery Levelがありません") else next()
        }

        // API 33+ calls the overloads with a value, API 31-32 the old ones.
        @Deprecated("Used on API 31-32")
        @Suppress("DEPRECATION")
        override fun onCharacteristicRead(
            g: BluetoothGatt, c: BluetoothGattCharacteristic, status: Int
        ) = gotLevel(c.value, status)

        override fun onCharacteristicRead(
            g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray, status: Int
        ) = gotLevel(value, status)

        @Deprecated("Used on API 31-32")
        @Suppress("DEPRECATION")
        override fun onDescriptorRead(
            g: BluetoothGatt, d: BluetoothGattDescriptor, status: Int
        ) = gotDescription(d.value, status)

        override fun onDescriptorRead(
            g: BluetoothGatt, d: BluetoothGattDescriptor, status: Int, value: ByteArray
        ) = gotDescription(value, status)
    }

    private fun gotLevel(value: ByteArray?, status: Int) {
        if (onDone == null) return
        current?.let { reading ->
            reading.status = "status=$status"
            val percent = value?.firstOrNull()?.toInt()?.and(0xFF)
            if (status == BluetoothGatt.GATT_SUCCESS && percent != null && percent <= 100) {
                reading.percent = percent
            }
        }
        next()
    }

    private fun gotDescription(value: ByteArray?, status: Int) {
        if (onDone == null) return
        if (status == BluetoothGatt.GATT_SUCCESS && value != null) {
            current?.description = value.toString(Charsets.UTF_8).trim('\u0000', ' ')
        }
        next()
    }

    private fun next() = guarded {
        val g = gatt
        while (g != null) {
            val operation = queue.removeFirstOrNull()
            if (operation == null) {
                finish(null)
                break
            }
            if (operation(g)) break
        }
    }

    private fun guarded(block: () -> Unit) {
        try {
            block()
        } catch (e: SecurityException) {
            finish("Bluetoothの許可がありません")
        }
    }

    private fun finish(error: String?) {
        val done = onDone ?: return
        onDone = null
        handler.removeCallbacks(timeout)
        queue.clear()
        try {
            gatt?.disconnect()
            gatt?.close()
        } catch (e: SecurityException) {
            // Permission revoked while reading; nothing is left to release.
        }
        gatt = null
        busy = false
        done(ReadOutcome(address, readings.toList(), serviceCount, batteryServiceCount, error))
    }
}
