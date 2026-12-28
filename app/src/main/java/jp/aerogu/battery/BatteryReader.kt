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
 * Reads every Battery Level (0x2A19) of the selected keyboard: once ([read]), or
 * again and again on one connection ([follow]).
 *
 * - Nothing is ever written to the keyboard. Its notifications are only listened to:
 *   Android itself has usually asked for them, and [again] covers the case that not.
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

        fun connected(context: Context, address: String?): Boolean = try {
            hasPermission(context) && (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)
                ?.getConnectedDevices(BluetoothProfile.GATT).orEmpty().any { it.address == address }
        } catch (e: SecurityException) {
            false
        }
    }

    private val app = context.applicationContext
    private val handler = Handler(Looper.getMainLooper())
    private val queue = ArrayDeque<(BluetoothGatt) -> Boolean>()
    private val readings = mutableListOf<RawReading>()
    private val levels = mutableListOf<Pair<BluetoothGattCharacteristic, RawReading>>()
    private var current: RawReading? = null
    private var following = false
    private var listening = false

    /** This reader is in the middle of a pass and holds [busy]. */
    private var running = false
    private var gatt: BluetoothGatt? = null
    private var serviceCount = 0
    private var batteryServiceCount = 0
    private var address = ""
    private var onDone: ((ReadOutcome) -> Unit)? = null
    private val timeout = Runnable { finish("時間切れ") }

    /** Call on the main thread. [done] is always called exactly once. */
    fun read(address: String, timeoutMs: Long, done: (ReadOutcome) -> Unit) = start(address, timeoutMs, done)

    /**
     * Stays connected. [changed] gets every new state; one with an error is the last one,
     * and the connection is closed by then.
     */
    fun follow(address: String, timeoutMs: Long, changed: (ReadOutcome) -> Unit) {
        following = true
        start(address, timeoutMs, changed)
    }

    /** One more pass while following. Skipped while someone else is using the keyboard. */
    fun again(timeoutMs: Long) {
        if (!following || running || gatt == null || busy || StudioLink.active > 0) return
        busy = true
        running = true
        handler.postDelayed(timeout, timeoutMs)
        for ((level, reading) in levels) queue.addLast { current = reading; it.readCharacteristic(level) }
        next()
    }

    /** Ends following without another word. */
    fun stop() {
        onDone = null
        close()
    }

    private fun start(address: String, timeoutMs: Long, done: (ReadOutcome) -> Unit) {
        this.address = address
        if (busy || StudioLink.active > 0) {
            following = false
            done(ReadOutcome(address, emptyList(), 0, 0, ReadOutcome.BUSY))
            return
        }
        busy = true
        running = true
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
            if (g !== gatt || onDone == null) return
            if (status != BluetoothGatt.GATT_SUCCESS || newState != BluetoothProfile.STATE_CONNECTED) {
                finish(if (listening) "未接続" else "接続が切れました (status=$status)")
                return
            }
            guarded { if (!g.discoverServices()) finish("サービスを調べられませんでした") }
        }

        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
            if (!running) return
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
                    levels.add(level to reading)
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

        @Deprecated("Used on API 31-32")
        @Suppress("DEPRECATION")
        override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic) =
            changed(c, c.value)

        override fun onCharacteristicChanged(
            g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray
        ) = changed(c, value)
    }

    private fun percent(value: ByteArray?): Int? =
        value?.firstOrNull()?.toInt()?.and(0xFF)?.takeIf { it <= 100 }

    /** The keyboard says a new value by itself. */
    private fun changed(c: BluetoothGattCharacteristic, value: ByteArray?) {
        val reading = levels.firstOrNull { it.first.instanceId == c.instanceId }?.second ?: return
        reading.percent = percent(value) ?: return
        // In the middle of a pass its end tells everything at once.
        if (following && !running) onDone?.invoke(outcome(null))
    }

    private fun gotLevel(value: ByteArray?, status: Int) {
        if (!running) return
        current?.let { reading ->
            reading.status = "status=$status"
            reading.percent = if (status == BluetoothGatt.GATT_SUCCESS) percent(value) else null
        }
        next()
    }

    private fun gotDescription(value: ByteArray?, status: Int) {
        if (!running) return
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

    private fun outcome(error: String?) =
        ReadOutcome(address, readings.toList(), serviceCount, batteryServiceCount, error)

    /** The end of a pass, or with an error of the connection as well. */
    private fun finish(error: String?) {
        val done = onDone ?: return
        if (error == null && following) {
            endPass()
            if (!listening) guarded { for ((level, _) in levels) gatt?.setCharacteristicNotification(level, true) }
            listening = true
            // Listening may have failed and closed everything.
            if (onDone != null) done(outcome(null))
            return
        }
        onDone = null
        close()
        done(outcome(error))
    }

    private fun endPass() {
        handler.removeCallbacks(timeout)
        queue.clear()
        if (running) busy = false
        running = false
    }

    private fun close() {
        following = false
        endPass()
        try {
            gatt?.disconnect()
            gatt?.close()
        } catch (e: SecurityException) {
            // Permission revoked while reading; nothing is left to release.
        }
        gatt = null
    }
}
