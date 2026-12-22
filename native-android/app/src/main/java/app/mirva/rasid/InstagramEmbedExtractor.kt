package app.mirva.rasid

import android.net.Uri
import android.util.Log
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.TimeUnit
import kotlin.math.min

/**
 * Layer 1: Fast No-Login Instagram Extractor via /embed/captioned/ over OkHttp.
 * Bypasses yt-dlp Python startup and anonymous API rate limits for public Reels & posts.
 */
object InstagramEmbedExtractor {

    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(6, TimeUnit.SECONDS)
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
        val uri = try {
            Uri.parse(cleanUrl)
        } catch (_: Exception) {
            return null
        }
        val host = uri.host?.lowercase().orEmpty()
        if (!host.endsWith("instagram.com") && host != "instagr.am") return null

        val segs = uri.pathSegments
        if (segs.size < 2) return null
        val rawKind = segs[0].lowercase()
        val code = segs[1]
        if (rawKind !in setOf("reel", "reels", "p", "tv")) return null

        val candidatePaths = if (rawKind == "p") {
            listOf("https://www.instagram.com/p/$code/embed/captioned/")
        } else {
            listOf(
                "https://www.instagram.com/reel/$code/embed/captioned/",
                "https://www.instagram.com/p/$code/embed/captioned/"
            )
        }

        for (embedUrl in candidatePaths) {
            try {
                val html = fetchEmbedHtml(embedUrl) ?: continue
                val media = parseEmbedHtml(html, rawUrl, cleanUrl, code, rawKind)
                if (media != null) {
                    Log.i(RasidEngine.TAG, "InstagramEmbedExtractor OK ($embedUrl, ${media.formats.size} format(s))")
                    return media
                }
            } catch (e: Throwable) {
                Log.w(RasidEngine.TAG, "InstagramEmbedExtractor failed ($embedUrl): ${e.message}")
            }
        }
        return null
    }

    private fun fetchEmbedHtml(url: String): String? {
        val req = Request.Builder()
            .url(url)
            .header("User-Agent", BROWSER_UA)
            .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
            .header("Accept-Language", "en-US,en;q=0.9")
            .header("Sec-Fetch-Mode", "navigate")
            .build()

        client.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) return null
            return resp.body?.string()
        }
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
        val videoUrl = (
            Regex("\"video_url\"\\s*:\\s*\"(https?:[^\"]+)\"").find(html)?.groupValues?.getOrNull(1)
                ?: Regex("<video[^>]+src=\"(https?:[^\"]+)\"", RegexOption.IGNORE_CASE).find(html)?.groupValues?.getOrNull(1)
                ?: Regex("property=\"og:video(?::secure_url)?\"[^>]+content=\"(https?:[^\"]+)\"", RegexOption.IGNORE_CASE).find(html)?.groupValues?.getOrNull(1)
            )?.let { unescapeUrl(it) }

        val thumbUrl = (
            Regex("\"display_url\"\\s*:\\s*\"(https?:[^\"]+)\"").find(html)?.groupValues?.getOrNull(1)
                ?: Regex("property=\"og:image\"[^>]+content=\"(https?:[^\"]+)\"", RegexOption.IGNORE_CASE).find(html)?.groupValues?.getOrNull(1)
            )?.let { unescapeUrl(it) }

        if (videoUrl.isNullOrBlank()) {
            // Private/login wall or photo-only post without video_url -> let yt-dlp fallback handle if needed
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
