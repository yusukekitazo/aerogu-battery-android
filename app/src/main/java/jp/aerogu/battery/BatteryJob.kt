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

/**
 * Reads the batteries for the widget: as often as the user has set, and after connecting.
 *
 * Android repeats a job every 15 minutes at the most. Shorter times are a chain of single
 * jobs, each one ordering the next. The repeating one stays as well: it picks the chain up
 * again should it ever break.
 */
class BatteryJob : JobService() {
    private val stopped = HashSet<Int>()

    override fun onStartJob(params: JobParameters): Boolean {
        val store = BatteryStore(this)
        val address = store.address
        if (address == null || !BatteryWidget.exists(this)) return false
        // The chain was just here, or real time keeps the values new.
        val age = System.currentTimeMillis() - (store.slots.filter { it.fresh }.maxOfOrNull { it.timeMs } ?: 0)
        if (params.jobId == REPEATING && age in 0 until store.minutes * MINUTE / 2) {
            chain(this, params.jobId)
            return false
        }
        stopped -= params.jobId
        BatteryReader(this).read(address, 20_000L) { outcome ->
            store.record(outcome)
            BatteryWidget.render(this, outcome.error.takeUnless { outcome.busy })
            jobFinished(params, false)
            if (stopped.none { it == params.jobId }) chain(this, params.jobId)
        }
        return true
    }

    /** Cut off by Android: the repeating job goes on. */
    override fun onStopJob(params: JobParameters): Boolean {
        stopped += params.jobId
        return false
    }

    companion object {
        private const val REPEATING = 1
        private const val CONNECTED = 2

        /** Two numbers in turn: ordering a job with the number of the running one would end that one. */
        private val NEXT = listOf(3, 4)
        private const val MINUTE = 60_000L

        /** Every choice of the settings screen. */
        val CHOICES = listOf(5, 10, 15, 30, 60)

        fun schedule(context: Context) {
            val jobs = context.getSystemService(JobScheduler::class.java)
            if (!BatteryWidget.exists(context)) {
                jobs.cancel(REPEATING)
                NEXT.forEach(jobs::cancel)
                return
            }
            val period = maxOf(BatteryStore(context).minutes, 15) * MINUTE
            if (jobs.getPendingJob(REPEATING)?.intervalMillis != period) {
                jobs.schedule(
                    JobInfo.Builder(REPEATING, ComponentName(context, BatteryJob::class.java)).setPeriodic(period).build()
                )
            }
            chain(context)
        }

        /** @param after the job that is just ending, still known to Android as pending */
        private fun chain(context: Context, after: Int = 0) {
            val jobs = context.getSystemService(JobScheduler::class.java)
            val store = BatteryStore(context)
            if (store.live || store.minutes >= 15 || !BatteryWidget.exists(context)) {
                return NEXT.forEach(jobs::cancel)
            }
            val wait = store.minutes * MINUTE
            val free = NEXT.filter { it != after }
            if (free.any { jobs.getPendingJob(it)?.minLatencyMillis == wait }) return
            free.forEach(jobs::cancel)
            jobs.schedule(
                JobInfo.Builder(free.first(), ComponentName(context, BatteryJob::class.java))
                    .setMinimumLatency(wait).setOverrideDeadline(wait + MINUTE).build()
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
            // For the app's home screen and the service: whoever is waiting for the keyboard.
            BatteryLive.connected()
            BatteryService.sync(context)
            if (!BatteryWidget.exists(context)) return
            BatteryJob.schedule(context)
            // Once more when everything has settled, also for a half that comes later.
            BatteryJob.afterConnecting(context)
            if (BatteryStore(context).live || BatteryLive.held) return
            val pending = goAsync()
            FirstRead(context.applicationContext) { pending.finish() }.start(device.address)
        }
    }
}
