package app.mirva.rasid

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import java.io.File

/**
 * On-demand local WebView login Activity for YouTube, Instagram, and Facebook.
 *
 * Exports authenticated session cookies in valid Netscape cookies.txt format
 * to app-private storage (filesDir/cookies/<platform>.txt) for use by:
 * 1. FastMetadataExtractor (HTTP Cookie header)
 * 2. RasidEngine yt-dlp fallback (--cookies)
 * 3. RasidDownloadService (--cookies)
 */
class CookiesLoginActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private var platform: String = "youtube"

    private fun dp(v: Int): Int = TypedValue.applyDimension(
        TypedValue.COMPLEX_UNIT_DIP,
        v.toFloat(),
        resources.displayMetrics
    ).toInt()

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        platform = (intent.getStringExtra(EXTRA_PLATFORM) ?: "youtube").lowercase()
        val loginUrl = when (platform) {
            "youtube" -> "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fm.youtube.com%2F"
            "facebook" -> "https://m.facebook.com/login/"
            else -> "https://www.instagram.com/accounts/login/"
        }

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setBackgroundColor(Color.parseColor("#0E0D0B"))
        }

        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14), dp(42), dp(14), dp(12))
            setBackgroundColor(Color.parseColor("#1A1714"))
        }

        val closeBtn = TextView(this).apply {
            text = "✕"
            setTextColor(Color.parseColor("#FAF6F0"))
            textSize = 18f
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(dp(44), dp(44)).apply {
                marginEnd = dp(8)
            }
            setOnClickListener {
                setResult(Activity.RESULT_CANCELED)
                finish()
            }
        }

        val title = TextView(this).apply {
            val label = when (platform) {
                "youtube" -> "YouTube"
                "facebook" -> "Facebook"
                else -> "Instagram"
            }
            text = "تسجيل دخول محلي · $label"
            setTextColor(Color.parseColor("#FAF6F0"))
            textSize = 14.5f
            setTypeface(null, Typeface.BOLD)
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }

        val saveBtn = TextView(this).apply {
            text = "حفظ الجلسة"
            setTextColor(Color.parseColor("#1A140F"))
            textSize = 13f
            setTypeface(null, Typeface.BOLD)
            gravity = Gravity.CENTER
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#E5BC8A"))
                cornerRadius = dp(10).toFloat()
            }
            setPadding(dp(14), dp(10), dp(14), dp(10))
            setOnClickListener {
                exportNetscapeCookies(platform)
            }
        }

        topBar.addView(closeBtn)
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
            settings.userAgentString =
                "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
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

        val domainPairs: List<Pair<String, String>> = when (targetPlatform) {
            "youtube" -> listOf(
                "https://www.youtube.com" to ".youtube.com",
                "https://m.youtube.com" to ".youtube.com",
                "https://accounts.google.com" to ".google.com",
                "https://www.google.com" to ".google.com"
            )
            "facebook" -> listOf(
                "https://www.facebook.com" to ".facebook.com",
                "https://m.facebook.com" to ".facebook.com"
            )
            else -> listOf(
                "https://www.instagram.com" to ".instagram.com",
                "https://i.instagram.com" to ".instagram.com"
            )
        }

        val outFile = getCookieFile(this, targetPlatform)
        outFile.parentFile?.mkdirs()

        val lines = mutableListOf("# Netscape HTTP Cookie File")
        val seen = mutableSetOf<String>()
        val expiry = (System.currentTimeMillis() / 1000L) + (90L * 24L * 3600L)

        for ((url, host) in domainPairs) {
            val rawCookies = cookieManager.getCookie(url).orEmpty()
            rawCookies.split(";").forEach { pair ->
                val idx = pair.indexOf('=')
                if (idx > 0) {
                    val name = pair.substring(0, idx).trim()
                    val value = pair.substring(idx + 1).trim()
                    val dedupeKey = "$host::$name"
                    if (name.isNotEmpty() && value.isNotEmpty() && seen.add(dedupeKey)) {
                        lines.add("$host\tTRUE\t/\tTRUE\t$expiry\t$name\t$value")
                    }
                }
            }
        }

        outFile.writeText(lines.joinToString("\n") + "\n", Charsets.UTF_8)
        val count = (lines.size - 1).coerceAtLeast(0)

        Toast.makeText(
            applicationContext,
            if (count > 0) "تم حفظ الجلسة محلياً ($count)" else "لم يتم العثور على جلسة نشطة",
            Toast.LENGTH_SHORT
        ).show()

        val result = Intent().apply {
            putExtra(EXTRA_PLATFORM, targetPlatform)
            putExtra(EXTRA_COOKIE_PATH, outFile.absolutePath)
            putExtra(EXTRA_COOKIE_COUNT, count)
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

        fun getCookieFile(context: Context, platform: String): File {
            val dir = File(context.applicationContext.filesDir, "cookies")
            return File(dir, "${platform.lowercase()}.txt")
        }

        fun findExistingCookieFile(context: Context, platform: String): File? {
            val primary = getCookieFile(context, platform)
            if (primary.exists() && primary.length() > 32L) return primary
            val legacy = File(context.applicationContext.filesDir, "cookies_${platform.lowercase()}.txt")
            if (legacy.exists() && legacy.length() > 32L) return legacy
            return null
        }

        fun clearCookies(context: Context, platform: String): Boolean {
            val p1 = getCookieFile(context, platform)
            val p2 = File(context.applicationContext.filesDir, "cookies_${platform.lowercase()}.txt")
            var removed = false
            if (p1.exists()) removed = p1.delete() || removed
            if (p2.exists()) removed = p2.delete() || removed
            return removed
        }

        fun buildCookieHeader(context: Context, platform: String): String? {
            val file = findExistingCookieFile(context, platform) ?: return null
            val pairs = mutableListOf<String>()
            file.readLines().forEach { line ->
                if (line.isBlank() || line.startsWith("#")) return@forEach
                val cols = line.split("\t")
                if (cols.size >= 7) {
                    pairs.add("${cols[5]}=${cols[6]}")
                }
            }
            return if (pairs.isNotEmpty()) pairs.joinToString("; ") else null
        }
    }
}
