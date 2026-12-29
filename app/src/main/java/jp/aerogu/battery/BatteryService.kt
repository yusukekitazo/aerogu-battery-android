package jp.aerogu.battery

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Real-time widgets while the app is closed. Android only lets an app stay with a
 * device when it shows a notification, so this one carries the batteries. Runs from
 * the keyboard's connection ([ConnectReceiver]) until it is gone.
 */
class BatteryService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private val leave = Runnable { leaveIfGone() }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        try {
            startForeground(ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
        } catch (e: IllegalStateException) {
            // Restarted by the system at a time when Android does not allow it.
            stopSelf()
            return START_NOT_STICKY
        } catch (e: SecurityException) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (!BatteryStore(this).live) {
            stopSelf()
            return START_NOT_STICKY
        }
        BatteryLive.hold(this, this) { error ->
            handler.removeCallbacks(leave)
            if (error != null) handler.postDelayed(leave, GONE_MS)
            getSystemService(NotificationManager::class.java).notify(ID, notification())
        }
        handler.removeCallbacks(leave)
        handler.postDelayed(leave, GONE_MS)
        return START_STICKY
    }

    private fun leaveIfGone() {
        if (!BatteryReader.connected(this, BatteryStore(this).address)) return stopSelf()
        handler.postDelayed(leave, GONE_MS)
    }

    override fun onDestroy() {
        handler.removeCallbacks(leave)
        BatteryLive.release(this)
        super.onDestroy()
    }

    private fun notification(): Notification {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL, getString(R.string.live_channel), NotificationManager.IMPORTANCE_LOW)
                .apply { setShowBadge(false) }
        )
        val store = BatteryStore(this)
        val slots = store.slots
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, StudioActivity::class.java).setAction("${StudioActivity.OPEN}home"),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val time = slots.maxOfOrNull { it.timeMs }?.let { SimpleDateFormat("H:mm", Locale.JAPAN).format(Date(it)) }
        val state = when {
            time == null -> "読み取り中"
            slots.any { it.fresh } -> "$time 更新"
            else -> "未接続・$time の値"
        }
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_battery)
            .setContentTitle(BatteryLabel.sentence(slots).ifEmpty { "残量" })
            .setContentText("${store.name.orEmpty()}・$state")
            .setContentIntent(open)
            .setOnlyAlertOnce(true).setOngoing(true).setShowWhen(false)
            .build()
    }

    companion object {
        private const val ID = 1
        private const val CHANNEL = "live"
        private const val GONE_MS = 60_000L

        /** Starts or stops it as the user has set. Safe to call at any time. */
        fun sync(context: Context) {
            val store = BatteryStore(context)
            val intent = Intent(context, BatteryService::class.java)
            if (!store.live) {
                context.stopService(intent)
                return
            }
            if (store.address == null || !BatteryReader.hasPermission(context)) return
            try {
                context.startForegroundService(intent)
            } catch (e: IllegalStateException) {
                // Not allowed from here: the next connection or opening the app starts it.
            }
        }
    }
}
