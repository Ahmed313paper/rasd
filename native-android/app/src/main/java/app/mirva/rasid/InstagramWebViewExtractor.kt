package app.mirva.rasid

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * Tier 1.5: Short-lived offscreen headless WebView extractor for JS-rendered public
 * Instagram Reels & Carousels when OkHttp /embed/ returns HTTP 200 without inline video_url.
 * Strict 8s timeout, zero login required, destroyed immediately in finally to prevent leaks.
 */
object InstagramWebViewExtractor {

    private const val TIMEOUT_MS = 8000L
    private const val HYDRATE_DELAY_MS = 1500L
    private const val MOBILE_UA =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"

    data class WebViewOutcome(
        val media: AnalyzedMedia?,
        val diagnostic: String
    )

    @SuppressLint("SetJavaScriptEnabled")
    fun tryExtractWithDiag(context: Context, rawUrl: String, cleanUrl: String): WebViewOutcome {
        val uri = try {
            Uri.parse(cleanUrl)
        } catch (_: Exception) {
            return WebViewOutcome(null, "[IG-WV] invalid_url")
        }
        val segs = uri.pathSegments
        if (segs.size < 2) return WebViewOutcome(null, "[IG-WV] invalid_path")
        val rawKind = segs[0].lowercase()
        val code = segs[1]
        val targetUrl = if (rawKind == "p") {
            "https://www.instagram.com/p/$code/embed/captioned/"
        } else {
            "https://www.instagram.com/reel/$code/embed/captioned/"
        }

        val mainHandler = Handler(Looper.getMainLooper())
        val latch = CountDownLatch(1)
        val capturedVideos = CopyOnWriteArrayList<String>()
        val jsResultRef = AtomicReference<String?>(null)
        val webViewRef = AtomicReference<WebView?>(null)

        mainHandler.post {
            try {
                val wv = WebView(context.applicationContext)
                webViewRef.set(wv)
                wv.settings.apply {
                    javaScriptEnabled = true
                    domStorageEnabled = true
                    mediaPlaybackRequiresUserGesture = true
                    loadsImagesAutomatically = true
                    userAgentString = MOBILE_UA
                }
                wv.webViewClient = object : WebViewClient() {
                    override fun shouldInterceptRequest(
                        view: WebView?,
                        request: WebResourceRequest?
                    ): WebResourceResponse? {
                        val reqUrl = request?.url?.toString().orEmpty()
                        if (isCdnVideoUrl(reqUrl) && !capturedVideos.contains(reqUrl)) {
                            capturedVideos.add(reqUrl)
                            Log.d(RasidEngine.TAG, "[IG-WV] Intercepted video URL: ${reqUrl.take(96)}")
                        }
                        return super.shouldInterceptRequest(view, request)
                    }

                    override fun onPageFinished(view: WebView?, url: String?) {
                        super.onPageFinished(view, url)
                        mainHandler.postDelayed({
                            val activeWv = webViewRef.get() ?: return@postDelayed
                            val js = """
                                (function(){
                                  try {
                                    var vids = [];
                                    document.querySelectorAll('video, video source').forEach(function(el){
                                      var s = el.currentSrc || el.src || el.getAttribute('src');
                                      if (s && s.indexOf('http') === 0 && vids.indexOf(s) === -1) vids.push(s);
                                    });
                                    var imgs = [];
                                    document.querySelectorAll('img').forEach(function(img){
                                      var s = img.currentSrc || img.src || '';
                                      var alt = (img.alt || '').toLowerCase();
                                      if (s.indexOf('http') === 0 && (img.naturalWidth || img.width || 0) >= 200 && alt.indexOf('profile picture') === -1 && imgs.indexOf(s) === -1) {
                                        imgs.push(s);
                                      }
                                    });
                                    var authorEl = document.querySelector('.UsernameText, header a');
                                    var capEl = document.querySelector('.Caption');
                                    return JSON.stringify({
                                      videos: vids,
                                      images: imgs,
                                      author: authorEl ? (authorEl.textContent || '').trim() : '',
                                      caption: capEl ? (capEl.textContent || '').trim().slice(0, 120) : ''
                                    });
                                  } catch (e) {
                                    return JSON.stringify({videos:[], images:[], author:'', caption:''});
                                  }
                                })();
                            """.trimIndent()
                            activeWv.evaluateJavascript(js) { raw ->
                                jsResultRef.set(raw)
                                latch.countDown()
                            }
                        }, HYDRATE_DELAY_MS)
                    }
                }
                wv.loadUrl(targetUrl)
            } catch (e: Throwable) {
                Log.w(RasidEngine.TAG, "[IG-WV] setup failed: ${e.message}")
                latch.countDown()
            }
        }

        val finished = try {
            latch.await(TIMEOUT_MS, TimeUnit.MILLISECONDS)
        } catch (_: InterruptedException) {
            false
        } finally {
            mainHandler.post {
                val wv = webViewRef.getAndSet(null)
                if (wv != null) {
                    try {
                        wv.stopLoading()
                        wv.loadUrl("about:blank")
                        wv.destroy()
                    } catch (_: Throwable) {
                    }
                }
            }
        }

        val domVideos = mutableListOf<String>()
        val domImages = mutableListOf<String>()
        var author = "Instagram"
        var caption = ""

        val rawJs = jsResultRef.get()
        if (!rawJs.isNullOrBlank() && rawJs != "null") {
            try {
                // evaluateJavascript returns a JSON-encoded string literal; unwrap it safely
                val unwrapped = JSONObject("{\"v\":$rawJs}").optString("v")
                if (unwrapped.startsWith("{")) {
                    val obj = JSONObject(unwrapped)
                    val vArr = obj.optJSONArray("videos")
                    if (vArr != null) {
                        for (i in 0 until vArr.length()) {
                            val u = vArr.optString(i).trim()
                            if (u.startsWith("http") && !domVideos.contains(u)) domVideos.add(u)
                        }
                    }
                    val iArr = obj.optJSONArray("images")
                    if (iArr != null) {
                        for (i in 0 until iArr.length()) {
                            val u = iArr.optString(i).trim()
                            if (u.startsWith("http") && !domImages.contains(u)) domImages.add(u)
                        }
                    }
                    val a = obj.optString("author").trim()
                    if (a.isNotBlank()) author = a
                    caption = obj.optString("caption").trim()
                }
            } catch (_: Throwable) {
            }
        }

        val allVideos = (capturedVideos.toList() + domVideos).distinct()
        val thumbUrl = domImages.firstOrNull()
        val thumbDataUri = thumbUrl?.let { RasidEngine.fetchThumbnailDataUri(it) }
        val title = if (caption.isNotBlank() && !caption.startsWith("Video by ", ignoreCase = true)) {
            caption.take(96)
        } else {
            "Instagram · @$author"
        }

        if (allVideos.isNotEmpty()) {
            val primaryVideo = allVideos.first()
            val fmt = ParsedFormat(
                id = "ig_wv_video",
                label = "1080p MP4 (H.264)",
                badge = "Editor-Safe",
                kind = "video",
                resolution = "1080p",
                fps = 30,
                bitrate = null,
                codec = "H.264",
                container = "mp4",
                estimatedBytes = null,
                isApproximateSize = true,
                recommended = true,
                editorSafeCompatible = true,
                directUrl = primaryVideo
            )
            val media = AnalyzedMedia(
                sourceUrl = rawUrl,
                cleanUrl = cleanUrl,
                videoId = "ig_$code",
                platform = "instagram",
                mediaType = if (rawKind == "p") "video" else "reel",
                title = title,
                channel = "@$author",
                durationSec = 0,
                thumbnailUrl = thumbUrl,
                thumbnailDataUri = thumbDataUri,
                playerClient = null,
                extractor = "ig_webview",
                formats = listOf(fmt)
            )
            Log.i(RasidEngine.TAG, "[IG-WV] OK: ${allVideos.size} video(s), ${domImages.size} image(s)")
            return WebViewOutcome(media, "[IG-WV] OK (${allVideos.size}v/${domImages.size}i)")
        }

        if (domImages.isNotEmpty()) {
            val formats = domImages.take(10).mapIndexed { idx, imgUrl ->
                ParsedFormat(
                    id = "ig_wv_img_${idx + 1}",
                    label = if (domImages.size > 1) "Photo ${idx + 1} (JPG)" else "Original Photo (JPG)",
                    badge = if (idx == 0) "HD" else null,
                    kind = "video",
                    resolution = if (domImages.size > 1) "${idx + 1}/${domImages.size}" else "HD",
                    fps = 0,
                    bitrate = null,
                    codec = "JPEG",
                    container = "jpg",
                    estimatedBytes = null,
                    isApproximateSize = true,
                    recommended = idx == 0,
                    editorSafeCompatible = true,
                    directUrl = imgUrl
                )
            }
            val media = AnalyzedMedia(
                sourceUrl = rawUrl,
                cleanUrl = cleanUrl,
                videoId = "ig_$code",
                platform = "instagram",
                mediaType = if (domImages.size > 1) "carousel" else "video",
                title = title,
                channel = "@$author",
                durationSec = 0,
                thumbnailUrl = thumbUrl,
                thumbnailDataUri = thumbDataUri,
                playerClient = null,
                extractor = "ig_webview",
                formats = formats
            )
            Log.i(RasidEngine.TAG, "[IG-WV] OK photo/carousel: ${domImages.size} image(s)")
            return WebViewOutcome(media, "[IG-WV] OK (${domImages.size}i)")
        }

        val state = if (finished) "no_media_in_dom" else "timeout_8s"
        return WebViewOutcome(null, "[IG-WV] $state (v=${allVideos.size},i=${domImages.size})")
    }

    private fun isCdnVideoUrl(url: String): Boolean {
        if (!url.startsWith("http")) return false
        val lower = url.lowercase()
        val isIgCdn = lower.contains("cdninstagram.com") || lower.contains("fbcdn.net")
        return isIgCdn && (lower.contains(".mp4") || lower.contains("/v/t50.") || lower.contains("/o1/v/"))
    }
}
