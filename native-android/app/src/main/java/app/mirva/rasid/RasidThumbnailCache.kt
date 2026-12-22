package app.mirva.rasid

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import android.util.Log
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.TimeUnit

/**
 * Local disk thumbnail cache under context.filesDir/thumbnails/<taskId>.jpg.
 * Feeds both Android download notification large icons and React DownloadCard previews.
 */
object RasidThumbnailCache {

    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(6, TimeUnit.SECONDS)
        .readTimeout(8, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()

    private const val UA =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"

    private fun thumbFile(context: Context, taskId: String): File {
        val dir = File(context.applicationContext.filesDir, "thumbnails").apply { mkdirs() }
        val safeId = taskId.replace(Regex("""[^a-zA-Z0-9._-]"""), "_").take(64).ifBlank { "thumb" }
        return File(dir, "$safeId.jpg")
    }

    fun normalizeYouTubeId(videoId: String?, sourceUrl: String?): String? {
        val raw = videoId?.trim().orEmpty()
        if (raw.startsWith("yt_") && raw.length >= 14) {
            return raw.removePrefix("yt_").take(11)
        }
        if (raw.length == 11 && raw.all { it.isLetterOrDigit() || it == '_' || it == '-' }) {
            return raw
        }
        return sourceUrl?.let { FastMetadataExtractor.extractYouTubeVideoId(it) }
    }

    /**
     * Ensures a JPEG thumbnail is cached locally for [taskId].
     * Supports existing data URIs, remote HTTP(S) URLs, and automatic YouTube hqdefault fallback.
     */
    fun ensureCached(
        context: Context,
        taskId: String,
        thumbnailUrl: String?,
        videoId: String? = null,
        sourceUrl: String? = null,
        platform: String? = null
    ): File? {
        val file = thumbFile(context, taskId)
        if (file.exists() && file.length() > 512L) return file

        // If caller already provided a data URI, persist decoded JPEG bytes to disk for notifications
        if (!thumbnailUrl.isNullOrBlank() && thumbnailUrl.startsWith("data:image/")) {
            val comma = thumbnailUrl.indexOf(',')
            if (comma > 0) {
                try {
                    val bytes = Base64.decode(thumbnailUrl.substring(comma + 1), Base64.DEFAULT)
                    if (bytes.size > 256) {
                        FileOutputStream(file).use { it.write(bytes) }
                        return file
                    }
                } catch (_: Throwable) {
                }
            }
        }

        val candidates = mutableListOf<String>()
        if (!thumbnailUrl.isNullOrBlank() && thumbnailUrl.startsWith("http")) {
            candidates.add(thumbnailUrl)
        }
        if (platform == "youtube" || (sourceUrl != null && RasidEngine.isYouTubeUrl(sourceUrl))) {
            val ytId = normalizeYouTubeId(videoId, sourceUrl)
            if (!ytId.isNullOrBlank()) {
                val fallback = "https://i.ytimg.com/vi/$ytId/hqdefault.jpg"
                if (!candidates.contains(fallback)) candidates.add(fallback)
            }
        }

        for (url in candidates) {
            try {
                val req = Request.Builder()
                    .url(url)
                    .header("User-Agent", UA)
                    .build()
                client.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) return@use
                    val rawBytes = resp.body?.bytes() ?: return@use
                    if (rawBytes.size < 256) return@use
                    val bmp = BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.size) ?: return@use
                    val scaled = scaleBitmap(bmp, 360)
                    FileOutputStream(file).use { out ->
                        scaled.compress(Bitmap.CompressFormat.JPEG, 82, out)
                    }
                    if (scaled !== bmp) scaled.recycle()
                    bmp.recycle()
                    if (file.exists() && file.length() > 256L) return file
                }
            } catch (e: Throwable) {
                Log.d(RasidEngine.TAG, "Thumbnail fetch failed ($url): ${e.message}")
            }
        }
        return null
    }

    fun loadBitmap(context: Context, taskId: String): Bitmap? {
        val file = thumbFile(context, taskId)
        if (!file.exists() || file.length() < 256L) return null
        return try {
            BitmapFactory.decodeFile(file.absolutePath)
        } catch (_: Throwable) {
            null
        }
    }

    fun toDataUri(context: Context, taskId: String): String? {
        val file = thumbFile(context, taskId)
        if (!file.exists() || file.length() < 256L) return null
        return try {
            val bytes = file.readBytes()
            "data:image/jpeg;base64,${Base64.encodeToString(bytes, Base64.NO_WRAP)}"
        } catch (_: Throwable) {
            null
        }
    }

    private fun scaleBitmap(src: Bitmap, maxWidth: Int): Bitmap {
        if (src.width <= maxWidth || src.width <= 0 || src.height <= 0) return src
        val ratio = maxWidth.toFloat() / src.width.toFloat()
        val newH = (src.height * ratio).toInt().coerceAtLeast(1)
        return Bitmap.createScaledBitmap(src, maxWidth, newH, true)
    }
}
