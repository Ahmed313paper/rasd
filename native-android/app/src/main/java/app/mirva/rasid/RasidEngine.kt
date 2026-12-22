package app.mirva.rasid

import android.content.Context
import android.util.Log
import com.getcapacitor.JSObject
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * Thread-safe singleton managing youtubedl-android + FFmpeg initialization
 * and runtime error diagnostics under log tag RASID_DL.
 */
object RasidEngine {
    const val TAG = "RASID_DL"

    private val initLock = Any()
    private val bgScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    @Volatile
    var activePlugin: RasidNativePlugin? = null

    @Volatile
    var ytDlpInitOk: Boolean = false
        private set

    @Volatile
    var ytDlpInitError: String? = null
        private set

    @Volatile
    var ytDlpVersion: String = "unknown"
        private set

    @Volatile
    var ffmpegInitOk: Boolean = false
        private set

    @Volatile
    var ffmpegInitError: String? = null
        private set

    @Volatile
    var lastError: String? = null
        private set

    @Volatile
    var lastOperation: String? = null
        private set

    fun ensureInitializedAsync(context: Context) {
        val appCtx = context.applicationContext
        bgScope.launch {
            ensureInitialized(appCtx)
        }
    }

    fun ensureInitialized(context: Context): Boolean {
        if (ytDlpInitOk && ffmpegInitOk) return true
        synchronized(initLock) {
            val appCtx = context.applicationContext
            if (!ytDlpInitOk) {
                try {
                    YoutubeDL.getInstance().init(appCtx)
                    ytDlpInitOk = true
                    ytDlpInitError = null
                    ytDlpVersion = try {
                        YoutubeDL.getInstance().version(appCtx) ?: "installed"
                    } catch (_: Exception) {
                        "installed"
                    }
                    Log.i(TAG, "YoutubeDL initialized OK (version=$ytDlpVersion)")
                } catch (e: Throwable) {
                    ytDlpInitOk = false
                    ytDlpInitError = formatError(e)
                    recordError("YoutubeDL.init", e)
                }
            }

            if (!ffmpegInitOk) {
                try {
                    FFmpeg.getInstance().init(appCtx)
                    ffmpegInitOk = true
                    ffmpegInitError = null
                    Log.i(TAG, "FFmpeg initialized OK")
                } catch (e: Throwable) {
                    ffmpegInitOk = false
                    ffmpegInitError = formatError(e)
                    recordError("FFmpeg.init", e)
                }
            }
        }
        return ytDlpInitOk
    }

    fun refreshVersion(context: Context): String {
        return try {
            val v = YoutubeDL.getInstance().version(context.applicationContext)
            if (!v.isNullOrBlank()) {
                ytDlpVersion = v
            }
            ytDlpVersion
        } catch (_: Throwable) {
            ytDlpVersion
        }
    }

    fun recordError(operation: String, error: Throwable, extraStderr: String? = null): String {
        val formatted = formatError(error, extraStderr)
        lastOperation = operation
        lastError = formatted
        Log.e(TAG, "[$operation] $formatted", error)
        return formatted
    }

    fun recordErrorMessage(operation: String, message: String): String {
        lastOperation = operation
        lastError = message
        Log.e(TAG, "[$operation] $message")
        return message
    }

    fun formatError(error: Throwable, extraStderr: String? = null): String {
        val cls = error.javaClass.simpleName
        val rawMsg = (error.message ?: "").trim()
        val lines = rawMsg.lines().map { it.trim() }.filter { it.isNotEmpty() }
        val lastLine = lines.lastOrNull() ?: "Unknown error"
        val stderrLine = extraStderr?.lines()?.map { it.trim() }?.lastOrNull { it.isNotEmpty() }
        return buildString {
            append(cls)
            append(": ")
            append(lastLine)
            if (!stderrLine.isNullOrEmpty() && !lastLine.contains(stderrLine)) {
                append(" | stderr: ")
                append(stderrLine)
            }
        }.take(420)
    }

    fun getDiagnosticsJson(context: Context): JSObject {
        ensureInitialized(context)
        return JSObject().apply {
            put("ytDlpInitOk", ytDlpInitOk)
            put("ytDlpInitError", ytDlpInitError)
            put("ytDlpVersion", ytDlpVersion)
            put("ffmpegInitOk", ffmpegInitOk)
            put("ffmpegInitError", ffmpegInitError)
            put("lastError", lastError)
            put("lastOperation", lastOperation)
        }
    }
}
