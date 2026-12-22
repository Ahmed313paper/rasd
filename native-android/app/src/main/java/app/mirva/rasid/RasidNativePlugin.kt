package app.mirva.rasid

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.StatFs
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.util.Log
import androidx.activity.result.ActivityResult
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import com.yausername.youtubedl_android.mapper.VideoFormat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.io.File

/**
 * Capacitor Plugin bridge matching src/native/rasidBridge.ts method-for-method.
 * Uses real youtubedl-android getInfo/updateYoutubeDL with zero silent fallbacks.
 */
@CapacitorPlugin(name = "RasidNative")
class RasidNativePlugin : Plugin() {

    private val pluginScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var lastProgressEmitMs: Long = 0L
    private var lastProgressPct: Double = -1.0

    override fun load() {
        super.load()
        RasidEngine.activePlugin = this
        RasidEngine.ensureInitializedAsync(context.applicationContext)
    }

    @PluginMethod
    fun getDiagnostics(call: PluginCall) {
        pluginScope.launch {
            val diag = RasidEngine.getDiagnosticsJson(context.applicationContext)
            call.resolve(diag)
        }
    }

    @PluginMethod
    fun analyzeUrl(call: PluginCall) {
        val rawUrl = call.getString("url").orEmpty()
        val cleanUrl = RasidUrlSanitizer.extractAndSanitize(rawUrl)
        if (cleanUrl == null) {
            call.reject("Invalid URL")
            return
        }

        pluginScope.launch {
            if (!RasidEngine.ensureInitialized(context.applicationContext)) {
                val err = RasidEngine.ytDlpInitError ?: "YoutubeDL engine failed to initialize"
                call.reject(err)
                return@launch
            }

            try {
                val request = YoutubeDLRequest(cleanUrl).apply {
                    addOption("--no-playlist")
                    if (cleanUrl.contains("youtube.com", ignoreCase = true) ||
                        cleanUrl.contains("youtu.be", ignoreCase = true)
                    ) {
                        addOption("--extractor-args", "youtube:player_client=android,web")
                    }
                }

                val info = YoutubeDL.getInstance().getInfo(request)
                val formatsArray = buildFormatsJson(info.formats)
                if (formatsArray.length() == 0) {
                    val msg = RasidEngine.recordErrorMessage(
                        "analyzeUrl",
                        "No downloadable formats returned by yt-dlp for $cleanUrl"
                    )
                    call.reject(msg)
                    return@launch
                }

                val result = JSObject().apply {
                    put("sourceUrl", rawUrl)
                    put("cleanUrl", cleanUrl)
                    put("videoId", info.id ?: "")
                    put("title", info.title ?: cleanUrl)
                    put("channel", info.uploader ?: info.extractor ?: "")
                    put("durationSec", info.duration)
                    put("thumbnail", info.thumbnail ?: "")
                    put("mediaType", if (cleanUrl.contains("instagram.com/reel", true)) "reel" else "video")
                    put("formats", formatsArray)
                }
                call.resolve(result)
            } catch (e: Throwable) {
                val err = RasidEngine.recordError("analyzeUrl", e)
                call.reject(err)
            }
        }
    }

    private fun buildFormatsJson(rawFormats: List<VideoFormat>?): JSArray {
        val out = JSArray()
        if (rawFormats.isNullOrEmpty()) return out

        // Estimate best audio size to add to video-only streams
        val bestAudioBytes = rawFormats
            .filter { (it.vcodec == null || it.vcodec == "none") && it.acodec != null && it.acodec != "none" }
            .mapNotNull { formatSizeBytes(it).takeIf { sz -> sz > 0L } }
            .maxOrNull() ?: 0L

        // 1. Video formats grouped by height (descending), preferring H.264/MP4
        val videoByHeight = linkedMapOf<Int, VideoFormat>()
        rawFormats
            .filter { it.height > 0 && it.vcodec != null && it.vcodec != "none" }
            .sortedWith(
                compareByDescending<VideoFormat> { it.height }
                    .thenByDescending { (it.vcodec ?: "").startsWith("avc1") }
                    .thenByDescending { it.ext == "mp4" }
                    .thenByDescending { formatSizeBytes(it) }
            )
            .forEach { fmt ->
                if (!videoByHeight.containsKey(fmt.height)) {
                    videoByHeight[fmt.height] = fmt
                }
            }

        var firstVideo = true
        for ((height, fmt) in videoByHeight.entries.take(6)) {
            val isH264 = (fmt.vcodec ?: "").startsWith("avc1") || fmt.ext == "mp4"
            val rawSize = formatSizeBytes(fmt)
            val hasAudio = fmt.acodec != null && fmt.acodec != "none"
            val estBytes = if (rawSize > 0L && !hasAudio) rawSize + bestAudioBytes else rawSize
            val container = if (fmt.ext == "mkv" || fmt.ext == "webm") "mp4" else (fmt.ext ?: "mp4")
            val formatSelector = if (hasAudio) {
                fmt.formatId ?: "best[height<=$height]"
            } else {
                "${fmt.formatId}+bestaudio[ext=m4a]/bestvideo[height<=$height]+bestaudio/best[height<=$height]"
            }

            out.put(JSObject().apply {
                put("id", formatSelector)
                put("label", "${height}p ${container.uppercase()}${if (isH264) " (H.264)" else ""}")
                if (isH264) put("badge", "Editor-Safe")
                put("kind", "video")
                put("resolution", "${height}p")
                put("fps", fmt.fps)
                put("codec", fmt.vcodec ?: "avc1")
                put("container", container)
                put("estimatedBytes", estBytes)
                put("recommended", firstVideo || height == 1080)
                put("editorSafeCompatible", isH264)
            })
            firstVideo = false
        }

        // 2. Audio-only formats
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
            val abrLabel = if (fmt.abr > 0) "${fmt.abr} kbps" else "Best"
            out.put(JSObject().apply {
                put("id", fmt.formatId ?: "bestaudio")
                put("label", "Audio ${container.uppercase()} ($abrLabel)")
                put("kind", "audio")
                put("bitrate", abrLabel)
                put("codec", fmt.acodec ?: "aac")
                put("container", container)
                put("estimatedBytes", formatSizeBytes(fmt))
                put("recommended", firstAudio)
            })
            firstAudio = false
        }

        return out
    }

    private fun formatSizeBytes(fmt: VideoFormat): Long {
        if (fmt.fileSize > 0L) return fmt.fileSize
        if (fmt.fileSizeApproximate > 0L) return fmt.fileSizeApproximate
        return 0L
    }

    @PluginMethod
    fun startDownload(call: PluginCall) {
        val requestJson = call.data.toString()
        val intent = Intent(context, RasidDownloadService::class.java).apply {
            action = RasidDownloadService.ACTION_START
            putExtra(RasidDownloadService.EXTRA_REQUEST_JSON, requestJson)
        }
        try {
            ContextCompat.startForegroundService(context, intent)
            call.resolve(JSObject().put("started", true))
        } catch (e: Throwable) {
            val err = RasidEngine.recordError("startDownload", e)
            call.reject(err)
        }
    }

    @PluginMethod
    fun pauseDownload(call: PluginCall) {
        val id = call.getString("id") ?: return call.reject("Missing id")
        val intent = Intent(context, RasidDownloadService::class.java).apply {
            action = RasidDownloadService.ACTION_PAUSE
            putExtra(RasidDownloadService.EXTRA_ITEM_ID, id)
        }
        context.startService(intent)
        call.resolve()
    }

    @PluginMethod
    fun resumeDownload(call: PluginCall) {
        val id = call.getString("id") ?: return call.reject("Missing id")
        val intent = Intent(context, RasidDownloadService::class.java).apply {
            action = RasidDownloadService.ACTION_RESUME
            putExtra(RasidDownloadService.EXTRA_ITEM_ID, id)
        }
        ContextCompat.startForegroundService(context, intent)
        call.resolve()
    }

    @PluginMethod
    fun cancelDownload(call: PluginCall) {
        val id = call.getString("id") ?: return call.reject("Missing id")
        val intent = Intent(context, RasidDownloadService::class.java).apply {
            action = RasidDownloadService.ACTION_CANCEL
            putExtra(RasidDownloadService.EXTRA_ITEM_ID, id)
        }
        context.startService(intent)
        call.resolve()
    }

    @PluginMethod
    fun deleteFiles(call: PluginCall) {
        val paths = call.getArray("paths")?.toList<String>().orEmpty()
        val permanent = call.getBoolean("permanent") ?: false
        val trashDir = File(context.filesDir, "rasid_trash").apply { mkdirs() }

        paths.forEach { path ->
            val target = File(path)
            if (target.exists()) {
                if (permanent) {
                    target.deleteRecursively()
                } else {
                    target.renameTo(File(trashDir, target.name))
                }
                scanMediaPaths(listOf(path))
            }
        }
        call.resolve(JSObject().put("ok", true))
    }

    @PluginMethod
    fun restoreFiles(call: PluginCall) {
        val targetPath = call.getString("targetPath") ?: return call.reject("Missing targetPath")
        val fileName = call.getString("fileName") ?: return call.reject("Missing fileName")
        val src = File(File(context.filesDir, "rasid_trash"), fileName)
        val dst = File(targetPath).apply { parentFile?.mkdirs() }

        if (src.exists()) {
            src.renameTo(dst)
            scanMediaPaths(listOf(dst.absolutePath))
        }
        call.resolve(JSObject().put("restored", dst.exists()))
    }

    @PluginMethod
    fun pickDownloadDirectory(call: PluginCall) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
        startActivityForResult(call, intent, "handleDirectoryPicked")
    }

    @ActivityCallback
    private fun handleDirectoryPicked(call: PluginCall, result: ActivityResult) {
        val uri = result.data?.data
        if (result.resultCode == Activity.RESULT_OK && uri != null) {
            call.resolve(JSObject().put("path", uri.toString()))
        } else {
            call.resolve(JSObject().put("path", null))
        }
    }

    @PluginMethod
    fun getStorageStats(call: PluginCall) {
        val stat = StatFs(Environment.getExternalStorageDirectory().absolutePath)
        val freeBytes = stat.availableBlocksLong * stat.blockSizeLong
        val tempDir = File(context.cacheDir, "rasid_parts")
        val partFiles = tempDir.listFiles()?.filter { it.extension == "part" }.orEmpty()

        call.resolve(JSObject().apply {
            put("freeDeviceBytes", freeBytes)
            put("tempPartsCount", partFiles.size)
            put("tempPartsBytes", partFiles.sumOf { it.length() })
            put("engineVersion", RasidEngine.ytDlpVersion)
        })
    }

    @PluginMethod
    fun cleanTempParts(call: PluginCall) {
        val tempDir = File(context.cacheDir, "rasid_parts")
        var removedCount = 0
        var freedBytes = 0L

        tempDir.listFiles()?.filter { it.extension == "part" }?.forEach { f ->
            freedBytes += f.length()
            if (f.delete()) removedCount++
        }
        call.resolve(JSObject().apply {
            put("removedCount", removedCount)
            put("freedBytes", freedBytes)
        })
    }

    @PluginMethod
    fun updateYtDlpEngine(call: PluginCall) {
        pluginScope.launch {
            if (!RasidEngine.ensureInitialized(context.applicationContext)) {
                call.reject(RasidEngine.ytDlpInitError ?: "YoutubeDL init failed")
                return@launch
            }
            try {
                val status = YoutubeDL.getInstance().updateYoutubeDL(context.applicationContext)
                val newVersion = RasidEngine.refreshVersion(context.applicationContext)
                Log.i(RasidEngine.TAG, "updateYoutubeDL status=$status version=$newVersion")
                call.resolve(JSObject().apply {
                    put("started", true)
                    put("updated", status == YoutubeDL.UpdateStatus.DONE)
                    put("status", status?.name ?: "UNKNOWN")
                    put("version", newVersion)
                })
            } catch (e: Throwable) {
                val err = RasidEngine.recordError("updateYtDlpEngine", e)
                call.reject(err)
            }
        }
    }

    @PluginMethod
    fun openInMada(call: PluginCall) {
        val filePath = call.getString("filePath") ?: return call.reject("Missing filePath")
        val file = File(filePath)
        if (!file.exists()) {
            call.reject("File not found: $filePath")
            return
        }

        try {
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
            val viewIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, resolveMimeType(file.extension))
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }

            val madaPackage = "app.mirva.mada"
            val hasMada = context.packageManager.getLaunchIntentForPackage(madaPackage) != null
            val launchIntent = if (hasMada) {
                viewIntent.setPackage(madaPackage)
            } else {
                Intent.createChooser(viewIntent, "Open with")
            }

            launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(launchIntent)
            call.resolve(JSObject().put("opened", true))
        } catch (e: Exception) {
            call.reject("No app found to open file: ${e.message}")
        }
    }

    @PluginMethod
    fun openExternalUrl(call: PluginCall) {
        val url = call.getString("url")?.trim()
        if (url.isNullOrEmpty()) {
            call.reject("Missing url")
            return
        }
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            call.resolve(JSObject().put("opened", true))
        } catch (e: Exception) {
            call.reject("Unable to open URL: ${e.message}")
        }
    }

    @PluginMethod
    fun readClipboardText(call: PluginCall) {
        val runRead = {
            try {
                val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                val clip = clipboard?.primaryClip
                val text = if (clip != null && clip.itemCount > 0) {
                    clip.getItemAt(0)?.coerceToText(context)?.toString()?.trim()
                } else {
                    null
                }
                call.resolve(JSObject().put("text", text))
            } catch (e: Exception) {
                Log.w(RasidEngine.TAG, "readClipboardText failed: ${e.message}")
                call.resolve(JSObject().put("text", null))
            }
        }
        if (activity != null) {
            activity.runOnUiThread(runRead)
        } else {
            runRead()
        }
    }

    @PluginMethod
    fun writeClipboardText(call: PluginCall) {
        val text = call.getString("text") ?: ""
        val runWrite = {
            try {
                val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                clipboard?.setPrimaryClip(ClipData.newPlainText("RASID", text))
                call.resolve(JSObject().put("copied", true))
            } catch (e: Exception) {
                call.reject("Clipboard write failed: ${e.message}")
            }
        }
        if (activity != null) {
            activity.runOnUiThread(runWrite)
        } else {
            runWrite()
        }
    }

    @PluginMethod
    fun openCookiesLogin(call: PluginCall) {
        val platform = call.getString("platform") ?: "instagram"
        val intent = Intent(context, CookiesLoginActivity::class.java).apply {
            putExtra(CookiesLoginActivity.EXTRA_PLATFORM, platform)
        }
        startActivityForResult(call, intent, "handleCookiesResult")
    }

    @ActivityCallback
    private fun handleCookiesResult(call: PluginCall, result: ActivityResult) {
        if (result.resultCode == Activity.RESULT_OK) {
            val platform = result.data?.getStringExtra(CookiesLoginActivity.EXTRA_PLATFORM) ?: "instagram"
            val count = result.data?.getIntExtra(CookiesLoginActivity.EXTRA_COOKIE_COUNT, 0) ?: 0
            call.resolve(JSObject().apply {
                put("platform", platform)
                put("connected", count > 0)
            })
        } else {
            call.resolve(JSObject().put("connected", false))
        }
    }

    @PluginMethod
    fun consumePendingShareUrl(call: PluginCall) {
        val url = MainActivity.consumePendingShareUrl()
        call.resolve(JSObject().put("url", url))
    }

    @PluginMethod
    fun markUiReady(call: PluginCall) {
        activity?.runOnUiThread {
            (activity as? MainActivity)?.markUiReadyFromJs()
        }
        call.resolve()
    }

    @PluginMethod
    fun setSystemBarsTheme(call: PluginCall) {
        val theme = call.getString("theme") ?: "oled"
        activity?.runOnUiThread {
            (activity as? MainActivity)?.applySystemBarsTheme(theme)
        }
        call.resolve()
    }

    @PluginMethod
    fun triggerHaptic(call: PluginCall) {
        val durationMs = (call.getInt("durationMs") ?: 18).toLong().coerceIn(8L, 40L)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val manager = context.getSystemService(VibratorManager::class.java)
            manager?.defaultVibrator?.vibrate(
                VibrationEffect.createOneShot(durationMs, VibrationEffect.DEFAULT_AMPLITUDE)
            )
        } else {
            @Suppress("DEPRECATION")
            val vibrator = context.getSystemService(Vibrator::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator?.vibrate(
                    VibrationEffect.createOneShot(durationMs, VibrationEffect.DEFAULT_AMPLITUDE)
                )
            }
        }
        call.resolve()
    }

    @PluginMethod
    fun exportJsonBackup(call: PluginCall) {
        val filename = call.getString("filename") ?: "rasid-settings-v1.json"
        val content = call.getString("content") ?: return call.reject("Missing content")

        val outFile = File(context.cacheDir, filename).apply { writeText(content, Charsets.UTF_8) }
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", outFile)
        val shareIntent = Intent(Intent.ACTION_SEND).apply {
            type = "application/json"
            putExtra(Intent.EXTRA_STREAM, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        context.startActivity(Intent.createChooser(shareIntent, filename).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        call.resolve(JSObject().put("exported", true))
    }

    @PluginMethod
    fun importJsonBackup(call: PluginCall) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "application/json"
        }
        startActivityForResult(call, intent, "handleImportJsonResult")
    }

    @ActivityCallback
    private fun handleImportJsonResult(call: PluginCall, result: ActivityResult) {
        val uri = result.data?.data
        if (result.resultCode == Activity.RESULT_OK && uri != null) {
            val content = context.contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() }
            call.resolve(JSObject().put("content", content))
        } else {
            call.resolve(JSObject().put("content", null))
        }
    }

    fun emitHardwareBackPressed() {
        notifyListeners("hardwareBackPressed", JSObject())
    }

    fun emitShareUrlReceived(url: String) {
        notifyListeners("shareUrlReceived", JSObject().put("url", url))
    }

    /**
     * Throttles progress events to JS (>= 300ms OR >= 0.5% delta OR terminal state).
     */
    fun emitThrottledProgress(payload: JSObject) {
        val now = System.currentTimeMillis()
        val status = payload.getString("status").orEmpty()
        val pct = payload.optDouble("progress", 0.0)
        val isTerminal = status == "completed" || status == "failed" || status == "paused" || status == "muxing"

        if (!isTerminal && (now - lastProgressEmitMs) < 300L && kotlin.math.abs(pct - lastProgressPct) < 0.5) {
            return
        }
        lastProgressEmitMs = now
        lastProgressPct = pct
        notifyListeners("downloadProgress", payload)
    }

    private fun scanMediaPaths(paths: List<String>) {
        MediaScannerConnection.scanFile(context, paths.toTypedArray(), null, null)
    }

    private fun resolveMimeType(ext: String): String = when (ext.lowercase()) {
        "mp3" -> "audio/mpeg"
        "m4a" -> "audio/mp4"
        "opus", "ogg" -> "audio/ogg"
        "mp4" -> "video/mp4"
        "mkv" -> "video/x-matroska"
        "jpg", "jpeg" -> "image/jpeg"
        "png" -> "image/png"
        else -> "*/*"
    }
}
