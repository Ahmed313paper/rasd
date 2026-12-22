package app.mirva.rasid

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import java.io.File

/**
 * Optional on-demand local WebView Activity launched strictly from:
 * Settings -> Download & Quality -> Local Private Sessions (Cookies).
 *
 * There is NO persistent embedded browser inside the Home tab.
 * After the user signs in locally to Instagram or Facebook, cookies are exported in
 * Netscape cookie format to app-private storage (filesDir/cookies_<platform>.txt)
 * and this Activity closes immediately.
 */
class CookiesLoginActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private var platform: String = "instagram"

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        platform = intent.getStringExtra(EXTRA_PLATFORM) ?: "instagram"
        val loginUrl = if (platform == "facebook") {
            "https://m.facebook.com/login/"
        } else {
            "https://www.instagram.com/accounts/login/"
        }

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#141210"))
        }

        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(32, 48, 32, 24)
            setBackgroundColor(Color.parseColor("#1E1B17"))
        }

        val title = TextView(this).apply {
            text = "RASID · ${platform.replaceFirstChar { it.uppercase() }}"
            setTextColor(Color.parseColor("#FAF6F0"))
            textSize = 16f
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }

        val saveBtn = Button(this).apply {
            text = "Save Cookies"
            setBackgroundColor(Color.parseColor("#E5BC8A"))
            setTextColor(Color.parseColor("#1A140F"))
            setOnClickListener {
                exportNetscapeCookies(platform)
            }
        }

        topBar.addView(title)
        topBar.addView(saveBtn)

        webView = WebView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?
                ): Boolean = false
            }
            loadUrl(loginUrl)
        }

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)

        root.addView(topBar)
        root.addView(webView)
        setContentView(root)
    }

    private fun exportNetscapeCookies(targetPlatform: String) {
        val cookieManager = CookieManager.getInstance()
        cookieManager.flush()

        val domain = if (targetPlatform == "facebook") "https://www.facebook.com" else "https://www.instagram.com"
        val cookieHost = if (targetPlatform == "facebook") ".facebook.com" else ".instagram.com"
        val rawCookies = cookieManager.getCookie(domain).orEmpty()

        val outFile = getCookieFile(this, targetPlatform)
        val lines = mutableListOf("# Netscape HTTP Cookie File")
        val expiry = (System.currentTimeMillis() / 1000L) + (30L * 24L * 3600L)

        rawCookies.split(";").forEach { pair ->
            val idx = pair.indexOf('=')
            if (idx > 0) {
                val name = pair.substring(0, idx).trim()
                val value = pair.substring(idx + 1).trim()
                if (name.isNotEmpty() && value.isNotEmpty()) {
                    lines.add("$cookieHost\tTRUE\t/\tTRUE\t$expiry\t$name\t$value")
                }
            }
        }

        outFile.writeText(lines.joinToString("\n"))

        val result = Intent().apply {
            putExtra(EXTRA_PLATFORM, targetPlatform)
            putExtra(EXTRA_COOKIE_PATH, outFile.absolutePath)
            putExtra(EXTRA_COOKIE_COUNT, (lines.size - 1).coerceAtLeast(0))
        }
        setResult(Activity.RESULT_OK, result)
        finish()
    }

    override fun onDestroy() {
        if (::webView.isInitialized) {
            webView.destroy()
        }
        super.onDestroy()
    }

    companion object {
        const val EXTRA_PLATFORM = "platform"
        const val EXTRA_COOKIE_PATH = "cookie_path"
        const val EXTRA_COOKIE_COUNT = "cookie_count"

        fun getCookieFile(context: android.content.Context, platform: String): File {
            return File(context.filesDir, "cookies_${platform.lowercase()}.txt")
        }
    }
}
