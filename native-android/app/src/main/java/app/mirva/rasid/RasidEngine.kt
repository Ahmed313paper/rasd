package app.mirva.rasid

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import android.util.Log
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import com.yausername.youtubedl_android.mapper.VideoFormat
import com.yausername.youtubedl_android.mapper.VideoInfo
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.min
import kotlin.math.roundToLong

data class ParsedFormat(
    val id: String,
    val label: String,
    val badge: String?,
    val kind: String, // "video" | "audio"
    val resolution: String?,
    val fps: Int,
    val bitrate: String?,
    val codec: String,
    val container: String,
    val estimatedBytes: Long?, // null when unknown -> UI shows "يُحسب أثناء التحميل"
    val isApproximateSize: Boolean,
    val recommended: Boolean,
    val editorSafeCompatible: Boolean,
    val directUrl: String? = null,
    val audioUrl: String? = null
) {
    fun toJsObject(): JSObject = JSObject().apply {
        put("id", id)
        put("label", label)
        if (!badge.isNullOrBlank()) put("badge", badge)
        put("kind", kind)
        if (!resolution.isNullOrBlank()) put("resolution", resolution)
        if (fps > 0) put("fps", fps)
        if (!bitrate.isNullOrBlank()) put("bitrate", bitrate)
        put("codec", codec)
        put("container", container)
        put("estimatedBytes", estimatedBytes ?: 0L)
        put("sizeUnknown", estimatedBytes == null || estimatedBytes <= 0L)
        put("isApproximateSize", isApproximateSize)
        put("recommended", recommended)
        put("editorSafeCompatible", editorSafeCompatible)
        if (!directUrl.isNullOrBlank()) put("directUrl", directUrl)
        if (!audioUrl.isNullOrBlank()) put("audioUrl", audioUrl)
    }
}

data class AnalyzedMedia(
    val sourceUrl: String,
    val cleanUrl: String,
    val videoId: String,
    val platform: String,
    val mediaType: String,
    val title: String,
    val channel: String,
    val durationSec: Int,
    val thumbnailUrl: String?,
    val thumbnailDataUri: String?,
    val playerClient: String?, // winning YouTube player_client for download parity
    val formats: List<ParsedFormat>,
    val extractor: String = "ytdlp",
    val cachedAtMs: Long = System.currentTimeMillis()
) {
    fun toJsObject(): JSObject = JSObject().apply {
        put("sourceUrl", sourceUrl)
        put("cleanUrl", cleanUrl)
        put("videoId", videoId)
        put("platform", platform)
        put("mediaType", mediaType)
        put("title", title)
        put("channel", channel)
        put("durationSec", durationSec)
        put("thumbnail", thumbnailDataUri ?: thumbnailUrl ?: "")
        if (!playerClient.isNullOrBlank()) put("playerClient", playerClient)
        put("extractor", extractor)
        val arr = JSArray()
        formats.forEach { arr.put(it.toJsObject()) }
        put("formats", arr)
    }
}

/**
 * Thread-safe singleton managing youtubedl-android + FFmpeg initialization,
 * smart YouTube client cascade, 5-min analysis cache, 3-tier size estimation,
 * and runtime error diagnostics under log tag RASID_DL.
 */
object RasidEngine {
    const val TAG = "RASID_DL"
    private const val CACHE_TTL_MS = 5 * 60 * 1000L

    private val initLock = Any()
    private val bgScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val analysisCache = ConcurrentHashMap<String, AnalyzedMedia>()

    @Volatile
    var activePlugin: RasidNativePlugin? = null

    @Volatile
    var ytDlpInitOk: Boolean = false
        private set

    @Volatile
    var ytDlpInitError: String? = null
        private set

    @Volatile
    var ytDlpVersion: String = "unknown"
        private set

    @Volatile
    var ffmpegInitOk: Boolean = false
        private set

    @Volatile
    var ffmpegInitError: String? = null
        private set

    @Volatile
    var lastError: String? = null
        private set

    @Volatile
    var lastOperation: String? = null
        private set

    fun recordDiagnosticOp(info: String) {
        lastOperation = info
    }

    fun ensureInitializedAsync(context: Context) {
        val appCtx = context.applicationContext
        bgScope.launch { ensureInitialized(appCtx) }
    }

    fun ensureInitialized(context: Context): Boolean {
        if (ytDlpInitOk && ffmpegInitOk) return true
        synchronized(initLock) {
            val appCtx = context.applicationContext
            if (!ytDlpInitOk) {
                try {
                    YoutubeDL.getInstance().init(appCtx)
                    ytDlpInitOk = true
                    ytDlpInitError = null
                    ytDlpVersion = try {
                        YoutubeDL.getInstance().version(appCtx) ?: "installed"
                    } catch (_: Exception) {
                        "installed"
                    }
                    Log.i(TAG, "YoutubeDL initialized OK (version=$ytDlpVersion)")
                } catch (e: Throwable) {
                    ytDlpInitOk = false
                    ytDlpInitError = formatError(e)
                    recordError("YoutubeDL.init", e)
                }
            }

            if (!ffmpegInitOk) {
                try {
                    FFmpeg.getInstance().init(appCtx)
                    ffmpegInitOk = true
                    ffmpegInitError = null
                    Log.i(TAG, "FFmpeg initialized OK")
                } catch (e: Throwable) {
                    ffmpegInitOk = false
                    ffmpegInitError = formatError(e)
                    recordError("FFmpeg.init", e)
                }
            }
        }
        return ytDlpInitOk
    }

    fun refreshVersion(context: Context): String {
        return try {
            val v = YoutubeDL.getInstance().version(context.applicationContext)
            if (!v.isNullOrBlank()) ytDlpVersion = v
            ytDlpVersion
        } catch (_: Throwable) {
            ytDlpVersion
        }
    }

    fun isYouTubeUrl(url: String): Boolean =
        url.contains("youtube.com", true) || url.contains("youtu.be", true)

    fun detectPlatform(url: String): String = when {
        isYouTubeUrl(url) -> "youtube"
        url.contains("instagram.com", true) -> "instagram"
        url.contains("facebook.com", true) || url.contains("fb.watch", true) -> "facebook"
        url.contains("tiktok.com", true) -> "tiktok"
        url.contains("x.com", true) || url.contains("twitter.com", true) -> "x"
        else -> "other"
    }

    fun findCookieFile(context: Context, platform: String): File? {
        return CookiesLoginActivity.findExistingCookieFile(context, platform)
    }

    fun clearAnalysisCache(cleanUrl: String? = null) {
        if (cleanUrl == null) analysisCache.clear() else analysisCache.remove(cleanUrl)
    }

    /**
     * 2-Tier Fast Metadata Pipeline:
     * - Tier 1: Sub-second native HTTP (FastMetadataExtractor) — zero Python startup,
     *   immediately detects LOGIN_REQUIRED instead of stalling 20s+.
     * - Tier 2: Single yt-dlp subprocess fallback with combined player_client list &
     *   strict 6s socket timeout + local cookies when saved.
     */
    fun analyzeMedia(context: Context, rawUrl: String, bypassCache: Boolean = false): AnalyzedMedia {
        val cleanUrl = RasidUrlSanitizer.extractAndSanitize(rawUrl)
            ?: throw IllegalArgumentException("Invalid URL")

        if (!bypassCache) {
            val cached = analysisCache[cleanUrl]
            if (cached != null && (System.currentTimeMillis() - cached.cachedAtMs) < CACHE_TTL_MS) {
                Log.d(TAG, "analyzeMedia cache hit for $cleanUrl")
                return cached
            }
        }

        val platform = detectPlatform(cleanUrl)
        var layer1Diag: String? = null

        // Layer 1A: Fast No-Login Instagram Embed Extractor (zero Python startup)
        if (platform == "instagram") {
            val igOutcome = InstagramEmbedExtractor.tryExtractWithDiag(rawUrl, cleanUrl)
            if (igOutcome.media != null) {
                analysisCache[cleanUrl] = igOutcome.media
                return igOutcome.media
            }
            layer1Diag = igOutcome.diagnostic

            // Tier 1.5: Offscreen Headless WebView fallback when OkHttp got HTTP 200 without inline video_url
            if (igOutcome.diagnostic.contains("HTTP 200") && igOutcome.diagnostic.contains("no_video_url")) {
                val wvOutcome = InstagramWebViewExtractor.tryExtractWithDiag(context, rawUrl, cleanUrl)
                if (wvOutcome.media != null) {
                    analysisCache[cleanUrl] = wvOutcome.media
                    return wvOutcome.media
                }
                layer1Diag = "${igOutcome.diagnostic} | ${wvOutcome.diagnostic}"
            }
        }

        // Layer 1B: Fast No-Login YouTube Extractor via NewPipeExtractor (canonical watch?v= URL for Shorts too)
        if (isYouTubeUrl(cleanUrl)) {
            val canonicalYtUrl = YouTubeDirectExtractor.normalizeWatchUrl(cleanUrl)
            val (ytNewPipe, npDiag) = YouTubeDirectExtractor.tryExtractWithDiag(rawUrl, canonicalYtUrl)
            if (ytNewPipe != null) {
                analysisCache[cleanUrl] = ytNewPipe
                return ytNewPipe
            }

            // Layer 1C: Direct InnerTube HTTP cascade (ANDROID_VR -> IOS -> TVHTML5_SIMPLY_EMBEDDED_PLAYER -> ANDROID)
            when (val fast = FastMetadataExtractor.tryFastExtract(context, rawUrl, canonicalYtUrl)) {
                is FastExtractResult.Success -> {
                    val tagged = fast.media.copy(extractor = "innertube")
                    analysisCache[cleanUrl] = tagged
                    return tagged
                }
                is FastExtractResult.LoginRequired -> {
                    layer1Diag = "$npDiag | [L1-InnerTube] ${fast.reason}"
                    if (findCookieFile(context, "youtube") == null) {
                        throw IllegalStateException("$layer1Diag")
                    }
                }
                is FastExtractResult.Fallback -> {
                    layer1Diag = "$npDiag | [L1-InnerTube] ${fast.reason}"
                    Log.d(TAG, "Layer 1 YouTube fallback -> Layer 2 yt-dlp: $layer1Diag")
                }
            }
        }

        // Layer 2: Final Fallback — Single yt-dlp subprocess (+ local cookies if saved)
        if (!ensureInitialized(context.applicationContext)) {
            throw IllegalStateException(ytDlpInitError ?: "YoutubeDL engine failed to initialize")
        }

        val cookieFile = findCookieFile(context, platform)
        val combinedClient = if (isYouTubeUrl(cleanUrl)) "android_vr,android,ios" else null
        val ytDlpTargetUrl = if (isYouTubeUrl(cleanUrl)) YouTubeDirectExtractor.normalizeWatchUrl(cleanUrl) else cleanUrl

        val request = YoutubeDLRequest(ytDlpTargetUrl).apply {
            addOption("--skip-download")
            addOption("--no-playlist")
            addOption("--no-warnings")
            addOption("--no-check-formats")
            addOption("--socket-timeout", "6")
            addOption("--retries", "1")
            addOption("--extractor-retries", "1")
            if (!combinedClient.isNullOrBlank()) {
                addOption("--extractor-args", "youtube:player_client=$combinedClient")
            }
            if (cookieFile != null) {
                addOption("--cookies", cookieFile.absolutePath)
            }
        }

        val info = try {
            YoutubeDL.getInstance().getInfo(request)
        } catch (l2Err: Throwable) {
            val l2Msg = l2Err.message ?: l2Err.javaClass.simpleName
            if (!layer1Diag.isNullOrBlank()) {
                throw IllegalStateException("$layer1Diag | [L2] $l2Msg", l2Err)
            }
            throw l2Err
        }
        val formats = buildParsedFormats(info)
        if (formats.isEmpty()) {
            throw IllegalStateException("No downloadable formats returned by yt-dlp for $cleanUrl")
        }

        val cleanTitle = resolveCleanTitle(info, cleanUrl)
        val thumbUrl = info.thumbnail?.takeIf { it.isNotBlank() }
        val thumbDataUri = thumbUrl?.let { fetchThumbnailDataUri(it) }

        val result = AnalyzedMedia(
            sourceUrl = rawUrl,
            cleanUrl = cleanUrl,
            videoId = info.id ?: "${platform}_${cleanUrl.hashCode()}",
            platform = platform,
            mediaType = if (cleanUrl.contains("instagram.com/reel", true)) "reel" else "video",
            title = cleanTitle,
            channel = info.uploader ?: info.extractor ?: platform.uppercase(),
            durationSec = info.duration,
            thumbnailUrl = thumbUrl,
            thumbnailDataUri = thumbDataUri,
            playerClient = combinedClient,
            formats = formats
        )

        analysisCache[cleanUrl] = result
        return result
    }

    private fun resolveCleanTitle(info: VideoInfo, fallbackUrl: String): String {
        val rawTitle = info.title?.trim().orEmpty()
        val desc = info.description?.trim().orEmpty()
        if ((rawTitle.isBlank() || rawTitle.startsWith("Video by ", ignoreCase = true)) && desc.isNotBlank()) {
            val firstLine = desc.lines().map { it.trim() }.firstOrNull { it.isNotEmpty() }
            if (!firstLine.isNullOrBlank()) {
                return firstLine.take(96)
            }
        }
        return rawTitle.ifBlank { fallbackUrl }
    }

    fun normalizeCodecLabel(rawCodec: String?): String {
        val c = rawCodec?.trim()?.lowercase().orEmpty()
        if (c.isBlank() || c == "none") return "Unknown"
        return when {
            c.startsWith("avc") || c.contains("h264") || c.contains("h.264") -> "H.264"
            c.startsWith("vp09") || c.startsWith("vp9") -> "VP9"
            c.startsWith("av01") || c.startsWith("av1") -> "AV1"
            c.startsWith("hev") || c.startsWith("hvc") || c.contains("h265") || c.contains("hevc") -> "HEVC"
            c.startsWith("mp4a") || c.contains("aac") -> "AAC"
            c.contains("opus") -> "OPUS"
            c.contains("mp3") -> "MP3"
            else -> rawCodec.orEmpty().uppercase().take(8)
        }
    }

    private fun resolutionTier(fmt: VideoFormat): Int {
        val w = fmt.width
        val h = fmt.height
        return when {
            w > 0 && h > 0 -> min(w, h)
            h > 0 -> h
            w > 0 -> w
            else -> 0
        }
    }

    private fun estimateSizeBytes(
        fmt: VideoFormat,
        durationSec: Int,
        extraAudioBytes: Long
    ): Pair<Long?, Boolean> {
        if (fmt.fileSize > 0L) {
            return Pair(fmt.fileSize + extraAudioBytes, false)
        }
        if (fmt.fileSizeApproximate > 0L) {
            return Pair(fmt.fileSizeApproximate + extraAudioBytes, true)
        }
        val tbr = fmt.tbr.toDouble()
        val effectiveKbps = if (tbr > 0.0) tbr else 0.0
        if (durationSec > 0 && effectiveKbps > 0.0) {
            val bytes = ((effectiveKbps * 1000.0 / 8.0) * durationSec).roundToLong() + extraAudioBytes
            if (bytes > 0L) return Pair(bytes, true)
        }
        return Pair(null, true)
    }

    private fun buildParsedFormats(info: VideoInfo): List<ParsedFormat> {
        val rawFormats = info.formats ?: return emptyList()
        val durationSec = info.duration
        val out = mutableListOf<ParsedFormat>()

        val bestAudioBytes = rawFormats
            .filter { (it.vcodec == null || it.vcodec == "none") && it.acodec != null && it.acodec != "none" }
            .mapNotNull { f ->
                when {
                    f.fileSize > 0L -> f.fileSize
                    f.fileSizeApproximate > 0L -> f.fileSizeApproximate
                    f.abr > 0 && durationSec > 0 -> ((f.abr * 1000.0 / 8.0) * durationSec).roundToLong()
                    else -> null
                }
            }
            .maxOrNull() ?: 0L

        // 1. Video formats grouped by normalized tier = min(width, height)
        val videoByTier = linkedMapOf<Int, VideoFormat>()
        rawFormats
            .filter { resolutionTier(it) > 0 && it.vcodec != null && it.vcodec != "none" }
            .sortedWith(
                compareByDescending<VideoFormat> { resolutionTier(it) }
                    .thenByDescending { normalizeCodecLabel(it.vcodec) == "H.264" }
                    .thenByDescending { it.ext == "mp4" }
                    .thenByDescending { it.fileSize.coerceAtLeast(it.fileSizeApproximate) }
            )
            .forEach { fmt ->
                val tier = resolutionTier(fmt)
                if (!videoByTier.containsKey(tier)) {
                    videoByTier[tier] = fmt
                }
            }

        var firstVideo = true
        for ((tier, fmt) in videoByTier.entries.take(6)) {
            val codecLabel = normalizeCodecLabel(fmt.vcodec)
            val isH264 = codecLabel == "H.264"
            val hasAudio = fmt.acodec != null && fmt.acodec != "none"
            val (estBytes, isApprox) = estimateSizeBytes(
                fmt,
                durationSec,
                if (hasAudio) 0L else bestAudioBytes
            )
            val container = if (fmt.ext == "mkv" || fmt.ext == "webm") "mp4" else (fmt.ext ?: "mp4")
            val fid = fmt.formatId
            val selector = if (!fid.isNullOrBlank()) {
                if (hasAudio) {
                    "$fid/best[height<=$tier]/bv*+ba/b"
                } else {
                    "$fid+bestaudio[ext=m4a]/$fid+bestaudio/bestvideo[height<=$tier]+bestaudio/best[height<=$tier]/bv*+ba/b"
                }
            } else {
                "bestvideo[height<=$tier]+bestaudio/best[height<=$tier]/bv*+ba/b"
            }

            out.add(
                ParsedFormat(
                    id = selector,
                    label = "${tier}p ${container.uppercase()} ($codecLabel)",
                    badge = if (isH264) "Editor-Safe" else codecLabel,
                    kind = "video",
                    resolution = "${tier}p",
                    fps = fmt.fps,
                    bitrate = null,
                    codec = codecLabel,
                    container = container,
                    estimatedBytes = estBytes,
                    isApproximateSize = isApprox,
                    recommended = firstVideo || tier == 1080,
                    editorSafeCompatible = isH264
                )
            )
            firstVideo = false
        }

        // 2. Audio formats
        val audioFormats = rawFormats
            .filter { (it.vcodec == null || it.vcodec == "none") && it.acodec != null && it.acodec != "none" }
            .sortedByDescending { it.abr }
            .distinctBy { it.ext }
            .take(3)

        var firstAudio = true
        for (fmt in audioFormats) {
            val container = when (fmt.ext?.lowercase()) {
                "m4a" -> "m4a"
                "opus", "webm" -> "opus"
                "mp3" -> "mp3"
                else -> "m4a"
            }
            val codecLabel = normalizeCodecLabel(fmt.acodec)
            val abrLabel = if (fmt.abr > 0) "${fmt.abr} kbps" else "Best"
            val (estBytes, isApprox) = estimateSizeBytes(fmt, durationSec, 0L)
            out.add(
                ParsedFormat(
                    id = fmt.formatId ?: "bestaudio/best",
                    label = "Audio ${container.uppercase()} ($abrLabel)",
                    badge = if (firstAudio) "MADA" else null,
                    kind = "audio",
                    resolution = null,
                    fps = 0,
                    bitrate = abrLabel,
                    codec = codecLabel,
                    container = container,
                    estimatedBytes = estBytes,
                    isApproximateSize = isApprox,
                    recommended = firstAudio,
                    editorSafeCompatible = true
                )
            )
            firstAudio = false
        }

        return out
    }

    fun fetchThumbnailBitmap(urlStr: String): Bitmap? {
        return try {
            val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                connectTimeout = 5000
                readTimeout = 5000
                instanceFollowRedirects = true
                setRequestProperty(
                    "User-Agent",
                    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
                )
            }
            if (conn.responseCode in 200..299) {
                conn.inputStream.use { stream ->
                    BitmapFactory.decodeStream(stream)
                }
            } else {
                null
            }
        } catch (e: Exception) {
            Log.w(TAG, "fetchThumbnailBitmap failed: ${e.message}")
            null
        }
    }

    fun fetchThumbnailDataUri(urlStr: String): String? {
        return try {
            val bmp = fetchThumbnailBitmap(urlStr) ?: return null
            val maxDim = 320
            val scale = min(1f, maxDim.toFloat() / maxOf(bmp.width, bmp.height).coerceAtLeast(1))
            val scaled = if (scale < 1f) {
                Bitmap.createScaledBitmap(
                    bmp,
                    (bmp.width * scale).toInt().coerceAtLeast(1),
                    (bmp.height * scale).toInt().coerceAtLeast(1),
                    true
                )
            } else {
                bmp
            }
            val baos = ByteArrayOutputStream()
            scaled.compress(Bitmap.CompressFormat.JPEG, 76, baos)
            val bytes = baos.toByteArray()
            if (bytes.size > 110_000) return null
            "data:image/jpeg;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)
        } catch (_: Exception) {
            null
        }
    }

    fun recordError(operation: String, error: Throwable, extraStderr: String? = null): String {
        val formatted = formatError(error, extraStderr)
        lastOperation = operation
        lastError = formatted
        Log.e(TAG, "[$operation] $formatted", error)
        return formatted
    }

    fun recordErrorMessage(operation: String, message: String): String {
        lastOperation = operation
        lastError = message
        Log.e(TAG, "[$operation] $message")
        return message
    }

    fun formatError(error: Throwable, extraStderr: String? = null): String {
        val cls = error.javaClass.simpleName
        val rawMsg = (error.message ?: "").trim()
        val lines = rawMsg.lines().map { it.trim() }.filter { it.isNotEmpty() }
        val lastLine = lines.lastOrNull() ?: "Unknown error"
        val stderrLine = extraStderr?.lines()?.map { it.trim() }?.lastOrNull { it.isNotEmpty() }
        return buildString {
            append(cls)
            append(": ")
            append(lastLine)
            if (!stderrLine.isNullOrEmpty() && !lastLine.contains(stderrLine)) {
                append(" | stderr: ")
                append(stderrLine)
            }
        }.take(420)
    }

    fun getDiagnosticsJson(context: Context): JSObject {
        ensureInitialized(context)
        return JSObject().apply {
            put("ytDlpInitOk", ytDlpInitOk)
            put("ytDlpInitError", ytDlpInitError)
            put("ytDlpVersion", ytDlpVersion)
            put("ffmpegInitOk", ffmpegInitOk)
            put("ffmpegInitError", ffmpegInitError)
            put("lastError", lastError)
            put("lastOperation", lastOperation)
        }
    }
}
