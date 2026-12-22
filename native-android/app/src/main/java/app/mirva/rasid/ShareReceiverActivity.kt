package app.mirva.rasid

import android.Manifest
import android.app.Activity
import android.app.Dialog
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.util.Locale

/**
 * Instant, zero-WebView translucent Share Overlay Activity.
 *
 * UI Discipline:
 * - Clean essentials ONLY: header (48dp × exit button, thumbnail, title/URL with safe LTR padding),
 *   mode tabs (فيديو / صوت), quality selector chips, and primary CTA button.
 * - NO file path bar and NO Editor-Safe toggle (both live exclusively in Settings).
 * - Strict non-dismissal: ONLY tapping the × button closes the popup (outside taps & back are ignored).
 * - One-Tap Local Login button appears in error card on sign-in/rate-limit/bot errors and auto-retries.
 */
class ShareReceiverActivity : AppCompatActivity() {

    private val activityScope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var sheetDialog: Dialog? = null

    private var currentAnalysis: AnalyzedMedia? = null
    private var selectedMode: String = "video"
    private var selectedFormat: ParsedFormat? = null
    private var currentCleanUrl: String = ""
    private var currentPlatform: String = "youtube"
    private var downloadStarted: Boolean = false

    private lateinit var thumbView: ImageView
    private lateinit var titleView: TextView
    private lateinit var metaView: TextView
    private lateinit var loadingContainer: LinearLayout
    private lateinit var errorContainer: LinearLayout
    private lateinit var errorTextView: TextView
    private lateinit var loginFixBtn: TextView
    private lateinit var modeRow: LinearLayout
    private lateinit var videoTabBtn: TextView
    private lateinit var audioTabBtn: TextView
    private lateinit var formatsContainer: LinearLayout
    private lateinit var downloadBtn: TextView

    private val cookiesLoginLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK && currentCleanUrl.isNotBlank()) {
            RasidEngine.clearAnalysisCache(currentCleanUrl)
            runAnalysis(currentCleanUrl, bypassCache = true)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))

        // Block hardware back from silently closing popup — ONLY × closes it
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                // Intentionally ignored until user taps ×
            }
        })

        // Request Android 13+ notification permission even when launched share-first from YouTube/Instagram
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                ActivityCompat.requestPermissions(
                    this,
                    arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                    9034
                )
            }
        }

        handleShareIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleShareIntent(intent)
    }

    private fun handleShareIntent(intent: Intent?) {
        val rawShared = when (intent?.action) {
            Intent.ACTION_SEND -> intent.getStringExtra(Intent.EXTRA_TEXT)
            Intent.ACTION_VIEW -> intent.dataString
            else -> null
        }

        val cleanUrl = rawShared?.let { RasidUrlSanitizer.extractAndSanitize(it) }
        if (cleanUrl == null) {
            Toast.makeText(this, "لم يتم العثور على رابط صالح", Toast.LENGTH_SHORT).show()
            finish()
            return
        }

        currentCleanUrl = cleanUrl
        currentPlatform = RasidEngine.detectPlatform(cleanUrl)
        downloadStarted = false
        showInstantBottomSheet(cleanUrl)
        runAnalysis(rawShared, bypassCache = false)
    }

    private fun dp(value: Int): Int = TypedValue.applyDimension(
        TypedValue.COMPLEX_UNIT_DIP,
        value.toFloat(),
        resources.displayMetrics
    ).toInt()

    private fun roundedBg(fillHex: Int, radiusDp: Int, strokeHex: Int? = null): GradientDrawable {
        return GradientDrawable().apply {
            setColor(fillHex)
            cornerRadius = dp(radiusDp).toFloat()
            if (strokeHex != null) setStroke(dp(1), strokeHex)
        }
    }

    private fun showInstantBottomSheet(cleanUrl: String) {
        sheetDialog?.dismiss()

        val dialog = Dialog(this)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        // Strict non-dismissal: ONLY the × button closes the popup
        dialog.setCancelable(false)
        dialog.setCanceledOnTouchOutside(false)
        dialog.setOnKeyListener { _, keyCode, _ ->
            keyCode == KeyEvent.KEYCODE_BACK
        }

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(18), dp(14), dp(18), dp(20))
            background = GradientDrawable().apply {
                setColor(COLOR_CARD)
                val r = dp(24).toFloat()
                cornerRadii = floatArrayOf(r, r, r, r, 0f, 0f, 0f, 0f)
                setStroke(dp(1), COLOR_BORDER)
            }
        }

        // Compact header: thumbnail + title/URL + 48x48dp × exit button
        val headerRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

        thumbView = ImageView(this).apply {
            scaleType = ImageView.ScaleType.CENTER_CROP
            background = roundedBg(COLOR_CHIP, 14, COLOR_BORDER)
            clipToOutline = true
            layoutParams = LinearLayout.LayoutParams(dp(56), dp(56)).apply {
                marginEnd = dp(12)
            }
        }
        headerRow.addView(thumbView)

        val titleCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(4), 0, dp(4), 0)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }

        titleView = TextView(this).apply {
            text = cleanUrl
            setTextColor(COLOR_TEXT)
            textSize = 14f
            setTypeface(null, Typeface.BOLD)
            textDirection = View.TEXT_DIRECTION_LTR
            gravity = Gravity.START
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
        }
        titleCol.addView(titleView)

        metaView = TextView(this).apply {
            text = "راصد · منقّى ✓ · Build: ${BuildConfig.RASID_BUILD_SHA}"
            setTextColor(COLOR_ACCENT)
            textSize = 11.5f
            setPadding(0, dp(3), 0, 0)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }
        titleCol.addView(metaView)
        headerRow.addView(titleCol)

        val closeBtn = TextView(this).apply {
            text = "✕"
            setTextColor(COLOR_TEXT)
            textSize = 18f
            gravity = Gravity.CENTER
            background = roundedBg(COLOR_CHIP, 14, COLOR_BORDER)
            layoutParams = LinearLayout.LayoutParams(dp(48), dp(48)).apply {
                marginStart = dp(8)
            }
            contentDescription = "إغلاق"
            setOnClickListener { finishCleanly() }
        }
        headerRow.addView(closeBtn)
        root.addView(headerRow)

        // Loading Indicator
        loadingContainer = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = roundedBg(COLOR_CHIP, 14, COLOR_BORDER)
            setPadding(dp(14), dp(12), dp(14), dp(12))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(14)
            }
        }
        val spinner = ProgressBar(this).apply {
            isIndeterminate = true
            layoutParams = LinearLayout.LayoutParams(dp(20), dp(20)).apply {
                marginEnd = dp(10)
            }
        }
        val loadingLabel = TextView(this).apply {
            text = "جارٍ فحص الجودات المتاحة…"
            setTextColor(COLOR_TEXT)
            textSize = 13f
            setTypeface(null, Typeface.BOLD)
        }
        loadingContainer.addView(spinner)
        loadingContainer.addView(loadingLabel)
        root.addView(loadingContainer)

        // Error card with One-Tap Local Login + Retry
        errorContainer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            background = roundedBg(0x28E26D5A, 14, 0xFFE26D5A.toInt())
            setPadding(dp(12), dp(10), dp(12), dp(10))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(12)
            }
        }
        errorTextView = TextView(this).apply {
            setTextColor(COLOR_TEXT)
            textSize = 11.5f
            textDirection = View.TEXT_DIRECTION_LTR
            setTextIsSelectable(true)
        }
        loginFixBtn = TextView(this).apply {
            text = "تسجيل دخول محلي لحل المشكلة"
            visibility = View.GONE
            setTextColor(COLOR_ACCENT_INK)
            textSize = 13f
            setTypeface(null, Typeface.BOLD)
            gravity = Gravity.CENTER
            background = roundedBg(COLOR_ACCENT, 12)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(10)
            }
            setOnClickListener {
                val loginIntent = Intent(this@ShareReceiverActivity, CookiesLoginActivity::class.java).apply {
                    putExtra(CookiesLoginActivity.EXTRA_PLATFORM, currentPlatform)
                }
                cookiesLoginLauncher.launch(loginIntent)
            }
        }
        val retryBtn = TextView(this).apply {
            text = "إعادة المحاولة"
            setTextColor(COLOR_TEXT)
            textSize = 12.5f
            setTypeface(null, Typeface.BOLD)
            gravity = Gravity.CENTER
            background = roundedBg(COLOR_CHIP, 12, COLOR_BORDER)
            setPadding(dp(12), dp(9), dp(12), dp(9))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(8)
            }
            setOnClickListener { runAnalysis(currentCleanUrl, bypassCache = true) }
        }
        val buildStampFooter = TextView(this).apply {
            text = "Build: ${BuildConfig.RASID_BUILD_SHA}"
            setTextColor(COLOR_TEXT_SECONDARY)
            textSize = 10f
            textDirection = View.TEXT_DIRECTION_LTR
            gravity = Gravity.END
            setPadding(0, dp(6), 0, 0)
        }
        errorContainer.addView(errorTextView)
        errorContainer.addView(loginFixBtn)
        errorContainer.addView(retryBtn)
        errorContainer.addView(buildStampFooter)
        root.addView(errorContainer)

        // Mode switcher (نوع الملف: فيديو / صوت)
        modeRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            visibility = View.GONE
            background = roundedBg(COLOR_CHIP, 12, COLOR_BORDER)
            setPadding(dp(4), dp(4), dp(4), dp(4))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(12)
            }
        }
        videoTabBtn = TextView(this).apply {
            text = "فيديو"
            gravity = Gravity.CENTER
            textSize = 13f
            setTypeface(null, Typeface.BOLD)
            setPadding(dp(8), dp(9), dp(8), dp(9))
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            setOnClickListener {
                selectedMode = "video"
                downloadStarted = false
                renderFormatsForMode()
            }
        }
        audioTabBtn = TextView(this).apply {
            text = "صوت"
            gravity = Gravity.CENTER
            textSize = 13f
            setTypeface(null, Typeface.BOLD)
            setPadding(dp(8), dp(9), dp(8), dp(9))
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            setOnClickListener {
                selectedMode = "audio"
                downloadStarted = false
                renderFormatsForMode()
            }
        }
        modeRow.addView(videoTabBtn)
        modeRow.addView(audioTabBtn)
        root.addView(modeRow)

        // Quality selector chips
        val scroll = ScrollView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(10)
            }
        }
        formatsContainer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }
        scroll.addView(formatsContainer)
        root.addView(scroll)

        // Primary CTA (#E5BC8A sand-gold with #1A140F ink)
        downloadBtn = TextView(this).apply {
            text = "جارٍ التحضير…"
            setTextColor(COLOR_ACCENT_INK)
            textSize = 15f
            setTypeface(null, Typeface.BOLD)
            gravity = Gravity.CENTER
            background = roundedBg(COLOR_ACCENT, 16)
            alpha = 0.45f
            isEnabled = false
            setPadding(dp(16), dp(14), dp(16), dp(14))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(14)
            }
            setOnClickListener { enqueueDownload() }
        }
        root.addView(downloadBtn)

        dialog.setContentView(root)
        dialog.window?.apply {
            setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
            setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            setGravity(Gravity.BOTTOM)
            setDimAmount(0.45f)
        }
        dialog.show()
        sheetDialog = dialog
    }

    private fun isAuthOrRateLimitError(msg: String): Boolean {
        val m = msg.lowercase()
        return m.contains("sign in") ||
            m.contains("login required") ||
            m.contains("bot") ||
            m.contains("rate-limit") ||
            m.contains("cookies")
    }

    private fun runAnalysis(rawUrl: String, bypassCache: Boolean) {
        loadingContainer.visibility = View.VISIBLE
        errorContainer.visibility = View.GONE
        modeRow.visibility = View.GONE
        formatsContainer.removeAllViews()
        downloadBtn.isEnabled = false
        downloadBtn.alpha = 0.45f
        downloadBtn.text = "جارٍ التحضير…"
        downloadStarted = false

        activityScope.launch {
            try {
                val analysis = withContext(Dispatchers.IO) {
                    RasidEngine.analyzeMedia(applicationContext, rawUrl, bypassCache)
                }
                currentAnalysis = analysis
                populateAnalysisUi(analysis)

                val thumbUrl = analysis.thumbnailUrl
                if (!thumbUrl.isNullOrBlank()) {
                    val bmp = withContext(Dispatchers.IO) {
                        RasidEngine.fetchThumbnailBitmap(thumbUrl)
                    }
                    if (bmp != null && !isFinishing) {
                        thumbView.setImageBitmap(bmp)
                    }
                }
            } catch (e: Throwable) {
                val err = RasidEngine.recordError("ShareOverlay.analyze", e)
                loadingContainer.visibility = View.GONE
                errorContainer.visibility = View.VISIBLE
                errorTextView.text = err
                loginFixBtn.visibility = if (isAuthOrRateLimitError(err)) View.VISIBLE else View.GONE
                downloadBtn.isEnabled = false
                downloadBtn.alpha = 0.35f
                downloadBtn.text = "تعذّر الفحص"
            }
        }
    }

    private fun populateAnalysisUi(analysis: AnalyzedMedia) {
        loadingContainer.visibility = View.GONE
        errorContainer.visibility = View.GONE
        titleView.textDirection = View.TEXT_DIRECTION_ANY_RTL
        titleView.text = analysis.title
        val durStr = if (analysis.durationSec > 0) " · ${formatDuration(analysis.durationSec)}" else ""
        metaView.text = "${analysis.channel}$durStr · منقّى ✓"
        modeRow.visibility = View.VISIBLE
        selectedMode = if (analysis.formats.any { it.kind == "video" }) "video" else "audio"
        renderFormatsForMode()
    }

    private fun renderFormatsForMode() {
        val analysis = currentAnalysis ?: return
        val isVideo = selectedMode == "video"

        videoTabBtn.background = if (isVideo) roundedBg(COLOR_ACCENT, 10) else null
        videoTabBtn.setTextColor(if (isVideo) COLOR_ACCENT_INK else COLOR_TEXT_SECONDARY)
        audioTabBtn.background = if (!isVideo) roundedBg(COLOR_ACCENT, 10) else null
        audioTabBtn.setTextColor(if (!isVideo) COLOR_ACCENT_INK else COLOR_TEXT_SECONDARY)

        val list = analysis.formats.filter { it.kind == selectedMode }
        formatsContainer.removeAllViews()
        if (list.isEmpty()) {
            selectedFormat = null
            downloadBtn.isEnabled = false
            downloadBtn.alpha = 0.4f
            downloadBtn.text = "لا توجد صيغ متاحة"
            return
        }

        if (selectedFormat == null || selectedFormat?.kind != selectedMode) {
            selectedFormat = list.firstOrNull { it.recommended } ?: list.first()
        }

        val hScroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
        }
        val chipsRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }

        for (fmt in list) {
            val active = fmt.id == selectedFormat?.id
            val sizeLabel = formatSize(fmt.estimatedBytes, fmt.isApproximateSize)
            val chip = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                background = roundedBg(
                    if (active) 0x26E5BC8A else COLOR_CHIP,
                    14,
                    if (active) COLOR_ACCENT else COLOR_BORDER
                )
                setPadding(dp(12), dp(10), dp(12), dp(10))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply {
                    marginEnd = dp(8)
                }
                setOnClickListener {
                    selectedFormat = fmt
                    downloadStarted = false
                    renderFormatsForMode()
                }
            }

            val topLine = TextView(this).apply {
                text = fmt.label
                setTextColor(if (active) COLOR_ACCENT else COLOR_TEXT)
                textSize = 12.5f
                setTypeface(null, Typeface.BOLD)
                textDirection = View.TEXT_DIRECTION_LTR
            }
            val bottomLine = TextView(this).apply {
                text = sizeLabel
                setTextColor(COLOR_TEXT_SECONDARY)
                textSize = 11f
                setPadding(0, dp(2), 0, 0)
            }
            chip.addView(topLine)
            chip.addView(bottomLine)
            chipsRow.addView(chip)
        }

        hScroll.addView(chipsRow)
        formatsContainer.addView(hScroll)

        if (downloadStarted) {
            downloadBtn.isEnabled = false
            downloadBtn.alpha = 0.85f
            downloadBtn.text = "تم بدء التحميل ✓"
        } else {
            val chosen = selectedFormat!!
            val sizeStr = formatSize(chosen.estimatedBytes, chosen.isApproximateSize)
            downloadBtn.isEnabled = true
            downloadBtn.alpha = 1f
            downloadBtn.text = "بدء التحميل · $sizeStr"
        }
    }

    private fun enqueueDownload() {
        val analysis = currentAnalysis ?: return
        val chosen = selectedFormat ?: return
        if (downloadStarted) return

        val id = "dl_${System.currentTimeMillis()}_${(1000..9999).random()}"
        val targetDir = "/storage/emulated/0/Download/RASID/${if (selectedMode == "audio") "Audio" else "Videos"}"
        val ext = chosen.container
        val safeTitle = analysis.title.replace(Regex("""[\\/:*?"<>|]+"""), "_").take(64).trim().ifBlank { id }
        val filePath = "$targetDir/$safeTitle.$ext"

        val itemObj = JSONObject().apply {
            put("id", id)
            put("videoId", analysis.videoId)
            put("title", analysis.title)
            put("channel", analysis.channel)
            put("platform", analysis.platform)
            put("kind", if (selectedMode == "audio") "audio" else "video")
            put("formatLabel", chosen.label)
            put("codec", chosen.codec)
            put("container", ext)
            if (!chosen.resolution.isNullOrBlank()) put("resolution", chosen.resolution)
            if (!chosen.bitrate.isNullOrBlank()) put("bitrate", chosen.bitrate)
            put("status", "queued")
            put("progress", 0)
            put("downloadedBytes", 0)
            put("totalBytes", chosen.estimatedBytes ?: 0L)
            put("speedBps", 0)
            put("etaSec", 0)
            put("filePath", filePath)
            put("sourceUrl", analysis.cleanUrl)
            put("durationSec", analysis.durationSec)
            put("thumbTheme", if (analysis.platform == "instagram") "reel" else "youtube")
            val resolvedThumb = analysis.thumbnailDataUri
                ?.takeIf { it.isNotBlank() }
                ?: analysis.thumbnailUrl?.takeIf { it.isNotBlank() }
                ?: if (analysis.platform == "youtube") {
                    RasidThumbnailCache.normalizeYouTubeId(analysis.videoId, analysis.cleanUrl)
                        ?.let { "https://i.ytimg.com/vi/$it/hqdefault.jpg" }
                } else null
            if (!resolvedThumb.isNullOrBlank()) put("thumbnailUrl", resolvedThumb)
            put("createdAt", System.currentTimeMillis())
            put("editorSafe", true)
        }
        RasidDownloadStore.upsert(applicationContext, itemObj)

        val reqObj = JSONObject().apply {
            put("id", id)
            put("videoId", analysis.videoId)
            put("url", analysis.cleanUrl)
            put("mode", selectedMode)
            put("formatId", chosen.id)
            put("extractor", analysis.extractor)
            if (!chosen.directUrl.isNullOrBlank()) put("directUrl", chosen.directUrl)
            if (!chosen.audioUrl.isNullOrBlank()) put("audioUrl", chosen.audioUrl)
            put("editorSafe", true)
            put("targetDirectory", targetDir)
            put("filePath", filePath)
            put("title", analysis.title)
            if (!analysis.thumbnailDataUri.isNullOrBlank()) {
                put("thumbnailUrl", analysis.thumbnailDataUri)
            } else if (!analysis.thumbnailUrl.isNullOrBlank()) {
                put("thumbnailUrl", analysis.thumbnailUrl)
            }
            if (!analysis.playerClient.isNullOrBlank()) put("playerClient", analysis.playerClient)
        }
        val svcIntent = Intent(this, RasidDownloadService::class.java).apply {
            action = RasidDownloadService.ACTION_START
            putExtra(RasidDownloadService.EXTRA_REQUEST_JSON, reqObj.toString())
        }
        ContextCompat.startForegroundService(this, svcIntent)

        val qualityShort = chosen.resolution ?: chosen.bitrate ?: chosen.label
        downloadStarted = true
        Toast.makeText(applicationContext, "بدأ التحميل · $qualityShort", Toast.LENGTH_SHORT).show()

        // Immediately dismiss popup and return to YouTube / Instagram after enqueueing
        finishCleanly()
    }

    private fun formatSize(bytes: Long?, approx: Boolean): String {
        if (bytes == null || bytes <= 0L) return "يُحسب أثناء التحميل"
        val mb = bytes / (1024.0 * 1024.0)
        val formatted = if (mb >= 1024.0) {
            String.format(Locale.US, "%.2f GB", mb / 1024.0)
        } else if (mb >= 1.0) {
            String.format(Locale.US, "%.1f MB", mb)
        } else {
            String.format(Locale.US, "%.0f KB", bytes / 1024.0)
        }
        return if (approx) "~$formatted" else formatted
    }

    private fun formatDuration(sec: Int): String {
        val h = sec / 3600
        val m = (sec % 3600) / 60
        val s = sec % 60
        return if (h > 0) String.format(Locale.US, "%d:%02d:%02d", h, m, s)
        else String.format(Locale.US, "%02d:%02d", m, s)
    }

    private fun finishCleanly() {
        sheetDialog?.dismiss()
        sheetDialog = null
        finish()
        overridePendingTransition(0, 0)
    }

    override fun onDestroy() {
        activityScope.cancel()
        sheetDialog?.dismiss()
        super.onDestroy()
    }

    companion object {
        private const val COLOR_CARD = 0xFF0E0D0B.toInt()
        private const val COLOR_CHIP = 0xFF1E1B17.toInt()
        private const val COLOR_BORDER = 0x38E5BC8A
        private const val COLOR_ACCENT = 0xFFE5BC8A.toInt()
        private const val COLOR_ACCENT_INK = 0xFF1A140F.toInt()
        private const val COLOR_TEXT = 0xFFFAF6F0.toInt()
        private const val COLOR_TEXT_SECONDARY = 0xB8FAF6F0.toInt()
    }
}
