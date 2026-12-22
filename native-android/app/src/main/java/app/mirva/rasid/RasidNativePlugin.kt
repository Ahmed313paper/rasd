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
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.json.JSONObject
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
        val bypassCache = call.getBoolean("bypassCache") ?: false
        if (RasidUrlSanitizer.extractAndSanitize(rawUrl) == null) {
            call.reject("Invalid URL")
            return
        }

        pluginScope.launch {
            try {
                val analyzed = RasidEngine.analyzeMedia(context.applicationContext, rawUrl, bypassCache)
                call.resolve(analyzed.toJsObject())
            } catch (e: Throwable) {
                val err = RasidEngine.recordError("analyzeUrl", e)
                call.reject(err)
            }
        }
    }

    @PluginMethod
    fun getNativeDownloads(call: PluginCall) {
        val arr = RasidDownloadStore.getAll(context.applicationContext)
        call.resolve(JSObject().put("itemsJson", arr.toString()))
    }

    @PluginMethod
    fun upsertNativeDownload(call: PluginCall) {
        val itemJson = call.getString("itemJson") ?: return call.reject("Missing itemJson")
        try {
            RasidDownloadStore.upsert(context.applicationContext, JSONObject(itemJson))
            call.resolve(JSObject().put("ok", true))
        } catch (e: Exception) {
            call.reject("Invalid itemJson: ${e.message}")
        }
    }

    @PluginMethod
    fun removeNativeDownloads(call: PluginCall) {
        val ids = call.getArray("ids")?.toList<String>().orEmpty().toSet()
        RasidDownloadStore.removeByIds(context.applicationContext, ids)
        call.resolve(JSObject().put("ok", true))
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
    fun isMadaInstalled(call: PluginCall) {
        val installed = context.packageManager.getLaunchIntentForPackage(MADA_PACKAGE) != null
        call.resolve(JSObject().apply {
            put("installed", installed)
            put("packageName", MADA_PACKAGE)
        })
    }

    @PluginMethod
    fun openInMada(call: PluginCall) {
        openLocalMediaInternal(call, forceTarget = call.getString("target") ?: "mada")
    }

    @PluginMethod
    fun openLocalMedia(call: PluginCall) {
        openLocalMediaInternal(call, forceTarget = call.getString("target") ?: "mada")
    }

    private fun openLocalMediaInternal(call: PluginCall, forceTarget: String) {
        val rawPath = call.getString("filePath")?.trim().orEmpty()
        if (rawPath.isBlank()) {
            call.resolve(JSObject().put("opened", false).put("missing", true).put("error", "الملف غير موجود في التخزين"))
            return
        }
        // Strict local-only guard: NEVER pass a remote http:// or https:// URL to MADA or system player
        if (rawPath.startsWith("http://", ignoreCase = true) || rawPath.startsWith("https://", ignoreCase = true)) {
            call.resolve(JSObject().put("opened", false).put("missing", true).put("error", "لا يمكن فتح رابط بعيد في المشغّل المحلي"))
            return
        }

        val file = File(rawPath)
        if (!file.exists() || file.length() <= 0L) {
            call.resolve(JSObject().put("opened", false).put("missing", true).put("error", "الملف غير موجود في التخزين"))
            return
        }

        try {
            val authority = "${context.packageName}.fileprovider"
            val mediaUri = FileProvider.getUriForFile(context, authority, file)
            val mimeType = resolveMimeType(file.extension)
            val title = call.getString("title")?.takeIf { it.isNotBlank() } ?: file.nameWithoutExtension
            val channel = call.getString("channel").orEmpty()
            val durationSec = call.getInt("durationSec") ?: 0
            val taskId = call.getString("taskId").orEmpty()

            val viewIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(mediaUri, mimeType)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                putExtra("source_app", "rasid")
                putExtra("title", title)
                putExtra(Intent.EXTRA_TITLE, title)
                if (channel.isNotBlank()) {
                    putExtra("channel", channel)
                    putExtra("artist", channel)
                }
                if (durationSec > 0) {
                    putExtra("duration", durationSec * 1000L)
                }
                if (taskId.isNotBlank()) {
                    putExtra("rasid_task_id", taskId)
                    val thumbFile = File(File(context.applicationContext.filesDir, "thumbnails"), "${taskId.replace(Regex("""[^a-zA-Z0-9._-]"""), "_").take(64)}.jpg")
                    if (thumbFile.exists() && thumbFile.length() > 0L) {
                        val thumbUri = FileProvider.getUriForFile(context, authority, thumbFile)
                        putExtra("thumbnail_uri", thumbUri.toString())
                    }
                }
            }

            // Attach sidecar .lrc or .srt subtitle/lyrics via ClipData so FLAG_GRANT_READ_URI_PERMISSION covers it
            val clipData = ClipData.newRawUri(title, mediaUri)
            val baseNoExt = file.absolutePath.substringBeforeLast('.')
            val lrcFile = File("$baseNoExt.lrc").takeIf { it.exists() && it.length() > 0L }
            val srtFile = File("$baseNoExt.srt").takeIf { it.exists() && it.length() > 0L }
            if (lrcFile != null) {
                val lrcUri = FileProvider.getUriForFile(context, authority, lrcFile)
                clipData.addItem(ClipData.Item(lrcUri))
                viewIntent.putExtra("lyrics_uri", lrcUri.toString())
            }
            if (srtFile != null) {
                val srtUri = FileProvider.getUriForFile(context, authority, srtFile)
                clipData.addItem(ClipData.Item(srtUri))
                viewIntent.putExtra("subtitle_uri", srtUri.toString())
            }
            viewIntent.clipData = clipData

            val hasMada = context.packageManager.getLaunchIntentForPackage(MADA_PACKAGE) != null
            val launchIntent = if (forceTarget == "mada" && hasMada) {
                viewIntent.setPackage(MADA_PACKAGE)
            } else {
                Intent.createChooser(viewIntent, title).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }

            context.startActivity(launchIntent)
            call.resolve(JSObject().apply {
                put("opened", true)
                put("usedMada", forceTarget == "mada" && hasMada)
                put("madaInstalled", hasMada)
            })
        } catch (e: Exception) {
            Log.w(RasidEngine.TAG, "openLocalMedia failed: ${e.message}")
            call.resolve(JSObject().put("opened", false).put("error", e.message ?: "تعذّر فتح الملف"))
        }
    }

    companion object {
        const val MADA_PACKAGE = "com.mirva.mada"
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
                val rawText = if (clip != null && clip.itemCount > 0) {
                    clip.getItemAt(0)?.coerceToText(context)?.toString()?.trim()
                } else {
                    null
                }
                val urlMatch = rawText?.let { Regex("""https?://[^\s<>'"]+""", RegexOption.IGNORE_CASE).find(it)?.value }
                call.resolve(JSObject().apply {
                    put("text", urlMatch ?: rawText)
                    put("rawText", rawText)
                })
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
        val platform = call.getString("platform") ?: "youtube"
        val intent = Intent(context, CookiesLoginActivity::class.java).apply {
            putExtra(CookiesLoginActivity.EXTRA_PLATFORM, platform)
        }
        startActivityForResult(call, intent, "handleCookiesResult")
    }

    @PluginMethod
    fun clearCookies(call: PluginCall) {
        val platform = call.getString("platform") ?: "youtube"
        val cleared = CookiesLoginActivity.clearCookies(context.applicationContext, platform)
        RasidEngine.clearAnalysisCache()
        call.resolve(JSObject().put("cleared", cleared).put("platform", platform))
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
