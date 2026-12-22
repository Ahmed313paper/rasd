package app.mirva.rasid

import java.io.File

data class CaptionCue(
    val startMs: Long,
    val endMs: Long,
    val text: String
)

/**
 * Kotlin port of src/utils/lyricsCleaner.ts for MADA Dual-Write compatibility:
 * 1. Parses VTT/SRT captions and deduplicates rolling/overlapping YouTube auto-captions.
 * 2. Writes sidecar synced `.lrc` file (`[mm:ss.xx] line`) matching audio filename exactly.
 * 3. Provides FFmpeg metadata arguments for embedding lyrics (`USLT`/`SYLT` for MP3,
 *    `©lyr` for M4A/OPUS) alongside title/artist/cover art tags.
 * 4. Skips file creation cleanly when the source contains no captions/lyrics.
 */
object LyricsProcessor {

    private val INLINE_TIMESTAMP_REGEX = Regex("""<\d{2}:\d{2}(?::\d{2})?[.,]\d{3}>""")
    private val HTML_TAG_REGEX = Regex("""<[^>]+>""")
    private val MULTI_SPACE_REGEX = Regex("""\s+""")

    fun parseTimestampToMs(raw: String): Long {
        val normalized = raw.trim().replace(',', '.').substringBefore(' ')
        val parts = normalized.split(':').mapNotNull { it.toDoubleOrNull() }
        if (parts.isEmpty()) return 0L
        return when (parts.size) {
            3 -> ((parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000).toLong()
            2 -> ((parts[0] * 60 + parts[1]) * 1000).toLong()
            else -> (parts[0] * 1000).toLong()
        }
    }

    fun formatMsToLrc(ms: Long): String {
        val safe = ms.coerceAtLeast(0L)
        val totalCs = safe / 10L
        val cs = totalCs % 100L
        val totalSec = totalCs / 100L
        val sec = totalSec % 60L
        val min = totalSec / 60L
        return "[%02d:%02d.%02d]".format(min, sec, cs)
    }

    fun formatMsToSrt(ms: Long): String {
        val safe = ms.coerceAtLeast(0L)
        val millis = safe % 1000L
        val totalSec = safe / 1000L
        val sec = totalSec % 60L
        val totalMin = totalSec / 60L
        val min = totalMin % 60L
        val hrs = totalMin / 60L
        return "%02d:%02d:%02d,%03d".format(hrs, min, sec, millis)
    }

    private fun stripTags(input: String): String {
        return input
            .replace(INLINE_TIMESTAMP_REGEX, "")
            .replace(HTML_TAG_REGEX, "")
            .replace("&nbsp;", " ")
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .replace(MULTI_SPACE_REGEX, " ")
            .trim()
    }

    fun parseCaptions(raw: String): List<CaptionCue> {
        val lines = raw.replace("\r\n", "\n").replace("\r", "\n").split("\n")
        val cues = mutableListOf<CaptionCue>()
        var i = 0

        while (i < lines.size) {
            val line = lines[i].trim()
            if (line.isEmpty() ||
                line.startsWith("WEBVTT") ||
                line.startsWith("NOTE") ||
                line.startsWith("STYLE") ||
                line.startsWith("Kind:") ||
                line.startsWith("Language:")
            ) {
                i++
                continue
            }

            if (line.all { it.isDigit() } && i + 1 < lines.size && lines[i + 1].contains("-->")) {
                i++
            }

            val timing = lines.getOrNull(i)?.trim().orEmpty()
            if (!timing.contains("-->")) {
                i++
                continue
            }

            val parts = timing.split("-->")
            val startMs = parseTimestampToMs(parts[0])
            val endMs = parseTimestampToMs(parts.getOrElse(1) { parts[0] })
            i++

            val textParts = mutableListOf<String>()
            while (i < lines.size && lines[i].trim().isNotEmpty()) {
                val cleaned = stripTags(lines[i])
                if (cleaned.isNotEmpty()) textParts.add(cleaned)
                i++
            }

            val joined = textParts.joinToString(" ").trim()
            if (joined.isNotEmpty() && endMs >= startMs) {
                cues.add(CaptionCue(startMs, endMs, joined))
            }
        }
        return cues
    }

    fun deduplicateRollingCues(cues: List<CaptionCue>): List<CaptionCue> {
        if (cues.isEmpty()) return emptyList()
        val result = mutableListOf<CaptionCue>()

        for (cue in cues) {
            val text = cue.text.trim()
            if (text.isEmpty()) continue

            val prev = result.lastOrNull()
            if (prev == null) {
                result.add(cue.copy(text = text))
                continue
            }

            val isClose = (cue.startMs - prev.endMs) <= 1200L
            if (prev.text == text && isClose) {
                result[result.lastIndex] = prev.copy(endMs = maxOf(prev.endMs, cue.endMs))
                continue
            }

            if (isClose && text.startsWith(prev.text) && text.length > prev.text.length) {
                val added = text.removePrefix(prev.text).trim()
                if (added.isNotEmpty()) result.add(CaptionCue(cue.startMs, cue.endMs, added))
                continue
            }

            if (isClose && prev.text.startsWith(text)) {
                result[result.lastIndex] = prev.copy(endMs = maxOf(prev.endMs, cue.endMs))
                continue
            }

            if (isClose) {
                val prevWords = prev.text.split(MULTI_SPACE_REGEX)
                val currWords = text.split(MULTI_SPACE_REGEX)
                val maxOverlap = minOf(prevWords.size, currWords.size)
                var overlap = 0
                for (size in maxOverlap downTo 2) {
                    val suffix = prevWords.takeLast(size).joinToString(" ").lowercase()
                    val prefix = currWords.take(size).joinToString(" ").lowercase()
                    if (suffix == prefix) {
                        overlap = size
                        break
                    }
                }
                if (overlap > 0) {
                    val remaining = currWords.drop(overlap).joinToString(" ").trim()
                    if (remaining.isEmpty()) {
                        result[result.lastIndex] = prev.copy(endMs = maxOf(prev.endMs, cue.endMs))
                        continue
                    }
                    result.add(CaptionCue(cue.startMs, cue.endMs, remaining))
                    continue
                }
            }

            result.add(cue.copy(text = text))
        }
        return result
    }

    fun convertToCleanLrc(rawCaptions: String, title: String? = null, artist: String? = null): String? {
        val cues = deduplicateRollingCues(parseCaptions(rawCaptions))
        if (cues.isEmpty()) return null

        val header = mutableListOf<String>()
        if (!title.isNullOrBlank()) header.add("[ti:$title]")
        if (!artist.isNullOrBlank()) header.add("[ar:$artist]")
        header.add("[by:RASID · MIRVA]")

        val body = cues.map { "${formatMsToLrc(it.startMs)} ${it.text}" }
        return (header + body).joinToString("\n")
    }

    fun convertToCleanSrt(rawCaptions: String): String? {
        val cues = deduplicateRollingCues(parseCaptions(rawCaptions))
        if (cues.isEmpty()) return null
        return cues.mapIndexed { idx, cue ->
            "${idx + 1}\n${formatMsToSrt(cue.startMs)} --> ${formatMsToSrt(cue.endMs)}\n${cue.text}"
        }.joinToString("\n\n")
    }

    /**
     * Dual-Write helper: writes a sidecar `.lrc` file matching `audioFile` base name.
     * Skips creation cleanly when `rawCaptions` contains no cues.
     */
    fun writeSidecarLrc(audioFile: File, rawCaptions: String, title: String?, artist: String?): File? {
        val lrc = convertToCleanLrc(rawCaptions, title, artist) ?: return null
        val sidecar = File(audioFile.parentFile, "${audioFile.nameWithoutExtension}.lrc")
        sidecar.writeText(lrc, Charsets.UTF_8)
        return sidecar
    }

    /**
     * Generates FFmpeg metadata flags to embed lyrics alongside title/artist metadata:
     * - MP3: `lyrics` maps to ID3v2 `USLT` (and note: use jaudiotagger/mp3agic in Antigravity
     *   if synchronized `SYLT` frames are also required by MADA).
     * - M4A / MP4: `lyrics` maps to `©lyr` atom.
     * - OPUS / OGG: `LYRICS` Vorbis comment.
     */
    fun buildFfmpegLyricsMetadataArgs(
        container: String,
        lrcText: String,
        title: String?,
        artist: String?
    ): List<String> {
        val args = mutableListOf<String>()
        if (!title.isNullOrBlank()) {
            args.add("-metadata"); args.add("title=$title")
        }
        if (!artist.isNullOrBlank()) {
            args.add("-metadata"); args.add("artist=$artist")
        }
        val tagKey = when (container.lowercase()) {
            "opus", "ogg" -> "LYRICS"
            else -> "lyrics" // FFmpeg maps to USLT (mp3) and ©lyr (m4a/mp4)
        }
        args.add("-metadata")
        args.add("$tagKey=$lrcText")
        return args
    }
}
