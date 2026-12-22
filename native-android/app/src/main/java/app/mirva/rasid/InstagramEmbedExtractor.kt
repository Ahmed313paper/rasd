package app.mirva.rasid

import android.net.Uri
import android.util.Log
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.TimeUnit
import kotlin.math.min

/**
 * Layer 1: Fast No-Login Instagram Extractor via /embed/captioned/ and /embed/ over OkHttp.
 * Bypasses yt-dlp Python startup and anonymous API rate limits for public Reels & posts,
 * and returns a concise diagnostic string whenever Layer 1 cannot extract a direct video URL.
 */
object InstagramEmbedExtractor {

    data class ExtractOutcome(
        val media: AnalyzedMedia?,
        val diagnostic: String
    )

    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(6, TimeUnit.SECONDS)
        .readTimeout(8, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()

    private val headClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(3, TimeUnit.SECONDS)
        .readTimeout(3, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()

    private const val BROWSER_UA =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"

    fun tryExtract(rawUrl: String, cleanUrl: String): AnalyzedMedia? {
        return tryExtractWithDiag(rawUrl, cleanUrl).media
    }

    fun tryExtractWithDiag(rawUrl: String, cleanUrl: String): ExtractOutcome {
        val uri = try {
            Uri.parse(cleanUrl)
        } catch (e: Exception) {
            return ExtractOutcome(null, "[IG-Embed] reason=parse_error (${e.message})")
        }
        val host = uri.host?.lowercase().orEmpty()
        if (!host.endsWith("instagram.com") && host != "instagr.am") {
            return ExtractOutcome(null, "[IG-Embed] reason=non_instagram_host ($host)")
        }

        val segs = uri.pathSegments
        if (segs.size < 2) {
            return ExtractOutcome(null, "[IG-Embed] reason=invalid_path (${uri.path})")
        }
        val rawKind = segs[0].lowercase()
        val code = segs[1]
        if (rawKind !in setOf("reel", "reels", "p", "tv")) {
            return ExtractOutcome(null, "[IG-Embed] reason=unsupported_kind ($rawKind)")
        }

        val candidatePaths = if (rawKind == "p") {
            listOf(
                "https://www.instagram.com/p/$code/embed/captioned/",
                "https://www.instagram.com/p/$code/embed/"
            )
        } else {
            listOf(
                "https://www.instagram.com/reel/$code/embed/captioned/",
                "https://www.instagram.com/reel/$code/embed/",
                "https://www.instagram.com/p/$code/embed/captioned/",
                "https://www.instagram.com/p/$code/embed/"
            )
        }

        var lastDiag = "[IG-Embed] reason=no_candidates"
        for (embedUrl in candidatePaths) {
            try {
                val fetched = fetchEmbedHtml(embedUrl)
                val finalUri = Uri.parse(fetched.finalUrl)
                val finalLoc = "${finalUri.host.orEmpty()}${finalUri.path.orEmpty()}"
                val html = fetched.body

                if (fetched.code == 429) {
                    lastDiag = "[IG-Embed] HTTP 429 | redirected=$finalLoc | len=${html.length} | reason=rate_limited"
                    Log.w(RasidEngine.TAG, lastDiag)
                    continue
                }
                if (fetched.code !in 200..299) {
                    lastDiag = "[IG-Embed] HTTP ${fetched.code} | redirected=$finalLoc | len=${html.length} | reason=http_error"
                    Log.w(RasidEngine.TAG, lastDiag)
                    continue
                }

                val media = parseEmbedHtml(html, rawUrl, cleanUrl, code, rawKind)
                if (media != null) {
                    Log.i(RasidEngine.TAG, "InstagramEmbedExtractor OK ($embedUrl, ${media.formats.size} format(s))")
                    return ExtractOutcome(media, "[IG-Embed] OK ($embedUrl)")
                }

                val reason = classifyMissReason(html, finalLoc)
                val clues = buildClues(html)
                lastDiag = "[IG-Embed] HTTP ${fetched.code} | redirected=$finalLoc | len=${html.length} | reason=$reason | $clues"
                Log.w(RasidEngine.TAG, lastDiag)
            } catch (e: Throwable) {
                lastDiag = "[IG-Embed] reason=network_error (${e.javaClass.simpleName}: ${e.message})"
                Log.w(RasidEngine.TAG, "InstagramEmbedExtractor failed ($embedUrl): ${e.message}")
            }
        }
        return ExtractOutcome(null, lastDiag)
    }

    private data class FetchResult(
        val code: Int,
        val finalUrl: String,
        val body: String
    )

    private fun fetchEmbedHtml(url: String): FetchResult {
        val req = Request.Builder()
            .url(url)
            .header("User-Agent", BROWSER_UA)
            .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
            .header("Accept-Language", "en-US,en;q=0.9")
            .header("Sec-Fetch-Dest", "document")
            .header("Sec-Fetch-Mode", "navigate")
            .header("Sec-Fetch-Site", "none")
            .header("Upgrade-Insecure-Requests", "1")
            .build()

        client.newCall(req).execute().use { resp ->
            val body = resp.body?.string().orEmpty()
            return FetchResult(
                code = resp.code,
                finalUrl = resp.request.url.toString(),
                body = body
            )
        }
    }

    private fun classifyMissReason(html: String, finalLoc: String): String {
        val lower = html.lowercase()
        return when {
            finalLoc.contains("/accounts/login", ignoreCase = true) ||
                lower.contains("log in to instagram") ||
                lower.contains("loginform") -> "login_wall"
            lower.contains("rate limit") ||
                lower.contains("please wait a few minutes") -> "rate_limited"
            lower.contains("this account is private") ||
                lower.contains("restricted_profile") -> "private_or_restricted"
            lower.contains("embedisbroken") ||
                lower.contains("page isn't available") -> "unavailable_embed"
            else -> "no_video_url"
        }
    }

    private fun buildClues(html: String): String {
        val lower = html.lowercase()
        val hasVideoUrl = lower.contains("video_url") || lower.contains("video_versions") || lower.contains("playback_url")
        val hasSidecar = lower.contains("edge_sidecar_to_children") || lower.contains("carousel_media")
        val hasLoginPrompt = lower.contains("log in to instagram") || lower.contains("loginform")
        val hasWatchOnIg = lower.contains("watch on instagram") || lower.contains("view more on instagram")
        return "clues(v=$hasVideoUrl,sc=$hasSidecar,login=$hasLoginPrompt,watch=$hasWatchOnIg)"
    }

    private fun unescapeUrl(raw: String): String {
        return raw
            .replace("\\u0026", "&")
            .replace("\\u002F", "/")
            .replace("\\u002f", "/")
            .replace("\\/", "/")
            .replace("&amp;", "&")
            .replace("&quot;", "\"")
            .trim()
    }

    private fun probeContentLength(url: String): Long? {
        return try {
            val req = Request.Builder()
                .url(url)
                .head()
                .header("User-Agent", BROWSER_UA)
                .header("Referer", "https://www.instagram.com/")
                .build()
            headClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return null
                resp.header("Content-Length")?.toLongOrNull()?.takeIf { it > 0L }
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun parseEmbedHtml(
        html: String,
        rawUrl: String,
        cleanUrl: String,
        code: String,
        rawKind: String
    ): AnalyzedMedia? {
        // Normalize multi-level escaped JSON (\" -> ", \\/ -> /) so both raw and stringified JSON payloads match
        val norm = html
            .replace("\\\"", "\"")
            .replace("\\\\/", "/")
            .replace("\\/", "/")

        val videoUrl = (
            Regex("\"video_url\"\\s*:\\s*\"(https?:[^\"]+)\"").find(norm)?.groupValues?.getOrNull(1)
                ?: Regex("\"playback_url\"\\s*:\\s*\"(https?:[^\"]+)\"").find(norm)?.groupValues?.getOrNull(1)
                ?: Regex("\"contentUrl\"\\s*:\\s*\"(https?:[^\"]+)\"").find(norm)?.groupValues?.getOrNull(1)
                ?: Regex("\"video_versions\"\\s*:\\s*\\[\\s*\\{[^}]*?\"url\"\\s*:\\s*\"(https?:[^\"]+)\"").find(norm)?.groupValues?.getOrNull(1)
                ?: Regex("<video[^>]+src=\"(https?:[^\"]+)\"", RegexOption.IGNORE_CASE).find(norm)?.groupValues?.getOrNull(1)
                ?: Regex("property=\"og:video(?::secure_url)?\"[^>]+content=\"(https?:[^\"]+)\"", RegexOption.IGNORE_CASE).find(norm)?.groupValues?.getOrNull(1)
            )?.let { unescapeUrl(it) }

        val thumbUrl = (
            Regex("\"display_url\"\\s*:\\s*\"(https?:[^\"]+)\"").find(norm)?.groupValues?.getOrNull(1)
                ?: Regex("\"thumbnail_src\"\\s*:\\s*\"(https?:[^\"]+)\"").find(norm)?.groupValues?.getOrNull(1)
                ?: Regex("\"image_versions2\"[\\s\\S]{0,200}?\"url\"\\s*:\\s*\"(https?:[^\"]+)\"").find(norm)?.groupValues?.getOrNull(1)
                ?: Regex("property=\"og:image\"[^>]+content=\"(https?:[^\"]+)\"", RegexOption.IGNORE_CASE).find(norm)?.groupValues?.getOrNull(1)
            )?.let { unescapeUrl(it) }

        if (videoUrl.isNullOrBlank()) {
            return null
        }

        val author = (
            Regex("\"username\"\\s*:\\s*\"([^\"]+)\"").find(html)?.groupValues?.getOrNull(1)
                ?: Regex("class=\"UsernameText\"[^>]*>([^<]+)<", RegexOption.IGNORE_CASE).find(html)?.groupValues?.getOrNull(1)
            )?.trim()?.ifBlank { "Instagram" } ?: "Instagram"

        val rawCaption = (
            Regex("\"edge_media_to_caption\"\\s*:\\s*\\{\\s*\"edges\"\\s*:\\s*\\[\\s*\\{\\s*\"node\"\\s*:\\s*\\{\\s*\"text\"\\s*:\\s*\"([^\"]+)\"").find(html)?.groupValues?.getOrNull(1)
                ?: Regex("class=\"Caption\"[^>]*>([\\s\\S]*?)</div>", RegexOption.IGNORE_CASE).find(html)?.groupValues?.getOrNull(1)
            )
            ?.replace(Regex("<[^>]+>"), " ")
            ?.replace("\\n", " ")
            ?.replace("&amp;", "&")
            ?.replace("&quot;", "\"")
            ?.replace(Regex("\\s+"), " ")
            ?.trim()
            .orEmpty()

        val title = if (rawCaption.isNotBlank() && !rawCaption.startsWith("Video by ", ignoreCase = true)) {
            rawCaption.take(96)
        } else {
            "Instagram · @$author"
        }

        val dimMatch = Regex("\"dimensions\"\\s*:\\s*\\{\\s*\"height\"\\s*:\\s*(\\d+)\\s*,\\s*\"width\"\\s*:\\s*(\\d+)").find(html)
        val height = dimMatch?.groupValues?.getOrNull(1)?.toIntOrNull() ?: 0
        val width = dimMatch?.groupValues?.getOrNull(2)?.toIntOrNull() ?: 0
        val tier = when {
            width > 0 && height > 0 -> min(width, height)
            height > 0 -> height
            width > 0 -> width
            else -> 1080
        }

        val contentLength = probeContentLength(videoUrl)
        val thumbDataUri = thumbUrl?.let { RasidEngine.fetchThumbnailDataUri(it) }

        val videoFormat = ParsedFormat(
            id = "ig_embed_${tier}p",
            label = "${tier}p MP4 (H.264)",
            badge = "Editor-Safe",
            kind = "video",
            resolution = "${tier}p",
            fps = 30,
            bitrate = null,
            codec = "H.264",
            container = "mp4",
            estimatedBytes = contentLength,
            isApproximateSize = contentLength == null,
            recommended = true,
            editorSafeCompatible = true,
            directUrl = videoUrl
        )

        return AnalyzedMedia(
            sourceUrl = rawUrl,
            cleanUrl = cleanUrl,
            videoId = "ig_$code",
            platform = "instagram",
            mediaType = if (rawKind == "p") "video" else "reel",
            title = title,
            channel = "@$author",
            durationSec = 0,
            thumbnailUrl = thumbUrl,
            thumbnailDataUri = thumbDataUri,
            playerClient = null,
            extractor = "ig_embed",
            formats = listOf(videoFormat)
        )
    }
}
