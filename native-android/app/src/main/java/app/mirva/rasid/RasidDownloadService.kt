package app.mirva.rasid

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.MediaScannerConnection
import android.os.Build
import android.os.Environment
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import com.getcapacitor.JSObject
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * Foreground download service (foregroundServiceType="dataSync"):
 * 1. Direct OkHttp streaming for Layer 1 URLs (Instagram embed, NewPipe progressive & adaptive)
 *    with Range resume, live speed/ETA progress, and local bundled FFmpeg muxing.
 * 2. Automatic fallback to yt-dlp (+ local cookies if saved) on 403/410/expiry or other platforms.
 */
class RasidDownloadService : Service() {

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var wakeLock: PowerManager.WakeLock? = null
    private val activeIds = ConcurrentHashMap.newKeySet<String>()
    private val muxingIds = ConcurrentHashMap.newKeySet<String>()
    private val savedRequests = ConcurrentHashMap<String, JSONObject>()
    private val activeHttpCalls = ConcurrentHashMap<String, Call>()

    private val okHttpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()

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
                startForegroundCompat(buildNotification("RASID", "Starting download…", 0, canPause = true))
                val rawJson = intent.getStringExtra(EXTRA_REQUEST_JSON)
                if (rawJson.isNullOrBlank()) {
                    stopSelfSafely()
                    return START_NOT_STICKY
                }
                val req = try {
                    JSONObject(rawJson)
                } catch (e: Exception) {
                    RasidEngine.recordError("ACTION_START.parse", e)
                    stopSelfSafely()
                    return START_NOT_STICKY
                }
                val id = req.optString("id").ifBlank { "dl_${System.currentTimeMillis()}" }
                savedRequests[id] = req
                launchDownloadJob(id, req)
            }

            ACTION_PAUSE -> {
                val id = intent.getStringExtra(EXTRA_ITEM_ID)
                if (id != null && !muxingIds.contains(id)) {
                    activeIds.remove(id)
                    activeHttpCalls.remove(id)?.cancel()
                    YoutubeDL.getInstance().destroyProcessById(id)
                    emitProgress(id, "paused", -1.0, 0L, 0L, 0L, 0L, null, null)
                }
            }

            ACTION_RESUME -> {
                startForegroundCompat(buildNotification("RASID", "Resuming download…", 0, canPause = true))
                val id = intent.getStringExtra(EXTRA_ITEM_ID)
                val req = if (id != null) savedRequests[id] else null
                if (id != null && req != null) {
                    launchDownloadJob(id, req)
                } else if (id != null) {
                    emitProgress(id, "failed", 0.0, 0L, 0L, 0L, 0L, "Cannot resume: download metadata expired", null)
                }
            }

            ACTION_CANCEL -> {
                val id = intent.getStringExtra(EXTRA_ITEM_ID)
                if (id != null) {
                    activeIds.remove(id)
                    muxingIds.remove(id)
                    savedRequests.remove(id)
                    activeHttpCalls.remove(id)?.cancel()
                    YoutubeDL.getInstance().destroyProcessById(id)
                }
                if (activeIds.isEmpty()) stopSelfSafely()
            }

            ACTION_UPDATE_ENGINE -> {
                startForegroundCompat(buildNotification("RASID", "Updating yt-dlp engine…", 0, canPause = false))
                serviceScope.launch {
                    try {
                        RasidEngine.ensureInitialized(applicationContext)
                        YoutubeDL.getInstance().updateYoutubeDL(applicationContext)
                        RasidEngine.refreshVersion(applicationContext)
                    } catch (e: Throwable) {
                        RasidEngine.recordError("ACTION_UPDATE_ENGINE", e)
                    } finally {
                        if (activeIds.isEmpty()) stopSelfSafely()
                    }
                }
            }
        }
        return START_NOT_STICKY
    }

    private fun launchDownloadJob(id: String, req: JSONObject) {
        activeIds.add(id)
        acquireWakeLock()

        val url = req.optString("url")
        val mode = req.optString("mode", "video")
        val formatId = req.optString("formatId", "")
        val directUrl = req.optString("directUrl", "")
        val audioUrl = req.optString("audioUrl", "")
        val extractor = req.optString("extractor", "ytdlp")
        val editorSafe = req.optBoolean("editorSafe", true)
        val playerClient = req.optString("playerClient", "")
        val requestedDir = req.optString("targetDirectory", "/storage/emulated/0/Download/RASID")
        val title = req.optString("title", "RASID Media").ifBlank { "RASID Media" }

        serviceScope.launch {
            var lastLine = ""
            try {
                val resolvedDir = resolveWritableDirectory(requestedDir)
                val safeBase = title.replace(Regex("""[\\/:*?"<>|]+"""), "_").trim().take(64).ifBlank { id }
                val platform = RasidEngine.detectPlatform(url)

                // Fast Path: Layer 1 direct OkHttp streaming (zero Python startup)
                if (directUrl.isNotBlank()) {
                    try {
                        val ext = if (mode == "audio") "m4a" else "mp4"
                        val finalFile = File(resolvedDir, "$safeBase.$ext")
                        if (audioUrl.isNotBlank() && mode != "audio") {
                            downloadAdaptiveAndMux(id, title, platform, directUrl, audioUrl, finalFile)
                        } else {
                            downloadDirectSingle(id, title, platform, directUrl, finalFile)
                        }
                        return@launch
                    } catch (directErr: Throwable) {
                        if (!activeIds.contains(id)) {
                            Log.i(RasidEngine.TAG, "[$id] Direct download stopped by user")
                            return@launch
                        }
                        Log.w(
                            RasidEngine.TAG,
                            "[$id] Direct OkHttp failed ($extractor): ${directErr.message} -> falling back to yt-dlp"
                        )
                    }
                }

                // Fallback / General Path: yt-dlp (+ local cookies if saved)
                if (!RasidEngine.ensureInitialized(applicationContext)) {
                    throw IllegalStateException(RasidEngine.ytDlpInitError ?: "YoutubeDL init failed")
                }

                val outputTemplate = File(resolvedDir, "$safeBase.%(ext)s").absolutePath
                val cookieFile = RasidEngine.findCookieFile(applicationContext, platform)

                val dlRequest = YoutubeDLRequest(url).apply {
                    addOption("--continue")
                    addOption("--no-playlist")
                    addOption("--newline")
                    addOption("--no-warnings")
                    addOption(
                        "--progress-template",
                        "download:RASID_PROG|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(progress._percent_str)s"
                    )
                    addOption("-o", outputTemplate)

                    if (playerClient.isNotBlank()) {
                        addOption("--extractor-args", "youtube:player_client=$playerClient")
                    } else if (RasidEngine.isYouTubeUrl(url)) {
                        addOption("--extractor-args", "youtube:player_client=android_vr,android,ios")
                    }
                    if (cookieFile != null) {
                        addOption("--cookies", cookieFile.absolutePath)
                    }

                    if (mode == "audio") {
                        addOption("-x")
                        addOption("--audio-format", "m4a")
                        if (formatId.isNotBlank() && !formatId.startsWith("ig_embed_")) addOption("-f", formatId)
                    } else {
                        if (formatId.isNotBlank() && !formatId.startsWith("ig_embed_")) {
                            addOption("-f", formatId)
                        } else if (editorSafe) {
                            addOption("-f", "bestvideo[vcodec^=avc1]+bestaudio[acodec^=mp4a]/best[ext=mp4]/bv*+ba/b")
                        }
                        addOption("--merge-output-format", "mp4")
                    }
                }

                Log.i(
                    RasidEngine.TAG,
                    "[$id] Starting yt-dlp (platform=$platform, client=${playerClient.ifBlank { "default" }}, cookies=${cookieFile != null})"
                )

                emitProgress(id, "downloading", 1.0, 0L, 0L, 0L, 0L, null, null)
                updateNotification(title, "Downloading… 1%", 1, canPause = true)

                var lastDownloadedBytes = 0L
                var lastTotalBytes = 0L
                var lastSpeedBps = 0L
                var lastEtaSec = 0L

                val response = YoutubeDL.getInstance().execute(dlRequest, id) { progress, etaInSeconds, line ->
                    val trimmed = line?.trim().orEmpty()
                    if (trimmed.isNotEmpty()) lastLine = trimmed

                    if (trimmed.startsWith("RASID_PROG|")) {
                        val parts = trimmed.split("|")
                        if (parts.size >= 7) {
                            val dlBytes = parts[1].toDoubleOrNull()?.toLong() ?: lastDownloadedBytes
                            val totBytes = parts[2].toDoubleOrNull()?.toLong()
                                ?: parts[3].toDoubleOrNull()?.toLong()
                                ?: lastTotalBytes
                            val spd = parts[4].toDoubleOrNull()?.toLong() ?: lastSpeedBps
                            val eta = parts[5].toDoubleOrNull()?.toLong() ?: etaInSeconds.coerceAtLeast(0L)
                            val pctStr = parts[6].replace("%", "").trim().toDoubleOrNull()
                            val pct = (pctStr ?: if (totBytes > 0L) (dlBytes * 100.0 / totBytes) else progress.toDouble())
                                .coerceIn(0.0, 99.0)

                            if (dlBytes > 0L) lastDownloadedBytes = dlBytes
                            if (totBytes > 0L) lastTotalBytes = totBytes
                            lastSpeedBps = spd.coerceAtLeast(0L)
                            lastEtaSec = eta.coerceAtLeast(0L)

                            updateNotification(title, "Downloading… ${pct.toInt()}%", pct.toInt(), canPause = true)
                            emitProgress(id, "downloading", pct, lastDownloadedBytes, lastTotalBytes, lastSpeedBps, lastEtaSec, null, null)
                        }
                        return@execute
                    }

                    val isMux = trimmed.contains("[Merger]", true) ||
                        trimmed.contains("[ExtractAudio]", true) ||
                        trimmed.contains("[Fixup", true)
                    if (isMux) {
                        muxingIds.add(id)
                        updateNotification(title, "Muxing with FFmpeg…", 99, canPause = false)
                        emitProgress(id, "muxing", 99.0, lastDownloadedBytes, lastTotalBytes, 0L, 0L, null, null)
                    } else if (progress >= 0f) {
                        val pct = progress.toDouble().coerceIn(0.0, 99.0)
                        updateNotification(title, "Downloading… ${pct.toInt()}%", pct.toInt(), canPause = true)
                        emitProgress(id, "downloading", pct, lastDownloadedBytes, lastTotalBytes, lastSpeedBps, etaInSeconds.coerceAtLeast(0L), null, null)
                    }
                }

                val finalFile = resolvedDir.listFiles()
                    ?.filter { it.isFile && it.name.startsWith(safeBase) && !it.name.endsWith(".part") }
                    ?.maxByOrNull { it.lastModified() }

                val finalPath = finalFile?.absolutePath ?: File(resolvedDir, "$safeBase.${if (mode == "audio") "m4a" else "mp4"}").absolutePath
                val finalBytes = finalFile?.length() ?: 0L

                if (finalFile != null) {
                    MediaScannerConnection.scanFile(applicationContext, arrayOf(finalFile.absolutePath), null, null)
                }

                Log.i(RasidEngine.TAG, "[$id] Completed via yt-dlp: $finalPath ($finalBytes bytes) rc=${response.exitCode}")
                emitProgress(id, "completed", 100.0, finalBytes, finalBytes, 0L, 0L, null, finalPath)
            } catch (e: Throwable) {
                if (!activeIds.contains(id)) {
                    Log.i(RasidEngine.TAG, "[$id] Stopped by user")
                } else {
                    val err = RasidEngine.recordError("download:$id", e, lastLine)
                    emitProgress(id, "failed", 0.0, 0L, 0L, 0L, 0L, err, null)
                }
            } finally {
                activeIds.remove(id)
                muxingIds.remove(id)
                activeHttpCalls.remove(id)
                if (activeIds.isEmpty()) stopSelfSafely()
            }
        }
    }

    private fun downloadDirectSingle(
        id: String,
        title: String,
        platform: String,
        streamUrl: String,
        finalFile: File
    ) {
        val partFile = File(finalFile.parentFile, "${finalFile.name}.part")
        streamUrlToFile(
            id = id,
            title = title,
            platform = platform,
            streamUrl = streamUrl,
            destPartFile = partFile,
            pctStart = 0.0,
            pctSpan = 99.0
        )
        if (!activeIds.contains(id)) return

        if (finalFile.exists()) finalFile.delete()
        if (!partFile.renameTo(finalFile)) {
            partFile.copyTo(finalFile, overwrite = true)
            partFile.delete()
        }
        val finalBytes = finalFile.length()
        MediaScannerConnection.scanFile(applicationContext, arrayOf(finalFile.absolutePath), null, null)
        Log.i(RasidEngine.TAG, "[$id] Direct single download completed: ${finalFile.absolutePath} ($finalBytes bytes)")
        emitProgress(id, "completed", 100.0, finalBytes, finalBytes, 0L, 0L, null, finalFile.absolutePath)
    }

    private fun downloadAdaptiveAndMux(
        id: String,
        title: String,
        platform: String,
        videoUrl: String,
        audioUrl: String,
        finalFile: File
    ) {
        val tmpDir = File(cacheDir, "rasid_mux").apply { mkdirs() }
        val videoTmp = File(tmpDir, "${id}_video.part")
        val audioTmp = File(tmpDir, "${id}_audio.part")

        try {
            streamUrlToFile(id, title, platform, videoUrl, videoTmp, pctStart = 0.0, pctSpan = 78.0)
            if (!activeIds.contains(id)) return

            streamUrlToFile(id, title, platform, audioUrl, audioTmp, pctStart = 78.0, pctSpan = 19.0)
            if (!activeIds.contains(id)) return

            // Mux locally using bundled youtubedl-android:ffmpeg binary
            muxingIds.add(id)
            updateNotification(title, "Muxing with FFmpeg…", 99, canPause = false)
            emitProgress(id, "muxing", 99.0, videoTmp.length() + audioTmp.length(), videoTmp.length() + audioTmp.length(), 0L, 0L, null, null)

            runBundledFfmpegMux(videoTmp, audioTmp, finalFile)

            val finalBytes = finalFile.length()
            MediaScannerConnection.scanFile(applicationContext, arrayOf(finalFile.absolutePath), null, null)
            Log.i(RasidEngine.TAG, "[$id] Adaptive download + FFmpeg mux completed: ${finalFile.absolutePath} ($finalBytes bytes)")
            emitProgress(id, "completed", 100.0, finalBytes, finalBytes, 0L, 0L, null, finalFile.absolutePath)
        } finally {
            if (videoTmp.exists()) videoTmp.delete()
            if (audioTmp.exists()) audioTmp.delete()
        }
    }

    private fun streamUrlToFile(
        id: String,
        title: String,
        platform: String,
        streamUrl: String,
        destPartFile: File,
        pctStart: Double,
        pctSpan: Double
    ) {
        val existingBytes = if (destPartFile.exists()) destPartFile.length() else 0L
        val reqBuilder = Request.Builder()
            .url(streamUrl)
            .header(
                "User-Agent",
                "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
            )
        if (platform == "instagram") {
            reqBuilder.header("Referer", "https://www.instagram.com/")
        }
        if (existingBytes > 0L) {
            reqBuilder.header("Range", "bytes=$existingBytes-")
        }

        val call = okHttpClient.newCall(reqBuilder.build())
        activeHttpCalls[id] = call

        call.execute().use { resp ->
            val code = resp.code
            if (code == 416 && existingBytes > 0L) {
                return
            }
            if (code !in 200..299) {
                throw IllegalStateException("HTTP $code on direct stream")
            }

            val append = code == 206 && existingBytes > 0L
            val contentLen = resp.body?.contentLength() ?: -1L
            val totalBytes = if (contentLen > 0L) {
                if (append) existingBytes + contentLen else contentLen
            } else {
                0L
            }

            var downloaded = if (append) existingBytes else 0L
            val startMs = System.currentTimeMillis()
            var lastEmitMs = 0L

            val input = resp.body?.byteStream() ?: throw IllegalStateException("Empty HTTP stream body")
            FileOutputStream(destPartFile, append).use { output ->
                val buf = ByteArray(32 * 1024)
                while (activeIds.contains(id)) {
                    val read = input.read(buf)
                    if (read == -1) break
                    output.write(buf, 0, read)
                    downloaded += read

                    val now = System.currentTimeMillis()
                    if (now - lastEmitMs >= 280L) {
                        lastEmitMs = now
                        val elapsedSec = ((now - startMs) / 1000.0).coerceAtLeast(0.1)
                        val sessionBytes = (downloaded - (if (append) existingBytes else 0L)).coerceAtLeast(0L)
                        val speed = (sessionBytes / elapsedSec).toLong()
                        val frac = if (totalBytes > 0L) (downloaded.toDouble() / totalBytes).coerceIn(0.0, 1.0) else 0.5
                        val pct = (pctStart + frac * pctSpan).coerceIn(0.0, 99.0)
                        val eta = if (totalBytes > downloaded && speed > 0L) (totalBytes - downloaded) / speed else 0L
                        updateNotification(title, "Downloading… ${pct.toInt()}%", pct.toInt(), canPause = true)
                        emitProgress(id, "downloading", pct, downloaded, totalBytes, speed, eta, null, null)
                    }
                }
            }
        }
    }

    /**
     * Runs the FFmpeg binary unpacked by com.yausername.ffmpeg.FFmpeg.getInstance().init(context)
     * inside noBackupFilesDir/youtubedl-android/packages/ffmpeg/usr/bin/ffmpeg with proper LD_LIBRARY_PATH.
     */
    private fun runBundledFfmpegMux(videoFile: File, audioFile: File, outputFile: File) {
        RasidEngine.ensureInitialized(applicationContext)
        val pkgDir = File(noBackupFilesDir, "youtubedl-android/packages/ffmpeg")
        val ffmpegBin = File(pkgDir, "usr/bin/ffmpeg").takeIf { it.exists() }
            ?: File(filesDir, "youtubedl-android/packages/ffmpeg/usr/bin/ffmpeg").takeIf { it.exists() }
            ?: throw IllegalStateException("Bundled ffmpeg binary not found after FFmpeg.init()")

        val libDir = File(ffmpegBin.parentFile?.parentFile, "lib")
        val ldPath = listOfNotNull(
            libDir.takeIf { it.exists() }?.absolutePath,
            applicationInfo.nativeLibraryDir
        ).joinToString(":")

        val pb = ProcessBuilder(
            ffmpegBin.absolutePath,
            "-y",
            "-i", videoFile.absolutePath,
            "-i", audioFile.absolutePath,
            "-c", "copy",
            "-movflags", "+faststart",
            outputFile.absolutePath
        ).redirectErrorStream(true)

        pb.environment()["LD_LIBRARY_PATH"] = ldPath
        val proc = pb.start()
        val logOut = proc.inputStream.bufferedReader().use { it.readText() }
        val exitCode = proc.waitFor()
        if (exitCode != 0 || !outputFile.exists() || outputFile.length() == 0L) {
            val tail = logOut.lines().lastOrNull { it.isNotBlank() } ?: "exitCode=$exitCode"
            throw IllegalStateException("FFmpeg mux failed (rc=$exitCode): $tail")
        }
    }

    private fun resolveWritableDirectory(requestedPath: String): File {
        val candidates = listOfNotNull(
            File(requestedPath),
            File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "RASID"),
            getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)?.let { File(it, "RASID") },
            File(filesDir, "RASID")
        )

        var lastErr: Throwable? = null
        for (dir in candidates) {
            try {
                if (!dir.exists()) dir.mkdirs()
                val probe = File(dir, ".rasid_write_probe")
                probe.writeText("ok")
                probe.delete()
                return dir
            } catch (e: Throwable) {
                lastErr = e
                Log.w(RasidEngine.TAG, "Directory not writable (${dir.absolutePath}): ${e.message}")
            }
        }
        throw IllegalStateException("No writable download directory (last error: ${lastErr?.message})")
    }

    private fun emitProgress(
        id: String,
        status: String,
        progress: Double,
        downloadedBytes: Long,
        totalBytes: Long,
        speedBps: Long,
        etaSec: Long,
        errorMessage: String?,
        filePath: String?
    ) {
        val payload = JSObject().apply {
            put("id", id)
            put("status", status)
            if (progress >= 0.0) put("progress", progress)
            put("downloadedBytes", downloadedBytes)
            put("totalBytes", totalBytes)
            put("speedBps", speedBps)
            put("etaSec", etaSec)
            if (status == "completed") {
                val now = System.currentTimeMillis()
                put("completedAt", now)
                put("justCompletedAt", now)
            }
            if (!errorMessage.isNullOrBlank()) put("errorMessage", errorMessage)
            if (!filePath.isNullOrBlank()) put("filePath", filePath)
        }
        RasidDownloadStore.updateProgress(
            applicationContext,
            id,
            status,
            progress,
            downloadedBytes,
            totalBytes,
            speedBps,
            etaSec,
            errorMessage,
            filePath
        )
        RasidEngine.activePlugin?.emitThrottledProgress(payload)
    }

    private fun updateNotification(title: String, content: String, progress: Int, canPause: Boolean) {
        val manager = getSystemService(NotificationManager::class.java)
        manager?.notify(NOTIFICATION_ID, buildNotification(title, content, progress, canPause))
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
        serviceScope.cancel()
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
