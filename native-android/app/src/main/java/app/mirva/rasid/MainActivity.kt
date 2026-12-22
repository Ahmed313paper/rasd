package app.mirva.rasid

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.webkit.WebChromeClient
import androidx.activity.OnBackPressedCallback
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.getcapacitor.BridgeActivity

/**
 * Main Capacitor BridgeActivity for راصد — RASID.
 *
 * Implements:
 * - Hardware back interception via OnBackPressedCallback forwarded to JS useBackGuard()
 *   with double-back 2000ms exit fallback using finishAffinity() (A.M.K #1).
 * - Safe buffering of incoming share URLs in both onCreate and onNewIntent until JS
 *   signals markUiReady() (A.M.K #8).
 * - WebChromeClient.getDefaultVideoPoster() returning a 1x1 pure black Bitmap (A.M.K #6).
 * - Edge-to-edge safe system bar icon contrast via WindowInsetsControllerCompat (A.M.K #2).
 */
class MainActivity : BridgeActivity() {

    private var uiReady: Boolean = false
    private var lastBackPressedMs: Long = 0L

    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(RasidNativePlugin::class.java)
        super.onCreate(savedInstanceState)

        // Edge-to-edge with OLED dark default before JS paints theme
        WindowCompat.setDecorFitsSystemWindows(window, false)
        applySystemBarsTheme("oled")

        // Eliminate gray video poster flash in WebView (A.M.K #6)
        bridge?.webView?.webChromeClient = object : WebChromeClient() {
            override fun getDefaultVideoPoster(): Bitmap {
                return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888).apply {
                    eraseColor(Color.BLACK)
                }
            }
        }

        // Intercept hardware back & gesture back strictly through OnBackPressedCallback (A.M.K #1)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val plugin = getRasidPlugin()
                if (plugin != null && uiReady) {
                    plugin.emitHardwareBackPressed()
                } else {
                    handleDoubleBackExit()
                }
            }
        })

        bufferIncomingIntent(intent)
        requestNotificationPermissionIfNeeded()
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                ActivityCompat.requestPermissions(
                    this,
                    arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                    REQ_POST_NOTIFICATIONS
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        bufferIncomingIntent(intent)
        requestNotificationPermissionIfNeeded()
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                ActivityCompat.requestPermissions(
                    this,
                    arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                    REQ_POST_NOTIFICATIONS
                )
            }
        }
    }

    private fun bufferIncomingIntent(intent: Intent?) {
        if (intent == null) return
        val sharedText = when (intent.action) {
            Intent.ACTION_SEND -> intent.getStringExtra(Intent.EXTRA_TEXT)
            Intent.ACTION_VIEW -> intent.dataString
            else -> null
        } ?: return

        val cleanUrl = RasidUrlSanitizer.extractAndSanitize(sharedText) ?: return
        pendingShareUrl = cleanUrl

        if (uiReady) {
            getRasidPlugin()?.emitShareUrlReceived(cleanUrl)
        }
    }

    fun markUiReadyFromJs() {
        uiReady = true
        pendingShareUrl?.let { buffered ->
            getRasidPlugin()?.emitShareUrlReceived(buffered)
        }
    }

    fun handleDoubleBackExit() {
        val now = System.currentTimeMillis()
        if (now - lastBackPressedMs <= DOUBLE_BACK_EXIT_WINDOW_MS) {
            lastBackPressedMs = 0L
            finishAffinity()
        } else {
            lastBackPressedMs = now
        }
    }

    fun applySystemBarsTheme(theme: String) {
        val isLight = theme.equals("light", ignoreCase = true)
        val barColor = when (theme.lowercase()) {
            "light" -> Color.parseColor("#FAF6F0")
            "dark" -> Color.parseColor("#141210")
            else -> Color.BLACK
        }
        window.statusBarColor = barColor
        window.navigationBarColor = barColor

        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.isAppearanceLightStatusBars = isLight
        controller.isAppearanceLightNavigationBars = isLight
    }

    private fun getRasidPlugin(): RasidNativePlugin? {
        return bridge?.getPlugin("RasidNative")?.instance as? RasidNativePlugin
    }

    companion object {
        private const val DOUBLE_BACK_EXIT_WINDOW_MS = 2000L
        private const val REQ_POST_NOTIFICATIONS = 9033

        @Volatile
        var pendingShareUrl: String? = null

        fun consumePendingShareUrl(): String? {
            val value = pendingShareUrl
            pendingShareUrl = null
            return value
        }
    }
}

/**
 * Lightweight Kotlin mirror of src/utils/linkSanitizer.ts for native Share Intents.
 */
object RasidUrlSanitizer {
    private val URL_REGEX = Regex("""https?://[^\s<>'"]+""", RegexOption.IGNORE_CASE)
    private val EXACT_TRACKERS = setOf(
        "si", "igsh", "igshid", "fbclid", "feature", "pp", "ref", "ref_src",
        "ref_url", "s", "t", "gclid", "mc_cid", "mc_eid", "yclid", "spm",
        "share_id", "sender_device", "sender_web_id"
    )

    fun extractAndSanitize(raw: String): String? {
        val candidate = URL_REGEX.find(raw.trim())?.value ?: return null
        return try {
            val uri = android.net.Uri.parse(candidate)
            if (uri.scheme != "http" && uri.scheme != "https") return null
            val host = uri.host?.lowercase().orEmpty()
            // Strip ALL query parameters for Instagram /reel/, /reels/, /p/, /tv/ URLs
            if (host.endsWith("instagram.com") || host == "instagr.am") {
                val segs = uri.pathSegments
                if (segs.size >= 2) {
                    val kind = segs[0].lowercase()
                    if (kind == "reel" || kind == "reels" || kind == "p" || kind == "tv") {
                        val canonicalKind = if (kind == "reels") "reel" else kind
                        return "https://www.instagram.com/$canonicalKind/${segs[1]}/"
                    }
                }
            }
            val builder = uri.buildUpon().clearQuery()
            for (name in uri.queryParameterNames) {
                val lower = name.lowercase()
                if (lower.startsWith("utm_") || lower.startsWith("fb_") || EXACT_TRACKERS.contains(lower)) {
                    continue
                }
                uri.getQueryParameters(name).forEach { value ->
                    builder.appendQueryParameter(name, value)
                }
            }
            builder.build().toString()
        } catch (_: Exception) {
            null
        }
    }
}
