package app.skysend.keeprunning

import android.annotation.SuppressLint
import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

private const val CHANNEL = "transfers"
private const val RUNNING_ID = 1
private const val DONE_ID = 2
private const val ACTION_STOP = "app.skysend.keeprunning.STOP"

/** As long as the system lets a service of this kind run. */
private const val WAKE_MS = 6 * 60 * 60 * 1000L

/**
 * Does nothing itself. While it runs, the system leaves the process of the app alone, and with it
 * the transfer. Everything here happens on the main thread.
 */
class TransferService : Service() {
  private var wakeLock: PowerManager.WakeLock? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      onEnd?.invoke(true)
      finish()
      return START_NOT_STICKY
    }
    instance = this
    // Owed to the system after every start, also when the transfer is over by now.
    val type =
      if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC else 0
    ServiceCompat.startForeground(this, RUNNING_ID, runningNotification(this), type)
    if (texts == null) finish() else stayAwake()
    return START_NOT_STICKY
  }

  /** From Android 15 on the system allows six hours a day, and then ends the app unless this does. */
  override fun onTimeout(startId: Int, fgsType: Int) {
    onEnd?.invoke(false)
    finish()
  }

  override fun onDestroy() {
    wakeLock?.takeIf { it.isHeld }?.release()
    if (instance === this) instance = null
    super.onDestroy()
  }

  private fun finish() {
    texts = null
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  /** Without it the processor sleeps soon after the screen is off, and the transfer with it. */
  private fun stayAwake() {
    if (wakeLock?.isHeld == true) return
    val power = getSystemService(Context.POWER_SERVICE) as PowerManager
    wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "skysend:transfer").apply {
      setReferenceCounted(false)
      acquire(WAKE_MS)
    }
  }

  companion object {
    /** Set while a transfer runs. */
    private var texts: KeepRunningTexts? = null
    private var text = ""
    private var percent = 0

    // Cleared in onDestroy.
    @SuppressLint("StaticFieldLeak")
    private var instance: TransferService? = null

    /** True when the person pressed stop in the notification. */
    var onEnd: ((byPerson: Boolean) -> Unit)? = null

    fun start(context: Context, next: KeepRunningTexts) {
      texts = next
      text = next.text
      percent = 0
      val manager = notifications(context)
      manager.createNotificationChannel(
        NotificationChannelCompat.Builder(CHANNEL, NotificationManagerCompat.IMPORTANCE_LOW)
          .setName(next.channel)
          .build()
      )
      manager.cancel(DONE_ID)
      ContextCompat.startForegroundService(context, Intent(context, TransferService::class.java))
    }

    // Without the permission the system drops the notification, which is fine.
    @SuppressLint("MissingPermission")
    fun update(part: Double, nextText: String) {
      if (texts == null) return
      percent = (part * 100).toInt().coerceIn(0, 100)
      text = nextText
      instance?.let { notifications(it).notify(RUNNING_ID, runningNotification(it)) }
    }

    /** `result` stays behind as a notification of its own. */
    @SuppressLint("MissingPermission")
    fun stop(context: Context, result: String?) {
      if (texts == null) return
      texts = null
      // Without an instance the start is still on its way, and ends itself.
      instance?.finish()
      if (result == null) return
      notifications(context).notify(
        DONE_ID,
        NotificationCompat.Builder(context, CHANNEL)
          .setSmallIcon(android.R.drawable.stat_sys_download_done)
          .setContentTitle(result)
          .setContentIntent(openApp(context))
          .setAutoCancel(true)
          .build()
      )
    }

    private fun notifications(context: Context) = NotificationManagerCompat.from(context)

    private fun openApp(context: Context): PendingIntent? =
      context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
        PendingIntent.getActivity(context, 0, it, PendingIntent.FLAG_IMMUTABLE)
      }

    private fun runningNotification(context: Context): Notification {
      val stop = PendingIntent.getService(
        context,
        0,
        Intent(context, TransferService::class.java).setAction(ACTION_STOP),
        PendingIntent.FLAG_IMMUTABLE
      )
      return NotificationCompat.Builder(context, CHANNEL)
        .setSmallIcon(android.R.drawable.stat_sys_upload)
        .setContentTitle(texts?.title)
        .setContentText(text)
        .setProgress(100, percent, percent == 0)
        .setContentIntent(openApp(context))
        .addAction(0, texts?.stop, stop)
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setSilent(true)
        // Otherwise the system holds it back for ten seconds.
        .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
        .build()
    }
  }
}
