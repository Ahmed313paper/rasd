package app.mirva.rasid

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import java.util.concurrent.ConcurrentHashMap

/**
 * Foreground download service (foregroundServiceType="dataSync") with PARTIAL_WAKE_LOCK,
 * live notification progress, and notification actions (Pause / Resume / Cancel).
 *
 * Wiring notes for Antigravity (youtubedl-android):
 * - Pass `--continue` and keep `.part` files for real Pause/Resume.
 * - For Editor-Safe MP4 toggle, add FFmpeg/yt-dlp format flags enforcing H.264 + AAC:
 *     -f "bestvideo[vcodec^=avc1]+bestaudio[acodec^=mp4a]/best[ext=mp4]" --merge-output-format mp4
 * - Guard muxing phase: set `muxingIds.add(id)` before FFmpeg merges A+V so Pause actions
 *   are ignored/disabled while muxing (Cancel remains allowed).
 * - Run LyricsProcessor.writeSidecarLrc() + buildFfmpegLyricsMetadataArgs() for MADA Dual-Write.
 */
class RasidDownloadService : Service() {

    private var wakeLock: PowerManager.WakeLock? = null
    private val activeIds = ConcurrentHashMap.newKeySet<String>()
    private val muxingIds = ConcurrentHashMap.newKeySet<String>()

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()

        val pm = getSystemService(POWER_SERVICE) as PowerManager
        wakeLock = pm.newWakeLock(
            PowerManager.PARTIAL_WAKE_LOCK,
            "RASID::DownloadWakeLock"
        ).apply { setReferenceCounted(false) }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START -> {
                acquireWakeLock()
                startForegroundCompat(buildNotification("RASID", "Starting download…", 0, canPause = true))
                // TODO(Antigravity): Launch coroutine invoking YoutubeDL.getInstance().execute(...)
                // with --continue, cookie file if configured, and LyricsProcessor Dual-Write.
            }

            ACTION_PAUSE -> {
                val id = intent.getStringExtra(EXTRA_ITEM_ID)
                // Strict muxing-state guard: never interrupt FFmpeg muxing with Pause
                if (id != null && !muxingIds.contains(id)) {
                    activeIds.remove(id)
                    // TODO(Antigravity): YoutubeDL.getInstance().destroyProcessById(id)
                }
            }

            ACTION_RESUME -> {
                val id = intent.getStringExtra(EXTRA_ITEM_ID)
                if (id != null) {
                    activeIds.add(id)
                    acquireWakeLock()
                    // TODO(Antigravity): Re-invoke YoutubeDL.getInstance().execute(...) with --continue
                }
            }

            ACTION_CANCEL -> {
                val id = intent.getStringExtra(EXTRA_ITEM_ID)
                if (id != null) {
                    activeIds.remove(id)
                    muxingIds.remove(id)
                    // TODO(Antigravity): destroyProcessById(id) and delete partial .part files
                }
                if (activeIds.isEmpty()) stopSelfSafely()
            }

            ACTION_UPDATE_ENGINE -> {
                startForegroundCompat(buildNotification("RASID", "Updating yt-dlp engine…", 0, canPause = false))
                // TODO(Antigravity): Invoke YoutubeDL.getInstance().updateYoutubeDL(applicationContext)
                stopSelfSafely()
            }
        }
        return START_NOT_STICKY
    }

    private fun buildNotification(
        title: String,
        content: String,
        progress: Int,
        canPause: Boolean
    ): Notification {
        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle(title)
            .setContentText(content)
            .setOnlyAlertOnce(true)
            .setOngoing(true)
            .setProgress(100, progress.coerceIn(0, 100), progress <= 0)

        if (canPause) {
            val pausePi = PendingIntent.getService(
                this, 101,
                Intent(this, RasidDownloadService::class.java).apply { action = ACTION_PAUSE },
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
            builder.addAction(0, "Pause", pausePi)
        }

        val cancelPi = PendingIntent.getService(
            this, 102,
            Intent(this, RasidDownloadService::class.java).apply { action = ACTION_CANCEL },
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        builder.addAction(0, "Cancel", cancelPi)

        return builder.build()
    }

    private fun startForegroundCompat(notification: Notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun acquireWakeLock() {
        wakeLock?.let { if (!it.isHeld) it.acquire(30 * 60 * 1000L) }
    }

    private fun stopSelfSafely() {
        wakeLock?.let { if (it.isHeld) it.release() }
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "RASID Downloads",
                NotificationManager.IMPORTANCE_LOW
            )
            val manager = getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(channel)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        wakeLock?.let { if (it.isHeld) it.release() }
        super.onDestroy()
    }

    companion object {
        const val CHANNEL_ID = "rasid_downloads_channel"
        const val NOTIFICATION_ID = 7001

        const val ACTION_START = "app.mirva.rasid.ACTION_START"
        const val ACTION_PAUSE = "app.mirva.rasid.ACTION_PAUSE"
        const val ACTION_RESUME = "app.mirva.rasid.ACTION_RESUME"
        const val ACTION_CANCEL = "app.mirva.rasid.ACTION_CANCEL"
        const val ACTION_UPDATE_ENGINE = "app.mirva.rasid.ACTION_UPDATE_ENGINE"

        const val EXTRA_REQUEST_JSON = "request_json"
        const val EXTRA_ITEM_ID = "item_id"
    }
}
