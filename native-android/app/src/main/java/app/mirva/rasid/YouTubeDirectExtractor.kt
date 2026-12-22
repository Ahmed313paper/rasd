package app.mirva.rasid

import android.util.Log
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.RequestBody.Companion.toRequestBody
import org.schabi.newpipe.extractor.NewPipe
import org.schabi.newpipe.extractor.ServiceList
import org.schabi.newpipe.extractor.downloader.Downloader
import org.schabi.newpipe.extractor.downloader.Request
import org.schabi.newpipe.extractor.downloader.Response
import org.schabi.newpipe.extractor.stream.AudioStream
import org.schabi.newpipe.extractor.stream.StreamInfo
import org.schabi.newpipe.extractor.stream.VideoStream
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.math.min
import kotlin.math.roundToLong

/**
 * Layer 1: Fast No-Login YouTube Extractor powered by NewPipeExtractor + OkHttp.
 * Zero Python startup, resolves cipher/signatures natively in Kotlin/JVM, and returns
 * direct stream URLs (progressive + adaptive video+audio) tagged extractor="newpipe".
 */
object YouTubeDirectExtractor {

    private data class CandidateVideo(val stream: VideoStream, val isProgressive: Boolean)

    private val initLock = Any()

    @Volatile
    private var initialized = false

    private val okHttpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(6, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()

    private class OkHttpNewPipeDownloader(private val client: OkHttpClient) : Downloader() {
        @Throws(IOException::class)
        override fun execute(request: Request): Response {
            val httpMethod = request.httpMethod()
            val url = request.url()
            val headers = request.headers()
            val dataToSend = request.dataToSend()

            val body = when {
                dataToSend != null -> {
                    val ct = headers["Content-Type"]?.firstOrNull() ?: "application/json; charset=utf-8"
                    dataToSend.toRequestBody(ct.toMediaTypeOrNull())
                }
                httpMethod.equals("POST", ignoreCase = true) -> ByteArray(0).toRequestBody(null)
                else -> null
            }

            val reqBuilder = okhttp3.Request.Builder()
                .url(url)
                .method(httpMethod, body)
                .header(
                    "User-Agent",
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
                )

            for ((key, values) in headers) {
                for (value in values) {
                    reqBuilder.addHeader(key, value)
                }
            }

            client.newCall(reqBuilder.build()).execute().use { resp ->
                val respBody = resp.body?.string().orEmpty()
                return Response(
                    resp.code,
                    resp.message,
                    resp.headers.toMultimap(),
                    respBody,
                    resp.request.url.toString()
                )
            }
        }
    }

    private fun ensureInit() {
        if (initialized) return
        synchronized(initLock) {
            if (!initialized) {
                NewPipe.init(OkHttpNewPipeDownloader(okHttpClient))
                initialized = true
                Log.i(RasidEngine.TAG, "NewPipeExtractor initialized OK")
            }
        }
    }

    fun normalizeWatchUrl(url: String): String {
        val id = FastMetadataExtractor.extractYouTubeVideoId(url) ?: return url
        return "https://www.youtube.com/watch?v=$id"
    }

    fun tryExtract(rawUrl: String, cleanUrl: String): AnalyzedMedia? {
        return tryExtractWithDiag(rawUrl, cleanUrl).first
    }

    fun tryExtractWithDiag(rawUrl: String, cleanUrl: String): Pair<AnalyzedMedia?, String> {
        if (!RasidEngine.isYouTubeUrl(cleanUrl)) return Pair(null, "[L1-NewPipe] non_youtube")
        val canonicalWatchUrl = normalizeWatchUrl(cleanUrl)
        return try {
            ensureInit()
            val info = StreamInfo.getInfo(ServiceList.YouTube, canonicalWatchUrl)
            val durationSec = info.duration.toInt().coerceAtLeast(0)
            val formats = buildFormats(info, durationSec)
            if (formats.isEmpty()) {
                Log.w(RasidEngine.TAG, "YouTubeDirectExtractor returned 0 formats for $canonicalWatchUrl")
                return Pair(null, "[L1-NewPipe] 0 formats")
            }

            val thumbUrl = info.thumbnails.lastOrNull()?.url?.takeIf { it.isNotBlank() }
                ?: FastMetadataExtractor.extractYouTubeVideoId(canonicalWatchUrl)?.let { "https://i.ytimg.com/vi/$it/hqdefault.jpg" }
            val thumbDataUri = thumbUrl?.let { RasidEngine.fetchThumbnailDataUri(it) }

            val media = AnalyzedMedia(
                sourceUrl = rawUrl,
                cleanUrl = canonicalWatchUrl,
                videoId = info.id.ifBlank { FastMetadataExtractor.extractYouTubeVideoId(canonicalWatchUrl) ?: "yt_${canonicalWatchUrl.hashCode()}" },
                platform = "youtube",
                mediaType = if (rawUrl.contains("/shorts/", true) || cleanUrl.contains("/shorts/", true)) "reel" else "video",
                title = info.name.ifBlank { canonicalWatchUrl },
                channel = info.uploaderName.ifBlank { "YouTube" },
                durationSec = durationSec,
                thumbnailUrl = thumbUrl,
                thumbnailDataUri = thumbDataUri,
                playerClient = null,
                extractor = "newpipe",
                formats = formats
            )
            Log.i(RasidEngine.TAG, "YouTubeDirectExtractor (NewPipe) OK: ${formats.size} formats for ${info.id}")
            Pair(media, "[L1-NewPipe] OK")
        } catch (e: Throwable) {
            val reason = "${e.javaClass.simpleName}: ${e.message}"
            Log.w(RasidEngine.TAG, "YouTubeDirectExtractor (NewPipe) failed: $reason")
            Pair(null, "[L1-NewPipe] $reason")
        }
    }

    private fun tierOf(stream: VideoStream): Int {
        val w = stream.width
        val h = stream.height
        if (w > 0 && h > 0) return min(w, h)
        if (h > 0) return h
        val resDigits = Regex("""(\d+)""").find(stream.resolution.orEmpty())?.groupValues?.getOrNull(1)?.toIntOrNull()
        return resDigits ?: 0
    }

    private fun estimateStreamBytes(contentLength: Long, bitrateBps: Long, durationSec: Int): Pair<Long?, Boolean> {
        if (contentLength > 0L) return Pair(contentLength, false)
        if (bitrateBps > 0L && durationSec > 0) {
            val est = ((bitrateBps / 8.0) * durationSec).roundToLong()
            if (est > 0L) return Pair(est, true)
        }
        return Pair(null, true)
    }

    private fun buildFormats(info: StreamInfo, durationSec: Int): List<ParsedFormat> {
        val out = mutableListOf<ParsedFormat>()

        val audios = info.audioStreams.orEmpty()
            .filter { !it.content.isNullOrBlank() }
            .sortedWith(
                compareByDescending<AudioStream> { (it.format?.suffix ?: "").equals("m4a", true) }
                    .thenByDescending { it.averageBitrate }
            )

        val bestAudio = audios.firstOrNull()
        val bestAudioUrl = bestAudio?.content?.takeIf { it.isNotBlank() }
        val bestAudioBytes = bestAudio?.let {
            val cl = it.itagItem?.contentLength ?: -1L
            val bps = it.averageBitrate.toLong() * 1000L
            estimateStreamBytes(cl, bps, durationSec).first
        } ?: 0L

        // Combine progressive + adaptive video streams grouped by normalized tier = min(w, h)
        val candidates = mutableListOf<CandidateVideo>()
        info.videoStreams.orEmpty()
            .filter { !it.content.isNullOrBlank() }
            .forEach { candidates.add(CandidateVideo(it, isProgressive = true)) }

        if (bestAudioUrl != null) {
            info.videoOnlyStreams.orEmpty()
                .filter { !it.content.isNullOrBlank() }
                .forEach { candidates.add(CandidateVideo(it, isProgressive = false)) }
        }

        val byTier = linkedMapOf<Int, CandidateVideo>()
        candidates
            .sortedWith(
                compareByDescending<CandidateVideo> { tierOf(it.stream) }
                    .thenByDescending { RasidEngine.normalizeCodecLabel(it.stream.codec) == "H.264" }
                    .thenByDescending { it.isProgressive }
                    .thenByDescending { it.stream.bitrate }
            )
            .forEach { cand ->
                val tier = tierOf(cand.stream)
                if (tier > 0 && !byTier.containsKey(tier)) {
                    byTier[tier] = cand
                }
            }

        var firstVideo = true
        for ((tier, cand) in byTier.entries.take(6)) {
            val s = cand.stream
            val codecLabel = RasidEngine.normalizeCodecLabel(s.codec)
            val isH264 = codecLabel == "H.264"
            val cl = s.itagItem?.contentLength ?: -1L
            val (rawBytes, isApprox) = estimateStreamBytes(cl, s.bitrate.toLong(), durationSec)
            val totalBytes = if (rawBytes != null) {
                if (cand.isProgressive) rawBytes else rawBytes + bestAudioBytes
            } else {
                null
            }
            val itag = s.itag
            val selector = if (itag > 0) {
                if (cand.isProgressive) "$itag/best[height<=$tier]/bv*+ba/b"
                else "$itag+bestaudio[ext=m4a]/$itag+bestaudio/bestvideo[height<=$tier]+bestaudio/bv*+ba/b"
            } else {
                "bestvideo[height<=$tier]+bestaudio/best[height<=$tier]/bv*+ba/b"
            }

            out.add(
                ParsedFormat(
                    id = selector,
                    label = "${tier}p MP4 ($codecLabel)",
                    badge = if (isH264) "Editor-Safe" else codecLabel,
                    kind = "video",
                    resolution = "${tier}p",
                    fps = s.fps,
                    bitrate = null,
                    codec = codecLabel,
                    container = "mp4",
                    estimatedBytes = totalBytes,
                    isApproximateSize = isApprox,
                    recommended = firstVideo || tier == 1080,
                    editorSafeCompatible = isH264,
                    directUrl = s.content,
                    audioUrl = if (cand.isProgressive) null else bestAudioUrl
                )
            )
            firstVideo = false
        }

        // Audio-only streams
        var firstAudio = true
        for (a in audios.distinctBy { it.format?.suffix ?: it.codec }.take(2)) {
            val suffix = a.format?.suffix?.lowercase() ?: "m4a"
            val container = when (suffix) {
                "m4a", "mp4" -> "m4a"
                "webm", "opus" -> "opus"
                "mp3" -> "mp3"
                else -> "m4a"
            }
            val codecLabel = RasidEngine.normalizeCodecLabel(a.codec)
            val kbps = a.averageBitrate.takeIf { it > 0 } ?: 128
            val cl = a.itagItem?.contentLength ?: -1L
            val (estBytes, isApprox) = estimateStreamBytes(cl, kbps.toLong() * 1000L, durationSec)

            out.add(
                ParsedFormat(
                    id = if (a.itag > 0) "${a.itag}/bestaudio/best" else "bestaudio/best",
                    label = "Audio ${container.uppercase()} ($kbps kbps)",
                    badge = if (firstAudio) "MADA" else null,
                    kind = "audio",
                    resolution = null,
                    fps = 0,
                    bitrate = "$kbps kbps",
                    codec = codecLabel,
                    container = container,
                    estimatedBytes = estBytes,
                    isApproximateSize = isApprox,
                    recommended = firstAudio,
                    editorSafeCompatible = true,
                    directUrl = a.content,
                    audioUrl = null
                )
            )
            firstAudio = false
        }

        return out
    }
}
