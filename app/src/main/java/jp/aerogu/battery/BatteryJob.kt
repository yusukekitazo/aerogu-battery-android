package jp.aerogu.battery

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.bluetooth.BluetoothDevice
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent

/** Reads the batteries for the widget: every 15 minutes and after connecting. */
class BatteryJob : JobService() {

    override fun onStartJob(params: JobParameters): Boolean {
        val store = BatteryStore(this)
        val address = store.address
        if (address == null || !BatteryWidget.exists(this)) return false
        BatteryReader(this).read(address, 20_000L) { outcome ->
            store.record(outcome)
            BatteryWidget.render(this, outcome.error.takeUnless { outcome.busy })
            jobFinished(params, false)
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean = false

    companion object {
        private const val PERIODIC = 1
        private const val CONNECTED = 2

        fun schedule(context: Context) {
            val jobs = context.getSystemService(JobScheduler::class.java)
            if (!BatteryWidget.exists(context)) return jobs.cancel(PERIODIC)
            if (jobs.getPendingJob(PERIODIC) != null) return
            jobs.schedule(
                JobInfo.Builder(PERIODIC, ComponentName(context, BatteryJob::class.java))
                    .setPeriodic(15 * 60 * 1000L).build()
            )
        }

        /** Android finishes setting the keyboard up first. */
        fun afterConnecting(context: Context) {
            context.getSystemService(JobScheduler::class.java).schedule(
                JobInfo.Builder(CONNECTED, ComponentName(context, BatteryJob::class.java))
                    .setMinimumLatency(10_000L).setOverrideDeadline(60_000L).build()
            )
        }
    }
}

/** Android tells every app when a Bluetooth device connects. */
class ConnectReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != BluetoothDevice.ACTION_ACL_CONNECTED) return
        if (!BatteryReader.hasPermission(context)) return
        @Suppress("DEPRECATION")
        val device: BluetoothDevice? = intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE)
        if (device != null && device.address == BatteryStore(context).address) {
            BatteryService.sync(context)
            if (!BatteryWidget.exists(context)) return
            BatteryJob.schedule(context)
            BatteryJob.afterConnecting(context)
        }
    }
}
