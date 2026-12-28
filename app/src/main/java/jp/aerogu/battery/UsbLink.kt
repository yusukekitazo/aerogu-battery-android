package jp.aerogu.battery

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbDeviceConnection
import android.hardware.usb.UsbEndpoint
import android.hardware.usb.UsbInterface
import android.hardware.usb.UsbManager
import android.os.Build
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * One USB serial (CDC ACM) port: the running keyboard or its bootloader. Bytes
 * only; what they mean is in studio/src. Used from the worker thread.
 */
class UsbLink(private val app: Context) {
    private class Port(val control: UsbInterface, val data: UsbInterface, val input: UsbEndpoint, val output: UsbEndpoint)

    private val manager = app.getSystemService(UsbManager::class.java)
    private var connection: UsbDeviceConnection? = null
    private var port: Port? = null
    private var name = ""
    private val buffer = ByteArray(4096)

    fun list() = JSONArray(devices().map {
        JSONObject().put("name", it.deviceName).put("vid", it.vendorId).put("pid", it.productId)
            .put("serial", portOf(it) != null)
    })

    private fun devices(): Collection<UsbDevice> = manager?.deviceList?.values.orEmpty()

    private fun portOf(device: UsbDevice): Port? {
        val all = (0 until device.interfaceCount).map { device.getInterface(it) }
        for ((i, data) in all.withIndex()) {
            if (data.interfaceClass != UsbConstants.USB_CLASS_CDC_DATA) continue
            val control = all.take(i).lastOrNull { it.interfaceClass == UsbConstants.USB_CLASS_COMM } ?: continue
            val bulk = (0 until data.endpointCount).map { data.getEndpoint(it) }
                .filter { it.type == UsbConstants.USB_ENDPOINT_XFER_BULK }
            val input = bulk.firstOrNull { it.direction == UsbConstants.USB_DIR_IN } ?: continue
            val output = bulk.firstOrNull { it.direction == UsbConstants.USB_DIR_OUT } ?: continue
            return Port(control, data, input, output)
        }
        return null
    }

    fun open(deviceName: String): JSONObject {
        close()
        val device = devices().firstOrNull { it.deviceName == deviceName } ?: return error("キーボードが抜かれました")
        val found = portOf(device) ?: return error("USBの書き込み口がありません")
        if (!allowed(device)) return error("USBの使用が許可されませんでした")
        val opened = try { manager?.openDevice(device) } catch (e: SecurityException) { null }
            ?: return error("USBを開けませんでした")
        // Takes the port over from Android's own driver.
        if (!opened.claimInterface(found.control, true) || !opened.claimInterface(found.data, true)) {
            opened.close()
            return error("USBを開けませんでした")
        }
        connection = opened
        port = found
        name = deviceName
        // 115200 baud, 8 bits, no parity, 1 stop bit; then "the computer is ready" (DTR).
        val line = byteArrayOf(0x00, 0xC2.toByte(), 0x01, 0x00, 0, 0, 8)
        opened.controlTransfer(0x21, 0x20, 0, found.control.id, line, line.size, 1000)
        opened.controlTransfer(0x21, 0x22, 1, found.control.id, null, 0, 1000)
        Thread.sleep(100)
        return JSONObject().put("id", opened.serial.orEmpty())
    }

    /**
     * The "1200 baud touch": firmware with that feature restarts into its bootloader.
     * zmk-feature-cdc-acm-bootloader-trigger looks at the port every 100 ms and wants to
     * see it open at 1200 baud, then closed; both states last long enough for that here.
     */
    fun touch(deviceName: String): JSONObject {
        val opened = open(deviceName)
        val c = connection
        val p = port
        if (opened.has("error") || c == null || p == null) return opened
        val line = byteArrayOf(0xB0.toByte(), 0x04, 0, 0, 0, 0, 8)
        c.controlTransfer(0x21, 0x20, 0, p.control.id, line, line.size, 1000)
        Thread.sleep(300)
        c.controlTransfer(0x21, 0x22, 0, p.control.id, null, 0, 1000)
        Thread.sleep(300)
        close()
        return JSONObject()
    }

    fun write(bytes: ByteArray): JSONObject {
        val c = connection
        val p = port
        if (c == null || p == null) return error("USBの接続が切れました")
        var sent = 0
        while (sent < bytes.size) {
            val n = c.bulkTransfer(p.output, bytes, sent, minOf(bytes.size - sent, 4096), 5000)
            if (n <= 0) return error("USBの接続が切れました")
            sent += n
        }
        return JSONObject()
    }

    fun read(timeoutMs: Int): JSONObject {
        val c = connection
        val p = port
        if (c == null || p == null) return error("USBの接続が切れました")
        val n = c.bulkTransfer(p.input, buffer, buffer.size, timeoutMs)
        if (n > 0) return JSONObject().put("data", Base64.encodeToString(buffer, 0, n, Base64.NO_WRAP))
        // No answer in time looks the same as an unplugged cable.
        return if (devices().any { it.deviceName == name }) JSONObject() else error("USBの接続が切れました")
    }

    @Synchronized
    fun close() {
        val c = connection ?: return
        connection = null
        port?.let {
            c.releaseInterface(it.data)
            c.releaseInterface(it.control)
        }
        port = null
        c.close()
    }

    private fun error(message: String) = JSONObject().put("error", message)

    /** Android asks the user once for each time a device is plugged in. */
    @SuppressLint("UnspecifiedRegisterReceiverFlag")
    private fun allowed(device: UsbDevice): Boolean {
        val usb = manager ?: return false
        if (usb.hasPermission(device)) return true
        val answered = CountDownLatch(1)
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) = answered.countDown()
        }
        val filter = IntentFilter(PERMISSION)
        if (Build.VERSION.SDK_INT >= 33) app.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
        else app.registerReceiver(receiver, filter)
        try {
            usb.requestPermission(
                device,
                PendingIntent.getBroadcast(
                    app, 0, Intent(PERMISSION).setPackage(app.packageName), PendingIntent.FLAG_MUTABLE
                )
            )
            answered.await(2, TimeUnit.MINUTES)
        } finally {
            app.unregisterReceiver(receiver)
        }
        return usb.hasPermission(device)
    }

    private companion object {
        const val PERMISSION = "jp.aerogu.battery.USB_PERMISSION"
    }
}
