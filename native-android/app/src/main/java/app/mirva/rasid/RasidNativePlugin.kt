package app.mirva.rasid

import android.app.Activity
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
import androidx.activity.result.ActivityResult
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File

/**
 * Capacitor Plugin bridge matching src/native/rasidBridge.ts method-for-method.
 *
 * Key engineering invariants:
 * - Progress events throttled to >= 250-350ms or >= 0.5% delta (keeps WebView 60/120fps).
 * - Single crisp 18ms haptic pulse via VibrationEffect.createOneShot (A.M.K #5).
 * - MANAGE_EXTERNAL_STORAGE check/request once with direct File writes + silent
 *   MediaScannerConnection.scanFile refresh (A.M.K #7).
 * - Native JSON backup export/import via Android Intent/SAF (no <a download>).
 * - openInMada prefers MADA package if installed, otherwise falls back to system chooser.
 */
@CapacitorPlugin(name = "RasidNative")
class RasidNativePlugin : Plugin() {

    private var lastProgressEmitMs: Long = 0L
    private var lastProgressPct: Double = -1.0

    @PluginMethod
    fun analyzeUrl(call: PluginCall) {
        val rawUrl = call.getString("url").orEmpty()
        val cleanUrl = RasidUrlSanitizer.extractAndSanitize(rawUrl)
        if (cleanUrl == null) {
            call.reject("Invalid URL")
            return
        }

        // TODO(Antigravity): Invoke YoutubeDL.getInstance().getInfo(cleanUrl) on IO dispatcher
        // and InstagramCarouselExtractor for mixed photo+video Instagram /p/ posts.
        val result = JSObject().apply {
            put("sourceUrl", rawUrl)
            put("cleanUrl", cleanUrl)
        }
        call.resolve(result)
    }

    @PluginMethod
    fun startDownload(call: PluginCall) {
        ensureStoragePermissionOnce()
        val requestJson = call.data.toString()

        val intent = Intent(context, RasidDownloadService::class.java).apply {
            action = RasidDownloadService.ACTION_START
            putExtra(RasidDownloadService.EXTRA_REQUEST_JSON, requestJson)
        }
        ContextCompat.startForegroundService(context, intent)
        call.resolve(JSObject().put("started", true))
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
        val intent = Intent(context, RasidDownloadService::class.java).apply {
            action = RasidDownloadService.ACTION_UPDATE_ENGINE
        }
        ContextCompat.startForegroundService(context, intent)
        call.resolve(JSObject().put("started", true))
    }

    @PluginMethod
    fun openInMada(call: PluginCall) {
        val filePath = call.getString("filePath") ?: return call.reject("Missing filePath")
        val file = File(filePath)
        if (!file.exists()) {
            call.reject("File not found")
            return
        }

        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        val viewIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, resolveMimeType(file.extension))
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }

        // Prefer MADA package if installed in MIRVA ecosystem, otherwise system chooser
        val madaPackage = "app.mirva.mada"
        val hasMada = context.packageManager.getLaunchIntentForPackage(madaPackage) != null
        val launchIntent = if (hasMada) {
            viewIntent.setPackage(madaPackage)
        } else {
            Intent.createChooser(viewIntent, "Open with")
        }

        try {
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
        try {
            val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            val text = clipboard?.primaryClip?.takeIf { it.itemCount > 0 }
                ?.getItemAt(0)?.coerceToText(context)?.toString()?.trim()
            call.resolve(JSObject().put("text", text))
        } catch (e: Exception) {
            call.resolve(JSObject().put("text", null))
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

    private fun ensureStoragePermissionOnce() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && !Environment.isExternalStorageManager()) {
            val intent = Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION).apply {
                data = Uri.parse("package:${context.packageName}")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
        }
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
