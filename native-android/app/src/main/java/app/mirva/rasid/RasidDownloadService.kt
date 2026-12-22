package app.mirva.rasid

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMuxer
import android.media.MediaScannerConnection
import android.os.Build
import android.os.Environment
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.getcapacitor.JSObject
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.cancel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import okhttp3.Call
import okhttp3.ConnectionPool
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * Foreground download service (foregroundServiceType="dataSync"):
 * 1. High-speed parallel HTTP Range chunked streaming (4 workers, 2 MB chunks, 128 KB buffer)
 *    with non-blocking progress/notification ticker, Pause/Resume chunk persistence, and local FFmpeg muxing.
 * 2. Automatic fallback to single-stream OkHttp or yt-dlp (+ local cookies if saved).
 * 3. Android 12/13+ compliant immediate foreground notifications with per-task IDs,
 *    thumbnail large icons, speed/ETA telemetry, and working Pause/Resume/Cancel actions.
 */
class RasidDownloadService : Service() {

    private class MuxException(message: String) : Exception(message)

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val concurrencyGate = Semaphore(MAX_CONCURRENT_DOWNLOADS)
    private var wakeLock: PowerManager.WakeLock? = null

    private val activeIds = ConcurrentHashMap.newKeySet<String>()
    private val muxingIds = ConcurrentHashMap.newKeySet<String>()
    private val savedRequests = ConcurrentHashMap<String, JSONObject>()
    private val activeHttpCalls = ConcurrentHashMap<String, CopyOnWriteArrayList<Call>>()
    private val activeMuxProcesses = ConcurrentHashMap<String, Process>()
    private val taskThumbnails = ConcurrentHashMap<String, Bitmap>()
    private val taskThumbDataUris = ConcurrentHashMap<String, String>()
    private val lastNotifMs = ConcurrentHashMap<String, Long>()
    private val lastEmitMs = ConcurrentHashMap<String, Long>()

    @Volatile
    private var foregroundNotifId: Int = 0

    private val okHttpClient: OkHttpClient = OkHttpClient.Builder()
        .connectionPool(ConnectionPool(16, 5, TimeUnit.MINUTES))
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .followRedirects(true)
        .retryOnConnectionFailure(true)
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
                val rawJson = intent.getStringExtra(EXTRA_REQUEST_JSON)
                if (rawJson.isNullOrBlank()) {
                    startForegroundCompat(
                        NOTIFICATION_ID,
                        buildProgressNotification(
                            id = "init",
                            title = "راصد",
                            content = "جارٍ تجهيز التحميل…",
                            progress = 0,
                            isPaused = false,
                            canPause = false
                        )
                    )
                    stopSelfSafely()
                    return START_NOT_STICKY
                }
                val req = try {
                    JSONObject(rawJson)
                } catch (e: Exception) {
                    RasidEngine.recordError("ACTION_START.parse", e)
                    startForegroundCompat(
                        NOTIFICATION_ID,
                        buildProgressNotification("init", "راصد", "خطأ في بدء التحميل", 0, false, false)
                    )
                    stopSelfSafely()
                    return START_NOT_STICKY
                }
                val id = req.optString("id").ifBlank { "dl_${System.currentTimeMillis()}" }
                val title = req.optString("title", "راصد").ifBlank { "راصد" }
                val notifId = taskNotificationId(id)
                startForegroundCompat(
                    notifId,
                    buildProgressNotification(
                        id = id,
                        title = title,
                        content = "جارٍ بدء التحميل…",
                        progress = 0,
                        isPaused = false,
                        canPause = true
                    )
                )
                savedRequests[id] = req
                launchDownloadJob(id, req)
            }

            ACTION_PAUSE -> {
                val id = intent.getStringExtra(EXTRA_ITEM_ID)
                if (id != null && !muxingIds.contains(id)) {
                    activeIds.remove(id)
                    cancelHttpCalls(id)
                    YoutubeDL.getInstance().destroyProcessById(id)
                    val title = savedRequests[id]?.optString("title", "راصد").orEmpty().ifBlank { "راصد" }
                    postTaskNotification(
                        id = id,
                        notification = buildProgressNotification(
                            id = id,
                            title = title,
                            content = "متوقف مؤقتاً",
                            progress = -1,
                            isPaused = true,
                            canPause = true
                        ),
                        force = true
                    )
                    emitProgressAsync(id, "paused", -1.0, 0L, 0L, 0L, 0L, null, null)
                }
            }

            ACTION_RESUME -> {
                val id = intent.getStringExtra(EXTRA_ITEM_ID)
                val req = if (id != null) savedRequests[id] else null
                if (id != null && req != null) {
                    val title = req.optString("title", "راصد").ifBlank { "راصد" }
                    startForegroundCompat(
                        taskNotificationId(id),
                        buildProgressNotification(
                            id = id,
                            title = title,
                            content = "جارٍ الاستئناف…",
                            progress = 0,
                            isPaused = false,
                            canPause = true
                        )
                    )
                    launchDownloadJob(id, req)
                } else if (id != null) {
                    startForegroundCompat(
                        NOTIFICATION_ID,
                        buildProgressNotification(id, "راصد", "تعذّر الاستئناف", 0, false, false)
                    )
                    emitProgressAsync(id, "failed", 0.0, 0L, 0L, 0L, 0L, "Cannot resume: download metadata expired", null)
                    if (activeIds.isEmpty()) stopSelfSafely()
                }
            }

            ACTION_CANCEL -> {
                val id = intent.getStringExtra(EXTRA_ITEM_ID)
                if (id != null) {
                    activeIds.remove(id)
                    muxingIds.remove(id)
                    savedRequests.remove(id)
                    cancelHttpCalls(id)
                    activeMuxProcesses.remove(id)?.let { proc ->
                        try {
                            proc.destroyForcibly()
                        } catch (_: Throwable) {
                        }
                    }
                    YoutubeDL.getInstance().destroyProcessById(id)
                    cleanupChunkDir(id)
                    cleanupMuxDir(id)
                    cancelNotification(taskNotificationId(id))
                    RasidDownloadStore.removeByIds(applicationContext, setOf(id))
                }
                if (activeIds.isEmpty()) stopSelfSafely()
            }

            ACTION_UPDATE_ENGINE -> {
                startForegroundCompat(
                    NOTIFICATION_ID,
                    buildProgressNotification("engine", "راصد", "جارٍ تحديث محرّك yt-dlp…", 0, false, false)
                )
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
        val videoId = req.optString("videoId", "")
        val mode = req.optString("mode", "video")
        val formatId = req.optString("formatId", "")
        val directUrl = req.optString("directUrl", "")
        val audioUrl = req.optString("audioUrl", "")
        val extractor = req.optString("extractor", "ytdlp")
        val editorSafe = req.optBoolean("editorSafe", true)
        val playerClient = req.optString("playerClient", "")
        val requestedDir = req.optString("targetDirectory", "/storage/emulated/0/Download/RASID")
        val title = req.optString("title", "RASID Media").ifBlank { "RASID Media" }
        val thumbnailUrl = req.optString("thumbnailUrl", "")
        val platform = RasidEngine.detectPlatform(url)

        // Cache thumbnail asynchronously in parallel so notification large icon & React card get real artwork
        serviceScope.launch {
            val cachedFile = RasidThumbnailCache.ensureCached(
                context = applicationContext,
                taskId = id,
                thumbnailUrl = thumbnailUrl,
                videoId = videoId,
                sourceUrl = url,
                platform = platform
            )
            if (cachedFile != null) {
                RasidThumbnailCache.loadBitmap(applicationContext, id)?.let { bmp ->
                    taskThumbnails[id] = bmp
                }
                RasidThumbnailCache.toDataUri(applicationContext, id)?.let { dataUri ->
                    taskThumbDataUris[id] = dataUri
                    RasidDownloadStore.updateThumbnail(applicationContext, id, dataUri)
                }
            }
        }

        serviceScope.launch {
            var lastLine = ""
            var layer1Error: String? = null
            try {
                concurrencyGate.withPermit {
                    if (!activeIds.contains(id)) return@withPermit

                    val resolvedDir = resolveWritableDirectory(requestedDir)
                    val safeBase = title.replace(Regex("""[\\/:*?"<>|]+"""), "_").trim().take(64).ifBlank { id }

                    // Fast Path: Layer 1 direct OkHttp streaming (parallel Range chunks + fresh-URL retry + native mux)
                    if (directUrl.isNotBlank()) {
                        val ext = if (mode == "audio") "m4a" else "mp4"
                        val finalFile = File(resolvedDir, "$safeBase.$ext")
                        var curVideoUrl = directUrl
                        var curAudioUrl = audioUrl

                        for (attempt in 1..2) {
                            try {
                                if (curAudioUrl.isNotBlank() && mode != "audio") {
                                    downloadAdaptiveAndMux(id, title, platform, extractor, curVideoUrl, curAudioUrl, finalFile)
                                } else {
                                    downloadDirectSingle(id, title, platform, extractor, curVideoUrl, finalFile)
                                }
                                return@withPermit
                            } catch (muxErr: MuxException) {
                                // NEVER fall back to yt-dlp when video + audio are already downloaded!
                                throw muxErr
                            } catch (directErr: Throwable) {
                                if (!activeIds.contains(id)) {
                                    Log.i(RasidEngine.TAG, "[$id] Direct download stopped by user")
                                    return@withPermit
                                }
                                val msg = directErr.message ?: directErr.javaClass.simpleName
                                if (attempt == 1) {
                                    Log.w(RasidEngine.TAG, "[$id] Layer 1 attempt 1 failed ($msg) -> refreshing Layer 1 URLs before fallback")
                                    val refreshed = refreshLayer1Urls(url, platform, mode, formatId)
                                    if (refreshed != null && refreshed.first.isNotBlank()) {
                                        curVideoUrl = refreshed.first
                                        curAudioUrl = refreshed.second.orEmpty()
                                        continue
                                    }
                                }
                                layer1Error = "[L1] $msg"
                                Log.w(
                                    RasidEngine.TAG,
                                    "[$id] Layer 1 failed ($extractor): $msg -> falling back to Layer 2 yt-dlp"
                                )
                                break
                            }
                        }
                    }

                    // Fallback / General Path: yt-dlp (+ local cookies if saved)
                    if (!RasidEngine.ensureInitialized(applicationContext)) {
                        throw IllegalStateException(RasidEngine.ytDlpInitError ?: "YoutubeDL init failed")
                    }

                    val outputTemplate = File(resolvedDir, "$safeBase.%(ext)s").absolutePath
                    val cookieFile = RasidEngine.findCookieFile(applicationContext, platform)

                    val normalizedUrl = if (RasidEngine.isYouTubeUrl(url)) {
                        YouTubeDirectExtractor.normalizeWatchUrl(url)
                    } else {
                        url
                    }
                    val dlRequest = YoutubeDLRequest(normalizedUrl).apply {
                        addOption("--continue")
                        addOption("--no-playlist")
                        addOption("--newline")
                        addOption("--no-warnings")
                        addOption("--concurrent-fragments", "4")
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

                    emitProgressAsync(id, "downloading", 1.0, 0L, 0L, 0L, 0L, null, null)
                    postTaskNotification(
                        id,
                        buildProgressNotification(id, title, "1% · جارٍ التحميل…", 1, false, true),
                        force = true
                    )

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

                                postTaskNotification(
                                    id,
                                    buildProgressNotification(
                                        id,
                                        title,
                                        formatNotifTelemetry(pct.toInt(), lastSpeedBps, lastEtaSec),
                                        pct.toInt(),
                                        false,
                                        true
                                    )
                                )
                                emitProgressThrottled(id, "downloading", pct, lastDownloadedBytes, lastTotalBytes, lastSpeedBps, lastEtaSec)
                            }
                            return@execute
                        }

                        val isMux = trimmed.contains("[Merger]", true) ||
                            trimmed.contains("[ExtractAudio]", true) ||
                            trimmed.contains("[Fixup", true)
                        if (isMux) {
                            muxingIds.add(id)
                            postTaskNotification(
                                id,
                                buildProgressNotification(id, title, "جارٍ الدمج بـ FFmpeg…", 99, false, false),
                                force = true
                            )
                            emitProgressAsync(id, "muxing", 99.0, lastDownloadedBytes, lastTotalBytes, 0L, 0L, null, null)
                        } else if (progress >= 0f) {
                            val pct = progress.toDouble().coerceIn(0.0, 99.0)
                            postTaskNotification(
                                id,
                                buildProgressNotification(
                                    id,
                                    title,
                                    formatNotifTelemetry(pct.toInt(), lastSpeedBps, etaInSeconds.coerceAtLeast(0L)),
                                    pct.toInt(),
                                    false,
                                    true
                                )
                            )
                            emitProgressThrottled(id, "downloading", pct, lastDownloadedBytes, lastTotalBytes, lastSpeedBps, etaInSeconds.coerceAtLeast(0L))
                        }
                    }

                    val finalFile = resolvedDir.listFiles()
                        ?.filter { it.isFile && it.name.startsWith(safeBase) && !it.name.endsWith(".part") }
                        ?.maxByOrNull { it.lastModified() }

                    val finalPath = finalFile?.absolutePath ?: File(resolvedDir, "$safeBase.${if (mode == "audio") "m4a" else "mp4"}").absolutePath
                    val finalBytes = finalFile?.length() ?: 0L

                    if (finalFile != null) {
                        scanAndNotifyMediaAdded(finalFile, title)
                    }

                    Log.i(RasidEngine.TAG, "[$id] Completed via yt-dlp: $finalPath ($finalBytes bytes) rc=${response.exitCode}")
                    postTerminalNotification(id, title, completed = true, detail = "اكتمل التحميل · ${formatNotifSize(finalBytes)}")
                    emitProgressAsync(id, "completed", 100.0, finalBytes, finalBytes, 0L, 0L, null, finalPath)
                }
            } catch (e: Throwable) {
                if (!activeIds.contains(id)) {
                    Log.i(RasidEngine.TAG, "[$id] Stopped by user")
                } else {
                    val finalErr = if (e is MuxException) {
                        val m = e.message ?: "[MUX] Muxing failed"
                        RasidEngine.recordError("mux:$id", e)
                        m
                    } else {
                        val l2Err = RasidEngine.recordError("download:$id", e, lastLine)
                        if (!layer1Error.isNullOrBlank()) "$layer1Error | [L2] $l2Err" else l2Err
                    }
                    postTerminalNotification(id, title, completed = false, detail = "تعذّر التحميل")
                    // Use progress = -1.0 so UI keeps real last progress instead of emptying bar to 0%
                    emitProgressAsync(id, "failed", -1.0, 0L, 0L, 0L, 0L, finalErr, null)
                }
            } finally {
                activeIds.remove(id)
                muxingIds.remove(id)
                activeHttpCalls.remove(id)
                lastNotifMs.remove(id)
                lastEmitMs.remove(id)
                if (activeIds.isEmpty()) stopSelfSafely()
            }
        }
    }

    private fun refreshLayer1Urls(
        cleanUrl: String,
        platform: String,
        mode: String,
        formatId: String
    ): Pair<String, String?>? {
        return try {
            val fresh = when {
                platform == "instagram" -> InstagramEmbedExtractor.tryExtract(cleanUrl, cleanUrl)
                RasidEngine.isYouTubeUrl(cleanUrl) -> YouTubeDirectExtractor.tryExtract(cleanUrl, cleanUrl)
                else -> null
            } ?: return null

            val chosen = fresh.formats.find { it.id == formatId }
                ?: if (mode == "audio") {
                    fresh.formats.find { it.kind == "audio" && !it.directUrl.isNullOrBlank() }
                } else {
                    fresh.formats.find { it.kind == "video" && !it.directUrl.isNullOrBlank() }
                }
                ?: fresh.formats.firstOrNull { !it.directUrl.isNullOrBlank() }
                ?: return null

            val vUrl = chosen.directUrl ?: return null
            Pair(vUrl, chosen.audioUrl)
        } catch (e: Throwable) {
            Log.w(RasidEngine.TAG, "refreshLayer1Urls failed: ${e.message}")
            null
        }
    }

    private suspend fun downloadDirectSingle(
        id: String,
        title: String,
        platform: String,
        extractor: String,
        streamUrl: String,
        finalFile: File
    ) {
        val partFile = File(finalFile.parentFile, "${finalFile.name}.part")
        downloadStreamOptimized(
            id = id,
            streamTag = "single",
            title = title,
            platform = platform,
            extractor = extractor,
            streamUrl = streamUrl,
            destPartFile = partFile,
            overallOffsetBytes = 0L,
            overallTotalBytes = 0L,
            knownStreamTotal = -1L
        )
        if (!activeIds.contains(id)) return

        if (finalFile.exists()) finalFile.delete()
        if (!partFile.renameTo(finalFile)) {
            partFile.copyTo(finalFile, overwrite = true)
            partFile.delete()
        }
        val finalBytes = finalFile.length()
        scanAndNotifyMediaAdded(finalFile, title)
        Log.i(RasidEngine.TAG, "[$id] Direct single download completed: ${finalFile.absolutePath} ($finalBytes bytes)")
        postTerminalNotification(id, title, completed = true, detail = "اكتمل التحميل · ${formatNotifSize(finalBytes)}")
        emitProgressAsync(id, "completed", 100.0, finalBytes, finalBytes, 0L, 0L, null, finalFile.absolutePath)
    }

    private suspend fun downloadAdaptiveAndMux(
        id: String,
        title: String,
        platform: String,
        extractor: String,
        videoUrl: String,
        audioUrl: String,
        finalFile: File
    ) {
        val tmpDir = File(cacheDir, "rasid_mux").apply { mkdirs() }
        val videoTmp = File(tmpDir, "${id}_video.part")
        val audioTmp = File(tmpDir, "${id}_audio.part")

        try {
            // Probe both stream totals upfront so downloaded / total / % are 100% consistent
            val probedVideo = probeStreamTotalBytes(id, platform, videoUrl)
            val probedAudio = probeStreamTotalBytes(id, platform, audioUrl)
            val combinedTotal = if (probedVideo > 0L && probedAudio > 0L) probedVideo + probedAudio else 0L

            // Resume-aware: if videoTmp already matches probedVideo from an earlier attempt, skip re-downloading it
            if (!(probedVideo > 0L && videoTmp.exists() && videoTmp.length() == probedVideo)) {
                downloadStreamOptimized(
                    id = id,
                    streamTag = "video",
                    title = title,
                    platform = platform,
                    extractor = extractor,
                    streamUrl = videoUrl,
                    destPartFile = videoTmp,
                    overallOffsetBytes = 0L,
                    overallTotalBytes = combinedTotal,
                    knownStreamTotal = probedVideo
                )
                if (!activeIds.contains(id)) return
            }

            val videoDoneBytes = videoTmp.length()
            val effectiveCombined = if (combinedTotal > 0L) {
                combinedTotal
            } else if (probedAudio > 0L) {
                videoDoneBytes + probedAudio
            } else {
                0L
            }

            if (!(probedAudio > 0L && audioTmp.exists() && audioTmp.length() == probedAudio)) {
                downloadStreamOptimized(
                    id = id,
                    streamTag = "audio",
                    title = title,
                    platform = platform,
                    extractor = extractor,
                    streamUrl = audioUrl,
                    destPartFile = audioTmp,
                    overallOffsetBytes = videoDoneBytes,
                    overallTotalBytes = effectiveCombined,
                    knownStreamTotal = probedAudio
                )
                if (!activeIds.contains(id)) return
            }

            muxingIds.add(id)
            postTaskNotification(
                id,
                buildProgressNotification(id, title, "جارٍ الدمج… 99%", 99, false, false),
                force = true
            )
            val totalMuxBytes = videoTmp.length() + audioTmp.length()
            emitProgressAsync(id, "muxing", 99.0, totalMuxBytes, totalMuxBytes, 0L, 0L, null, null)

            muxVideoAndAudio(id, videoTmp, audioTmp, finalFile)
            if (!activeIds.contains(id)) return

            val finalBytes = finalFile.length()
            scanAndNotifyMediaAdded(finalFile, title)
            Log.i(RasidEngine.TAG, "[$id] Adaptive download + mux completed: ${finalFile.absolutePath} ($finalBytes bytes)")
            postTerminalNotification(id, title, completed = true, detail = "اكتمل التحميل · ${formatNotifSize(finalBytes)}")
            emitProgressAsync(id, "completed", 100.0, finalBytes, finalBytes, 0L, 0L, null, finalFile.absolutePath)

            // Clean up temp files only after successful mux
            if (videoTmp.exists()) videoTmp.delete()
            if (audioTmp.exists()) audioTmp.delete()
        } catch (e: MuxException) {
            if (videoTmp.exists()) videoTmp.delete()
            if (audioTmp.exists()) audioTmp.delete()
            throw e
        }
    }

    private fun isYouTubeCdnUrl(url: String): Boolean {
        val lower = url.lowercase()
        return lower.contains("googlevideo.com/")
    }

    private fun appendYouTubeRangeParam(url: String, start: Long, end: Long): String {
        val stripped = url.replace(Regex("([?&])range=[^&]*&?"), "$1").trimEnd('&', '?')
        val sep = if (stripped.contains("?")) "&" else "?"
        return "$stripped${sep}range=$start-$end"
    }

    private fun extractYouTubeClen(url: String): Long {
        val m = Regex("[?&]clen=(\\d+)").find(url) ?: return -1L
        return m.groupValues[1].toLongOrNull() ?: -1L
    }

    /**
     * Probes total length & uses 4 parallel 2 MB Range workers when totalBytes > 1 MB:
     * - For YouTube googlevideo.com URLs: uses native `&range=start-end` query slicing (bypasses single-stream throttle!)
     * - For other CDNs: uses standard HTTP `Range: bytes=start-end` header
     * Logs `[DL-MODE]` to diagnostics so on-device chunking engagement is always verifiable.
     */
    private suspend fun downloadStreamOptimized(
        id: String,
        streamTag: String,
        title: String,
        platform: String,
        extractor: String,
        streamUrl: String,
        destPartFile: File,
        overallOffsetBytes: Long,
        overallTotalBytes: Long,
        knownStreamTotal: Long
    ) {
        val isYtCdn = isYouTubeCdnUrl(streamUrl)
        val hasNParam = streamUrl.contains("&n=") || streamUrl.contains("?n=")
        val probeTotal = if (knownStreamTotal > 0L) knownStreamTotal else probeStreamTotalBytes(id, platform, streamUrl)
        if (probeTotal > PARALLEL_MIN_BYTES) {
            val rangeMode = if (isYtCdn) "yt-query" else "http-header"
            val modeLine = "[DL-MODE] client=$extractor | ranged=$rangeMode | workers=$PARALLEL_WORKERS | nParam=$hasNParam"
            Log.i(RasidEngine.TAG, "[$id] $modeLine")
            RasidEngine.recordDiagnosticOp(modeLine)
            try {
                downloadParallelRange(
                    id = id,
                    streamTag = streamTag,
                    title = title,
                    platform = platform,
                    streamUrl = streamUrl,
                    useYouTubeQueryRange = isYtCdn,
                    totalBytes = probeTotal,
                    destPartFile = destPartFile,
                    overallOffsetBytes = overallOffsetBytes,
                    overallTotalBytes = overallTotalBytes
                )
                return
            } catch (e: Throwable) {
                if (!activeIds.contains(id)) return
                Log.w(RasidEngine.TAG, "[$id] Parallel Range ($rangeMode) failed (${e.message}), falling back to single stream")
            }
        }
        val singleLine = "[DL-MODE] client=$extractor | ranged=single | workers=1 | nParam=$hasNParam"
        Log.i(RasidEngine.TAG, "[$id] $singleLine")
        RasidEngine.recordDiagnosticOp(singleLine)
        streamUrlSingle(
            id = id,
            title = title,
            platform = platform,
            streamUrl = streamUrl,
            destPartFile = destPartFile,
            overallOffsetBytes = overallOffsetBytes,
            overallTotalBytes = overallTotalBytes
        )
    }

    private fun probeStreamTotalBytes(id: String, platform: String, streamUrl: String): Long {
        if (isYouTubeCdnUrl(streamUrl)) {
            val clen = extractYouTubeClen(streamUrl)
            if (clen > 0L) return clen
        }
        return try {
            val req = buildStreamRequest(platform, streamUrl)
                .header("Range", "bytes=0-0")
                .build()
            val call = okHttpClient.newCall(req)
            registerHttpCall(id, call)
            call.execute().use { resp ->
                if (resp.code == 206) {
                    val cr = resp.header("Content-Range").orEmpty()
                    val slash = cr.lastIndexOf('/')
                    if (slash > 0 && slash < cr.length - 1) {
                        val parsed = cr.substring(slash + 1).trim().toLongOrNull() ?: -1L
                        if (parsed > 0L) return parsed
                    }
                }
                resp.header("Content-Length")?.toLongOrNull()?.takeIf { it > 0L } ?: -1L
            }
        } catch (_: Throwable) {
            -1L
        }
    }

    private data class RangeChunk(val index: Int, val start: Long, val end: Long)

    private suspend fun downloadParallelRange(
        id: String,
        streamTag: String,
        title: String,
        platform: String,
        streamUrl: String,
        useYouTubeQueryRange: Boolean,
        totalBytes: Long,
        destPartFile: File,
        overallOffsetBytes: Long,
        overallTotalBytes: Long
    ) = coroutineScope {
        val chunkDir = File(cacheDir, "rasid_chunks/${id}_$streamTag").apply { mkdirs() }
        val chunks = mutableListOf<RangeChunk>()
        var offset = 0L
        var idx = 0
        while (offset < totalBytes) {
            val end = minOf(offset + CHUNK_SIZE_BYTES - 1L, totalBytes - 1L)
            chunks.add(RangeChunk(idx, offset, end))
            offset = end + 1L
            idx++
        }

        val queue = ConcurrentLinkedQueue<RangeChunk>()
        val downloadedAtomic = AtomicLong(0L)
        var initialBytes = 0L

        for (c in chunks) {
            val expectedLen = c.end - c.start + 1L
            val part = File(chunkDir, "${c.index}.part")
            if (part.exists() && part.length() == expectedLen) {
                downloadedAtomic.addAndGet(expectedLen)
                initialBytes += expectedLen
            } else {
                queue.add(c)
            }
        }

        val startMs = System.currentTimeMillis()
        val doneFlag = AtomicBoolean(false)

        // Separate non-blocking progress & notification ticker coroutine (never stalls HTTP workers!)
        val tickerJob = launch(Dispatchers.IO) {
            while (isActive && !doneFlag.get() && activeIds.contains(id)) {
                val dl = downloadedAtomic.get()
                val elapsedSec = ((System.currentTimeMillis() - startMs) / 1000.0).coerceAtLeast(0.2)
                val sessionBytes = (dl - initialBytes).coerceAtLeast(0L)
                val speed = (sessionBytes / elapsedSec).toLong()
                val reportedDl = overallOffsetBytes + dl
                val reportedTot = if (overallTotalBytes > 0L) overallTotalBytes else totalBytes
                val pct = if (reportedTot > 0L) {
                    ((reportedDl.toDouble() / reportedTot.toDouble()) * 98.0).coerceIn(0.0, 98.0)
                } else {
                    50.0
                }
                val eta = if (reportedTot > reportedDl && speed > 0L) (reportedTot - reportedDl) / speed else 0L

                postTaskNotification(
                    id,
                    buildProgressNotification(
                        id,
                        title,
                        formatNotifTelemetry(pct.toInt(), speed, eta),
                        pct.toInt(),
                        false,
                        true
                    )
                )
                emitProgressThrottled(id, "downloading", pct, reportedDl, reportedTot, speed, eta)
                delay(350L)
            }
        }

        try {
            val workerCount = minOf(PARALLEL_WORKERS, maxOf(1, queue.size))
            val workers = (0 until workerCount).map {
                async(Dispatchers.IO) {
                    val buf = ByteArray(IO_BUFFER_BYTES)
                    while (activeIds.contains(id)) {
                        val chunk = queue.poll() ?: break
                        downloadSingleChunkWithRetry(id, platform, streamUrl, useYouTubeQueryRange, chunk, chunkDir, buf, downloadedAtomic)
                    }
                }
            }
            workers.awaitAll()
        } finally {
            doneFlag.set(true)
            tickerJob.cancel()
        }

        if (!activeIds.contains(id)) return@coroutineScope

        // Merge chunks sequentially into destPartFile using 256 KB buffer
        destPartFile.parentFile?.mkdirs()
        FileOutputStream(destPartFile, false).use { out ->
            val mergeBuf = ByteArray(256 * 1024)
            for (c in chunks) {
                val part = File(chunkDir, "${c.index}.part")
                val expectedLen = c.end - c.start + 1L
                if (!part.exists() || part.length() != expectedLen) {
                    throw IllegalStateException("Incomplete chunk ${c.index} (${part.length()}/$expectedLen)")
                }
                FileInputStream(part).use { input ->
                    while (true) {
                        val r = input.read(mergeBuf)
                        if (r == -1) break
                        out.write(mergeBuf, 0, r)
                    }
                }
            }
        }
        chunkDir.deleteRecursively()
        Log.i(RasidEngine.TAG, "[$id] Parallel Range ($streamTag) merged ${chunks.size} chunks (${totalBytes} bytes)")
    }

    private fun downloadSingleChunkWithRetry(
        id: String,
        platform: String,
        streamUrl: String,
        useYouTubeQueryRange: Boolean,
        chunk: RangeChunk,
        chunkDir: File,
        buf: ByteArray,
        downloadedAtomic: AtomicLong
    ) {
        val partFile = File(chunkDir, "${chunk.index}.part")
        val expectedLen = chunk.end - chunk.start + 1L
        var lastErr: Throwable? = null

        for (attempt in 1..2) {
            if (!activeIds.contains(id)) return
            var writtenThisAttempt = 0L
            try {
                val req = if (useYouTubeQueryRange) {
                    val rangedUrl = appendYouTubeRangeParam(streamUrl, chunk.start, chunk.end)
                    buildStreamRequest(platform, rangedUrl).build()
                } else {
                    buildStreamRequest(platform, streamUrl)
                        .header("Range", "bytes=${chunk.start}-${chunk.end}")
                        .build()
                }
                val call = okHttpClient.newCall(req)
                registerHttpCall(id, call)
                call.execute().use { resp ->
                    if (resp.code != 206 && resp.code != 200) {
                        throw IllegalStateException("Chunk ${chunk.index} HTTP ${resp.code}")
                    }
                    val stream = resp.body?.byteStream() ?: throw IllegalStateException("Empty chunk body")
                    BufferedInputStream(stream, IO_BUFFER_BYTES).use { input ->
                        FileOutputStream(partFile, false).use { out ->
                            while (activeIds.contains(id)) {
                                val r = input.read(buf)
                                if (r == -1) break
                                out.write(buf, 0, r)
                                writtenThisAttempt += r
                                downloadedAtomic.addAndGet(r.toLong())
                            }
                        }
                    }
                }
                if (!activeIds.contains(id)) return
                if (writtenThisAttempt == expectedLen) return
                downloadedAtomic.addAndGet(-writtenThisAttempt)
                lastErr = IllegalStateException("Short chunk ${chunk.index}: $writtenThisAttempt/$expectedLen")
            } catch (e: Throwable) {
                if (writtenThisAttempt > 0L) {
                    downloadedAtomic.addAndGet(-writtenThisAttempt)
                }
                lastErr = e
                if (!activeIds.contains(id)) return
            }
        }
        throw lastErr ?: IllegalStateException("Chunk ${chunk.index} failed")
    }

    private suspend fun streamUrlSingle(
        id: String,
        title: String,
        platform: String,
        streamUrl: String,
        destPartFile: File,
        overallOffsetBytes: Long,
        overallTotalBytes: Long
    ) = coroutineScope {
        val existingBytes = if (destPartFile.exists()) destPartFile.length() else 0L
        val reqBuilder = buildStreamRequest(platform, streamUrl)
        if (existingBytes > 0L) {
            reqBuilder.header("Range", "bytes=$existingBytes-")
        }

        val call = okHttpClient.newCall(reqBuilder.build())
        registerHttpCall(id, call)

        call.execute().use { resp ->
            val code = resp.code
            if (code == 416 && existingBytes > 0L) return@coroutineScope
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

            val downloadedAtomic = AtomicLong(if (append) existingBytes else 0L)
            val startMs = System.currentTimeMillis()
            val doneFlag = AtomicBoolean(false)

            val tickerJob = launch(Dispatchers.IO) {
                while (isActive && !doneFlag.get() && activeIds.contains(id)) {
                    val dl = downloadedAtomic.get()
                    val elapsedSec = ((System.currentTimeMillis() - startMs) / 1000.0).coerceAtLeast(0.2)
                    val sessionBytes = (dl - (if (append) existingBytes else 0L)).coerceAtLeast(0L)
                    val speed = (sessionBytes / elapsedSec).toLong()
                    val reportedDl = overallOffsetBytes + dl
                    val reportedTot = if (overallTotalBytes > 0L) overallTotalBytes else totalBytes
                    val pct = if (reportedTot > 0L) {
                        ((reportedDl.toDouble() / reportedTot.toDouble()) * 98.0).coerceIn(0.0, 98.0)
                    } else {
                        50.0
                    }
                    val eta = if (reportedTot > reportedDl && speed > 0L) (reportedTot - reportedDl) / speed else 0L

                    postTaskNotification(
                        id,
                        buildProgressNotification(
                            id,
                            title,
                            formatNotifTelemetry(pct.toInt(), speed, eta),
                            pct.toInt(),
                            false,
                            true
                        )
                    )
                    emitProgressThrottled(id, "downloading", pct, reportedDl, reportedTot, speed, eta)
                    delay(350L)
                }
            }

            try {
                val rawStream = resp.body?.byteStream() ?: throw IllegalStateException("Empty HTTP stream body")
                BufferedInputStream(rawStream, IO_BUFFER_BYTES).use { input ->
                    FileOutputStream(destPartFile, append).use { output ->
                        val buf = ByteArray(IO_BUFFER_BYTES)
                        while (activeIds.contains(id)) {
                            val read = input.read(buf)
                            if (read == -1) break
                            output.write(buf, 0, read)
                            downloadedAtomic.addAndGet(read.toLong())
                        }
                    }
                }
            } finally {
                doneFlag.set(true)
                tickerJob.cancel()
            }
        }
    }

    private fun buildStreamRequest(platform: String, streamUrl: String): Request.Builder {
        val b = Request.Builder()
            .url(streamUrl)
            .header(
                "User-Agent",
                "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
            )
        if (platform == "instagram") {
            b.header("Referer", "https://www.instagram.com/")
        }
        return b
    }

    private fun registerHttpCall(id: String, call: Call) {
        activeHttpCalls.computeIfAbsent(id) { CopyOnWriteArrayList() }.add(call)
    }

    private fun cancelHttpCalls(id: String) {
        activeHttpCalls.remove(id)?.forEach {
            try {
                it.cancel()
            } catch (_: Throwable) {
            }
        }
    }

    private fun cleanupChunkDir(id: String) {
        val root = File(cacheDir, "rasid_chunks")
        root.listFiles()?.filter { it.name.startsWith("${id}_") }?.forEach { it.deleteRecursively() }
    }

    private fun cleanupMuxDir(id: String) {
        val root = File(cacheDir, "rasid_mux")
        root.listFiles()?.filter { it.name.startsWith("${id}_") }?.forEach { it.delete() }
    }

    /**
     * Fast stream-copy muxer (zero software re-encoding by default; finishes in ~1-3s):
     * 1. Primary: Android native MediaMuxer + MediaExtractor (cancelable via activeIds).
     * 2. Fallback: Bundled FFmpeg `-nostdin -y -i v -i a -c copy -movflags +faststart out.mp4`
     *    (stdin closed immediately + tracked in activeMuxProcesses for instant cancel).
     * Never falls back to yt-dlp — throws MuxException with exact diagnostics if both fail.
     */
    private fun muxVideoAndAudio(id: String, videoFile: File, audioFile: File, outputFile: File) {
        val muxStartMs = System.currentTimeMillis()
        var mediaMuxerErr: String? = null
        try {
            muxWithAndroidMediaMuxer(id, videoFile, audioFile, outputFile)
            if (!activeIds.contains(id)) {
                if (outputFile.exists()) outputFile.delete()
                return
            }
            if (outputFile.exists() && outputFile.length() > 0L) {
                val durMs = System.currentTimeMillis() - muxStartMs
                Log.i(RasidEngine.TAG, "[$id] Muxed cleanly via Android MediaMuxer in ${durMs}ms (${outputFile.length()} bytes)")
                return
            }
            mediaMuxerErr = "output file empty"
        } catch (e: Throwable) {
            if (!activeIds.contains(id)) return
            mediaMuxerErr = "${e.javaClass.simpleName}: ${e.message}"
            Log.w(RasidEngine.TAG, "[$id] Android MediaMuxer failed ($mediaMuxerErr) -> trying bundled FFmpeg -c copy")
            if (outputFile.exists()) outputFile.delete()
        }

        try {
            runBundledFfmpegMux(id, videoFile, audioFile, outputFile)
            val durMs = System.currentTimeMillis() - muxStartMs
            Log.i(RasidEngine.TAG, "[$id] Muxed cleanly via FFmpeg -c copy in ${durMs}ms (${outputFile.length()} bytes)")
        } catch (ffErr: Throwable) {
            if (!activeIds.contains(id)) return
            throw MuxException("[MUX] MediaMuxer($mediaMuxerErr) | FFmpeg(${ffErr.message})")
        }
    }

    private fun muxWithAndroidMediaMuxer(id: String, videoFile: File, audioFile: File, outputFile: File) {
        val videoExtractor = MediaExtractor()
        val audioExtractor = MediaExtractor()
        var muxer: MediaMuxer? = null
        try {
            videoExtractor.setDataSource(videoFile.absolutePath)
            var vTrackIdx = -1
            var vFormat: MediaFormat? = null
            for (i in 0 until videoExtractor.trackCount) {
                val fmt = videoExtractor.getTrackFormat(i)
                val mime = fmt.getString(MediaFormat.KEY_MIME).orEmpty()
                if (mime.startsWith("video/")) {
                    vTrackIdx = i
                    vFormat = fmt
                    break
                }
            }
            if (vTrackIdx < 0 || vFormat == null) {
                throw IllegalStateException("No video track found in ${videoFile.name}")
            }
            videoExtractor.selectTrack(vTrackIdx)

            audioExtractor.setDataSource(audioFile.absolutePath)
            var aTrackIdx = -1
            var aFormat: MediaFormat? = null
            for (i in 0 until audioExtractor.trackCount) {
                val fmt = audioExtractor.getTrackFormat(i)
                val mime = fmt.getString(MediaFormat.KEY_MIME).orEmpty()
                if (mime.startsWith("audio/")) {
                    aTrackIdx = i
                    aFormat = fmt
                    break
                }
            }
            if (aTrackIdx < 0 || aFormat == null) {
                throw IllegalStateException("No audio track found in ${audioFile.name}")
            }
            audioExtractor.selectTrack(aTrackIdx)

            outputFile.parentFile?.mkdirs()
            if (outputFile.exists()) outputFile.delete()

            muxer = MediaMuxer(outputFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            val outVideoTrack = muxer.addTrack(vFormat)
            val outAudioTrack = muxer.addTrack(aFormat)
            muxer.start()

            val buffer = ByteBuffer.allocate(1024 * 1024)
            val bufferInfo = MediaCodec.BufferInfo()

            while (activeIds.contains(id)) {
                bufferInfo.offset = 0
                bufferInfo.size = videoExtractor.readSampleData(buffer, 0)
                if (bufferInfo.size < 0) break
                bufferInfo.presentationTimeUs = videoExtractor.sampleTime
                bufferInfo.flags = videoExtractor.sampleFlags
                muxer.writeSampleData(outVideoTrack, buffer, bufferInfo)
                videoExtractor.advance()
            }

            while (activeIds.contains(id)) {
                bufferInfo.offset = 0
                bufferInfo.size = audioExtractor.readSampleData(buffer, 0)
                if (bufferInfo.size < 0) break
                bufferInfo.presentationTimeUs = audioExtractor.sampleTime
                bufferInfo.flags = audioExtractor.sampleFlags
                muxer.writeSampleData(outAudioTrack, buffer, bufferInfo)
                audioExtractor.advance()
            }

            if (activeIds.contains(id)) {
                muxer.stop()
            }
        } finally {
            try {
                muxer?.release()
            } catch (_: Throwable) {
            }
            try {
                videoExtractor.release()
            } catch (_: Throwable) {
            }
            try {
                audioExtractor.release()
            } catch (_: Throwable) {
            }
        }
    }

    private fun runBundledFfmpegMux(id: String, videoFile: File, audioFile: File, outputFile: File) {
        RasidEngine.ensureInitialized(applicationContext)
        val searchRoots = listOf(
            File(noBackupFilesDir, "youtubedl-android/packages/ffmpeg"),
            File(filesDir, "youtubedl-android/packages/ffmpeg")
        )
        val ffmpegBin = listOf(
            File(noBackupFilesDir, "youtubedl-android/packages/ffmpeg/usr/bin/ffmpeg"),
            File(filesDir, "youtubedl-android/packages/ffmpeg/usr/bin/ffmpeg"),
            File(applicationInfo.nativeLibraryDir, "libffmpeg.so")
        ).firstOrNull { it.exists() }
            ?: searchRoots.asSequence()
                .filter { it.exists() }
                .flatMap { it.walkTopDown() }
                .firstOrNull { it.isFile && (it.name == "ffmpeg" || it.name == "libffmpeg.so") }
            ?: throw IllegalStateException("Bundled ffmpeg binary not found after FFmpeg.init()")

        val libDirs = mutableListOf<String>()
        searchRoots.forEach { root ->
            File(root, "usr/lib").takeIf { it.exists() }?.let { libDirs.add(it.absolutePath) }
            File(root, "lib").takeIf { it.exists() }?.let { libDirs.add(it.absolutePath) }
        }
        applicationInfo.nativeLibraryDir?.let { libDirs.add(it) }
        val ldPath = libDirs.distinct().joinToString(":")

        val pb = ProcessBuilder(
            ffmpegBin.absolutePath,
            "-nostdin",
            "-y",
            "-i", videoFile.absolutePath,
            "-i", audioFile.absolutePath,
            "-c", "copy",
            "-movflags", "+faststart",
            outputFile.absolutePath
        ).redirectErrorStream(true)

        pb.environment()["LD_LIBRARY_PATH"] = ldPath
        val proc = pb.start()
        activeMuxProcesses[id] = proc
        try {
            try {
                proc.outputStream.close()
            } catch (_: Throwable) {
            }
            val logOut = proc.inputStream.bufferedReader().use { it.readText() }
            val exitCode = proc.waitFor()
            if (!activeIds.contains(id)) {
                if (outputFile.exists()) outputFile.delete()
                return
            }
            if (exitCode != 0 || !outputFile.exists() || outputFile.length() == 0L) {
                val tail = logOut.lines().filter { it.isNotBlank() }.takeLast(3).joinToString(" | ")
                    .ifBlank { "exitCode=$exitCode" }
                throw IllegalStateException("rc=$exitCode: $tail")
            }
        } finally {
            activeMuxProcesses.remove(id)
        }
    }

    private fun scanAndNotifyMediaAdded(file: File, title: String) {
        val mime = when (file.extension.lowercase()) {
            "mp3" -> "audio/mpeg"
            "m4a" -> "audio/mp4"
            "opus", "ogg" -> "audio/ogg"
            "mkv" -> "video/x-matroska"
            "jpg", "jpeg" -> "image/jpeg"
            "png" -> "image/png"
            else -> "video/mp4"
        }
        val baseNoExt = file.absolutePath.substringBeforeLast('.')
        val lyricsPath = File("$baseNoExt.lrc").takeIf { it.exists() }?.absolutePath
            ?: File("$baseNoExt.srt").takeIf { it.exists() }?.absolutePath
        MediaScannerConnection.scanFile(
            applicationContext,
            arrayOf(file.absolutePath),
            arrayOf(mime)
        ) { path, uri ->
            try {
                val broadcast = Intent("app.mirva.action.MEDIA_ADDED").apply {
                    setPackage(RasidNativePlugin.MADA_PACKAGE)
                    putExtra("file_path", path ?: file.absolutePath)
                    if (uri != null) putExtra("media_uri", uri.toString())
                    putExtra("title", title)
                    putExtra("mime_type", mime)
                    if (!lyricsPath.isNullOrBlank()) putExtra("lyrics_path", lyricsPath)
                }
                applicationContext.sendBroadcast(broadcast)
            } catch (_: Throwable) {
            }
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

    private fun emitProgressThrottled(
        id: String,
        status: String,
        progress: Double,
        downloadedBytes: Long,
        totalBytes: Long,
        speedBps: Long,
        etaSec: Long
    ) {
        val now = System.currentTimeMillis()
        val prev = lastEmitMs[id] ?: 0L
        if (now - prev < 320L) return
        lastEmitMs[id] = now
        emitProgressAsync(id, status, progress, downloadedBytes, totalBytes, speedBps, etaSec, null, null)
    }

    private fun emitProgressAsync(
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
        val thumbUri = taskThumbDataUris[id]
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
            if (!thumbUri.isNullOrBlank()) put("thumbnailUrl", thumbUri)
        }
        serviceScope.launch {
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
    }

    private fun taskNotificationId(id: String): Int = 7100 + (id.hashCode() and 0x0FFF)
    private fun terminalNotificationId(id: String): Int = 8100 + (id.hashCode() and 0x0FFF)

    private fun postTaskNotification(id: String, notification: Notification, force: Boolean = false) {
        val now = System.currentTimeMillis()
        val prev = lastNotifMs[id] ?: 0L
        if (!force && (now - prev) < 550L) return
        lastNotifMs[id] = now
        val manager = getSystemService(NotificationManager::class.java)
        manager?.notify(taskNotificationId(id), notification)
    }

    private fun postTerminalNotification(id: String, title: String, completed: Boolean, detail: String) {
        val manager = getSystemService(NotificationManager::class.java) ?: return
        val openAppPi = buildOpenAppIntent(terminalNotificationId(id))
        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(
                if (completed) android.R.drawable.stat_sys_download_done
                else android.R.drawable.stat_notify_error
            )
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setContentTitle(title.take(48))
            .setContentText(detail)
            .setOngoing(false)
            .setAutoCancel(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openAppPi)

        taskThumbnails[id]?.let { bmp ->
            if (!bmp.isRecycled) builder.setLargeIcon(bmp)
        }

        // Cancel in-progress notification if it isn't the active FGS anchor (stopSelfSafely cleans FGS anchor)
        val activeNotifId = taskNotificationId(id)
        if (activeNotifId != foregroundNotifId) {
            manager.cancel(activeNotifId)
        }
        manager.notify(terminalNotificationId(id), builder.build())
    }

    private fun cancelNotification(notifId: Int) {
        val manager = getSystemService(NotificationManager::class.java)
        manager?.cancel(notifId)
    }

    private fun buildOpenAppIntent(reqCode: Int): PendingIntent {
        val launchIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        return PendingIntent.getActivity(
            this,
            reqCode,
            launchIntent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
    }

    private fun buildProgressNotification(
        id: String,
        title: String,
        content: String,
        progress: Int,
        isPaused: Boolean,
        canPause: Boolean
    ): Notification {
        val baseReq = (id.hashCode() and 0x7FFF) * 4
        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentTitle(title.take(48))
            .setContentText(content)
            .setOnlyAlertOnce(true)
            .setOngoing(!isPaused)
            .setAutoCancel(false)
            .setContentIntent(buildOpenAppIntent(baseReq))

        if (progress >= 0) {
            builder.setProgress(100, progress.coerceIn(0, 100), progress == 0)
        } else {
            builder.setProgress(0, 0, false)
        }

        taskThumbnails[id]?.let { bmp ->
            if (!bmp.isRecycled) builder.setLargeIcon(bmp)
        }

        if (canPause && id != "init" && id != "engine") {
            if (isPaused) {
                val resumePi = PendingIntent.getService(
                    this,
                    baseReq + 1,
                    Intent(this, RasidDownloadService::class.java).apply {
                        action = ACTION_RESUME
                        putExtra(EXTRA_ITEM_ID, id)
                    },
                    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
                )
                builder.addAction(0, "استئناف", resumePi)
            } else {
                val pausePi = PendingIntent.getService(
                    this,
                    baseReq + 1,
                    Intent(this, RasidDownloadService::class.java).apply {
                        action = ACTION_PAUSE
                        putExtra(EXTRA_ITEM_ID, id)
                    },
                    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
                )
                builder.addAction(0, "إيقاف مؤقت", pausePi)
            }

            val cancelPi = PendingIntent.getService(
                this,
                baseReq + 2,
                Intent(this, RasidDownloadService::class.java).apply {
                    action = ACTION_CANCEL
                    putExtra(EXTRA_ITEM_ID, id)
                },
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
            builder.addAction(0, "إلغاء", cancelPi)
        }

        return builder.build()
    }

    private fun formatNotifTelemetry(percent: Int, speedBps: Long, etaSec: Long): String {
        val parts = mutableListOf("${percent.coerceIn(0, 100)}%")
        if (speedBps > 0L) {
            parts.add(formatNotifSpeed(speedBps))
        }
        if (etaSec > 0L) {
            parts.add("متبقي ${formatNotifEta(etaSec)}")
        }
        return parts.joinToString(" · ")
    }

    private fun formatNotifSpeed(bps: Long): String {
        val mb = bps / (1024.0 * 1024.0)
        return if (mb >= 1.0) String.format(Locale.US, "%.1f MB/s", mb)
        else String.format(Locale.US, "%d KB/s", (bps / 1024L).coerceAtLeast(1L))
    }

    private fun formatNotifSize(bytes: Long): String {
        if (bytes <= 0L) return "0 MB"
        val mb = bytes / (1024.0 * 1024.0)
        return if (mb >= 1024.0) String.format(Locale.US, "%.2f GB", mb / 1024.0)
        else if (mb >= 1.0) String.format(Locale.US, "%.1f MB", mb)
        else String.format(Locale.US, "%d KB", bytes / 1024L)
    }

    private fun formatNotifEta(sec: Long): String {
        val h = sec / 3600L
        val m = (sec % 3600L) / 60L
        val s = sec % 60L
        return if (h > 0L) String.format(Locale.US, "%d:%02d:%02d", h, m, s)
        else String.format(Locale.US, "%d:%02d", m, s)
    }

    private fun startForegroundCompat(notifId: Int, notification: Notification) {
        foregroundNotifId = notifId
        if (!NotificationManagerCompat.from(this).areNotificationsEnabled()) {
            Log.w(RasidEngine.TAG, "POST_NOTIFICATIONS disabled/denied by user — status bar download indicator hidden until enabled in Android Settings")
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                notifId,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            )
        } else {
            startForeground(notifId, notification)
        }
    }

    private fun acquireWakeLock() {
        wakeLock?.let { if (!it.isHeld) it.acquire(30 * 60 * 1000L) }
    }

    private fun stopSelfSafely() {
        wakeLock?.let { if (it.isHeld) it.release() }
        foregroundNotifId = 0
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "تحميلات راصد",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "حالة وتقدّم التحميلات النشطة في راصد"
                setShowBadge(true)
                setSound(null, null)
                enableVibration(false)
            }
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
        const val CHANNEL_ID = "rasid_downloads"
        const val NOTIFICATION_ID = 7001

        private const val MAX_CONCURRENT_DOWNLOADS = 1
        private const val PARALLEL_WORKERS = 4
        private const val CHUNK_SIZE_BYTES = 2L * 1024 * 1024 // 2 MB
        private const val PARALLEL_MIN_BYTES = 1L * 1024 * 1024 // 1 MB
        private const val IO_BUFFER_BYTES = 128 * 1024 // 128 KB

        const val ACTION_START = "app.mirva.rasid.ACTION_START"
        const val ACTION_PAUSE = "app.mirva.rasid.ACTION_PAUSE"
        const val ACTION_RESUME = "app.mirva.rasid.ACTION_RESUME"
        const val ACTION_CANCEL = "app.mirva.rasid.ACTION_CANCEL"
        const val ACTION_UPDATE_ENGINE = "app.mirva.rasid.ACTION_UPDATE_ENGINE"

        const val EXTRA_REQUEST_JSON = "request_json"
        const val EXTRA_ITEM_ID = "item_id"
    }
}
