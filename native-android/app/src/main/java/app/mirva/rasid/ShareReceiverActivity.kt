package app.mirva.rasid

import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.net.Uri
import android.os.Bundle
import com.getcapacitor.BridgeActivity

/**
 * Translucent, lightweight singleTask Share Receiver Activity.
 * Handles Intent.ACTION_SEND (text/plain) from YouTube, Instagram, Facebook, Chrome, etc.
 *
 * Loads the Capacitor WebView directly at `?mode=share` so the 1.5s SplashScreen is
 * bypassed immediately and ONLY the Floating Share Bottom Sheet overlays the originating app.
 * Calls finish() cleanly when dismissed or after starting background download so no black
 * screen remains behind.
 */
class ShareReceiverActivity : BridgeActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        window.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
        registerPlugin(RasidNativePlugin::class.java)
        super.onCreate(savedInstanceState)

        handleShareIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleShareIntent(intent)
    }

    private fun handleShareIntent(intent: Intent?) {
        val rawShared = intent?.takeIf { it.action == Intent.ACTION_SEND }
            ?.getStringExtra(Intent.EXTRA_TEXT)

        val cleanUrl = rawShared?.let { RasidUrlSanitizer.extractAndSanitize(it) }
        if (cleanUrl == null) {
            finish()
            return
        }

        // Buffer sanitized URL for immediate pickup by JS ShareSheet
        MainActivity.pendingShareUrl = cleanUrl

        // Keep WebView background transparent so the originating app shows beneath the sheet
        bridge?.webView?.setBackgroundColor(Color.TRANSPARENT)

        // Load directly at ?mode=share to skip SplashScreen.tsx
        val encoded = Uri.encode(cleanUrl)
        val startUrl = "https://localhost/?mode=share&share=$encoded"
        bridge?.webView?.loadUrl(startUrl)
    }

    /**
     * Dismiss overlay cleanly without leaving a black activity task behind.
     */
    fun closeOverlay() {
        runOnUiThread {
            finishAndRemoveTask()
        }
    }
}
