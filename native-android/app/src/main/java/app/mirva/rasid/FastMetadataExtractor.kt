package app.mirva.rasid

import android.content.Context
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import kotlin.math.min
import kotlin.math.roundToLong

sealed class FastExtractResult {
    data class Success(val media: AnalyzedMedia) : FastExtractResult()
    data class LoginRequired(val platform: String, val reason: String) : FastExtractResult()
    data class Fallback(val reason: String) : FastExtractResult()
}

/**
 * Tier 1 sub-second native HTTP metadata extractor (zero Python startup).
 * Uses YouTube InnerTube API with strict 4s connect / 5s read timeouts and
 * immediately detects LOGIN_REQUIRED / bot challenges instead of stalling 20s+.
 */
object FastMetadataExtractor {
    private const val CONNECT_TIMEOUT_MS = 4000
    private const val READ_TIMEOUT_MS = 5000
    private const val INNERTUBE_URL = "https://www.youtube.com/youtubei/v1/player?prettyPrint=false"

    private val YT_ID_REGEX = Regex(
        """(?:youtube\.com/(?:watch\?.*v=|shorts/|embed/|live/)|youtu\.be/)([A-Za-z0-9_-]{11})""",
        RegexOption.IGNORE_CASE
    )

    fun extractYouTubeVideoId(url: String): String? = YT_ID_REGEX.find(url)?.groupValues?.getOrNull(1)

    fun tryFastExtract(context: Context, rawUrl: String, cleanUrl: String): FastExtractResult {
        if (!RasidEngine.isYouTubeUrl(cleanUrl)) {
            return FastExtractResult.Fallback("Non-YouTube URL")
        }

        val videoId = extractYouTubeVideoId(cleanUrl)
            ?: return FastExtractResult.Fallback("Could not parse YouTube video ID")

        val cookieHeader = CookiesLoginActivity.buildCookieHeader(context, "youtube")

        val clients = listOf(
            Triple("android_vr", "ANDROID_VR", "1.60.19"),
            Triple("ios", "IOS", "19.45.4"),
            Triple("tv_embedded", "TVHTML5_SIMPLY_EMBEDDED_PLAYER", "2.0"),
            Triple("android", "ANDROID", "19.44.38")
        )

        var loginReason: String? = null
        var lastReason = "InnerTube returned no playable formats"

        for ((ytdlpClientName, apiClientName, apiClientVersion) in clients) {
            try {
                val payload = JSONObject().apply {
                    put("videoId", videoId)
                    put("contentCheckOk", true)
                    put("racyCheckOk", true)
                    put("context", JSONObject().apply {
                        put("client", JSONObject().apply {
                            put("clientName", apiClientName)
                            put("clientVersion", apiClientVersion)
                            put("hl", "ar")
                            put("gl", "EG")
                            if (apiClientName == "IOS") {
                                put("deviceModel", "iPhone16,2")
                            } else {
                                put("androidSdkVersion", 34)
                            }
                        })
                    })
                }

                val responseJson = postJson(INNERTUBE_URL, payload.toString(), apiClientName, cookieHeader)
                    ?: continue

                val playability = responseJson.optJSONObject("playabilityStatus")
                val status = playability?.optString("status").orEmpty()
                val reason = playability?.optString("reason")
                    ?.ifBlank {
                        playability.optJSONArray("messages")?.optString(0).orEmpty()
                    }
                    ?.replace("روبوت دردشة", "روبوتاً")
                    .orEmpty()

                if (status.equals("LOGIN_REQUIRED", ignoreCase = true) ||
                    reason.contains("sign in", ignoreCase = true) ||
                    reason.contains("bot", ignoreCase = true)
                ) {
                    loginReason = reason.ifBlank { "Sign in to confirm you're not a bot" }
                    Log.w(RasidEngine.TAG, "FastMetadataExtractor [$apiClientName] LOGIN_REQUIRED: $loginReason")
                    continue
                }

                val streamingData = responseJson.optJSONObject("streamingData")
                val videoDetails = responseJson.optJSONObject("videoDetails")
                if (streamingData == null || videoDetails == null) {
                    lastReason = reason.ifBlank { "Missing streamingData ($status)" }
                    continue
                }

                val parsedFormats = parseInnerTubeFormats(streamingData, videoDetails.optString("lengthSeconds").toIntOrNull() ?: 0)
                if (parsedFormats.isEmpty()) {
                    lastReason = "No playable InnerTube streams ($apiClientName)"
                    continue
                }

                val thumbs = videoDetails.optJSONObject("thumbnail")?.optJSONArray("thumbnails")
                val thumbUrl = if (thumbs != null && thumbs.length() > 0) {
                    thumbs.optJSONObject(thumbs.length() - 1)?.optString("url")
                } else {
                    "https://i.ytimg.com/vi/$videoId/hqdefault.jpg"
                }
                val thumbDataUri = thumbUrl?.let { RasidEngine.fetchThumbnailDataUri(it) }

                val media = AnalyzedMedia(
                    sourceUrl = rawUrl,
                    cleanUrl = cleanUrl,
                    videoId = videoId,
                    platform = "youtube",
                    mediaType = if (cleanUrl.contains("/shorts/", true)) "reel" else "video",
                    title = videoDetails.optString("title").ifBlank { cleanUrl },
                    channel = videoDetails.optString("author").ifBlank { "YouTube" },
                    durationSec = videoDetails.optString("lengthSeconds").toIntOrNull() ?: 0,
                    thumbnailUrl = thumbUrl,
                    thumbnailDataUri = thumbDataUri,
                    playerClient = ytdlpClientName,
                    formats = parsedFormats
                )
                Log.i(RasidEngine.TAG, "FastMetadataExtractor OK via $apiClientName (${parsedFormats.size} formats)")
                return FastExtractResult.Success(media)
            } catch (e: Throwable) {
                lastReason = "${e.javaClass.simpleName}: ${e.message}"
                Log.w(RasidEngine.TAG, "FastMetadataExtractor [$apiClientName] error: $lastReason")
            }
        }

        if (loginReason != null) {
            return FastExtractResult.LoginRequired("youtube", "Please sign in — $loginReason")
        }
        return FastExtractResult.Fallback(lastReason)
    }

    private fun postJson(
        urlStr: String,
        body: String,
        clientName: String,
        cookieHeader: String?
    ): JSONObject? {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = CONNECT_TIMEOUT_MS
            readTimeout = READ_TIMEOUT_MS
            doOutput = true
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty(
                "User-Agent",
                if (clientName == "IOS") {
                    "com.google.ios.youtube/19.45.4 (iPhone16,2; U; CPU iOS 18_1 like Mac OS X)"
                } else {
                    "com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip"
                }
            )
            if (!cookieHeader.isNullOrBlank()) {
                setRequestProperty("Cookie", cookieHeader)
            }
        }
        try {
            conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() } ?: return null
            return if (code in 200..299) JSONObject(text) else null
        } finally {
            conn.disconnect()
        }
    }

    private fun parseInnerTubeFormats(streamingData: JSONObject, durationSec: Int): List<ParsedFormat> {
        val progressive = streamingData.optJSONArray("formats") ?: JSONArray()
        val adaptive = streamingData.optJSONArray("adaptiveFormats") ?: JSONArray()

        val allVideos = mutableListOf<JSONObject>()
        val allAudios = mutableListOf<JSONObject>()
        val progressiveIds = mutableSetOf<Int>()

        for (i in 0 until progressive.length()) {
            val obj = progressive.optJSONObject(i) ?: continue
            val mime = obj.optString("mimeType")
            if (mime.startsWith("video/")) {
                allVideos.add(obj)
                progressiveIds.add(obj.optInt("itag"))
            }
        }
        for (i in 0 until adaptive.length()) {
            val obj = adaptive.optJSONObject(i) ?: continue
            val mime = obj.optString("mimeType")
            if (mime.startsWith("video/")) {
                allVideos.add(obj)
            } else if (mime.startsWith("audio/")) {
                allAudios.add(obj)
            }
        }

        val bestAudioBytes = allAudios.mapNotNull { obj ->
            val cl = obj.optString("contentLength").toLongOrNull()
            if (cl != null && cl > 0L) cl
            else {
                val bps = obj.optLong("bitrate", 0L)
                if (bps > 0L && durationSec > 0) ((bps / 8.0) * durationSec).roundToLong() else null
            }
        }.maxOrNull() ?: 0L

        // Group video streams by tier = min(width, height)
        val byTier = linkedMapOf<Int, JSONObject>()
        allVideos
            .sortedWith(
                compareByDescending<JSONObject> { tierOf(it) }
                    .thenByDescending { extractCodecFromMime(it.optString("mimeType")) == "H.264" }
                    .thenByDescending { progressiveIds.contains(it.optInt("itag")) }
                    .thenByDescending { it.optLong("bitrate", 0L) }
            )
            .forEach { obj ->
                val tier = tierOf(obj)
                if (tier > 0 && !byTier.containsKey(tier)) {
                    byTier[tier] = obj
                }
            }

        val out = mutableListOf<ParsedFormat>()
        var firstVideo = true
        for ((tier, obj) in byTier.entries.take(6)) {
            val itag = obj.optInt("itag")
            val isProg = progressiveIds.contains(itag)
            val mime = obj.optString("mimeType")
            val codecLabel = extractCodecFromMime(mime)
            val isH264 = codecLabel == "H.264"
            val cl = obj.optString("contentLength").toLongOrNull()
            val bps = obj.optLong("bitrate", 0L)
            val extraAudio = if (isProg) 0L else bestAudioBytes
            val (estBytes, isApprox) = when {
                cl != null && cl > 0L -> Pair(cl + extraAudio, false)
                bps > 0L && durationSec > 0 -> Pair(((bps / 8.0) * durationSec).roundToLong() + extraAudio, true)
                else -> Pair(null, true)
            }
            val directUrl = if (isProg) obj.optString("url").takeIf { it.isNotBlank() } else null
            val selector = if (isProg) {
                "$itag/best[height<=$tier]/bv*+ba/b"
            } else {
                "$itag+bestaudio[ext=m4a]/$itag+bestaudio/bestvideo[height<=$tier]+bestaudio/best[height<=$tier]/bv*+ba/b"
            }

            out.add(
                ParsedFormat(
                    id = selector,
                    label = "${tier}p MP4 ($codecLabel)",
                    badge = if (isH264) "Editor-Safe" else codecLabel,
                    kind = "video",
                    resolution = "${tier}p",
                    fps = obj.optInt("fps", 30),
                    bitrate = null,
                    codec = codecLabel,
                    container = "mp4",
                    estimatedBytes = estBytes,
                    isApproximateSize = isApprox,
                    recommended = firstVideo || tier == 1080,
                    editorSafeCompatible = isH264,
                    directUrl = directUrl
                )
            )
            firstVideo = false
        }

        // Audio options
        val sortedAudios = allAudios
            .sortedByDescending { it.optLong("bitrate", 0L) }
            .distinctBy { extractCodecFromMime(it.optString("mimeType")) }
            .take(2)

        var firstAudio = true
        for (obj in sortedAudios) {
            val itag = obj.optInt("itag")
            val mime = obj.optString("mimeType")
            val codecLabel = extractCodecFromMime(mime)
            val container = if (mime.contains("mp4")) "m4a" else "opus"
            val bps = obj.optLong("bitrate", 0L)
            val kbps = if (bps > 0L) (bps / 1000L).toInt() else 128
            val cl = obj.optString("contentLength").toLongOrNull()
            val (estBytes, isApprox) = when {
                cl != null && cl > 0L -> Pair(cl, false)
                bps > 0L && durationSec > 0 -> Pair(((bps / 8.0) * durationSec).roundToLong(), true)
                else -> Pair(null, true)
            }
            val directUrl = obj.optString("url").takeIf { it.isNotBlank() }
            out.add(
                ParsedFormat(
                    id = "$itag/bestaudio/best",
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
                    directUrl = directUrl
                )
            )
            firstAudio = false
        }

        return out
    }

    private fun tierOf(obj: JSONObject): Int {
        val w = obj.optInt("width", 0)
        val h = obj.optInt("height", 0)
        return when {
            w > 0 && h > 0 -> min(w, h)
            h > 0 -> h
            w > 0 -> w
            else -> 0
        }
    }

    private fun extractCodecFromMime(mime: String): String {
        val codecsMatch = Regex("""codecs="([^"]+)"""").find(mime)?.groupValues?.getOrNull(1)
        val primary = codecsMatch?.split(",")?.firstOrNull()?.trim() ?: mime
        return RasidEngine.normalizeCodecLabel(primary)
    }
}
