package app.mirva.rasid

import java.io.File

data class CarouselSlideResult(
    val id: String,
    val index: Int,
    val kind: String, // "photo" | "video"
    val mediaUrl: String,
    val width: Int,
    val height: Int,
    val durationSec: Int?,
    val estimatedBytes: Long,
    val filename: String // e.g. "01.jpg", "02.mp4"
)

data class CarouselExtractionResult(
    val postId: String,
    val title: String,
    val channel: String,
    val slides: List<CarouselSlideResult>
)

/**
 * Dedicated Kotlin scaffold/interface alongside yt-dlp for mixed photo + video
 * Instagram Carousels.
 *
 * Wiring note for Antigravity:
 * - Read optional local Netscape cookies via CookiesLoginActivity.getCookieFile(context, "instagram").
 * - Prefer GraphQL / JSON shortcode extraction via OkHttp when yt-dlp skips static image slides,
 *   returning ordered sequential filenames (01.jpg, 02.mp4, ...) inside a post subfolder.
 */
class InstagramCarouselExtractor(private val cookieFile: File?) {

    suspend fun extractSlides(cleanUrl: String): CarouselExtractionResult? {
        val shortcode = extractShortcode(cleanUrl) ?: return null
        val cookieHeader = readNetscapeCookieHeader(cookieFile, "instagram.com")

        // TODO(Antigravity): Execute authenticated OkHttp request with cookieHeader to resolve
        // edge_sidecar_to_children (mixed image/video slides) and preserve exact slide order.
        // Fall back to yt-dlp playlist/flat-playlist JSON when only videos are present.
        if (cookieHeader.isBlank() && !cleanUrl.contains("/p/")) {
            return null
        }

        return CarouselExtractionResult(
            postId = "ig_$shortcode",
            title = "Instagram Carousel ($shortcode)",
            channel = "@instagram",
            slides = emptyList()
        )
    }

    fun buildSequentialSlideFilename(indexOneBased: Int, isVideo: Boolean): String {
        val num = indexOneBased.toString().padStart(2, '0')
        val ext = if (isVideo) "mp4" else "jpg"
        return "$num.$ext"
    }

    private fun extractShortcode(url: String): String? {
        val match = Regex("""instagram\.com/(?:p|reel|reels|tv)/([A-Za-z0-9_-]+)""").find(url)
        return match?.groupValues?.getOrNull(1)
    }

    private fun readNetscapeCookieHeader(file: File?, hostFilter: String): String {
        if (file == null || !file.exists()) return ""
        return file.readLines()
            .filter { it.isNotBlank() && !it.startsWith("#") && it.contains(hostFilter) }
            .mapNotNull { line ->
                val cols = line.split("\t")
                if (cols.size >= 7) "${cols[5]}=${cols[6]}" else null
            }
            .joinToString("; ")
    }
}
