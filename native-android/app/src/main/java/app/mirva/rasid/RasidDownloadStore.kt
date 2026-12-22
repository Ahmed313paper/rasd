package app.mirva.rasid

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * Thread-safe persistent download queue stored in SharedPreferences so tasks
 * started from native ShareReceiverActivity and MainActivity stay 100% in sync.
 */
object RasidDownloadStore {
    private const val PREFS_NAME = "rasid_native_queue_v1"
    private const val KEY_DOWNLOADS = "downloads_json"
    private val lock = Any()

    fun getAll(context: Context): JSONArray = synchronized(lock) {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_DOWNLOADS, null) ?: return JSONArray()
        return try {
            JSONArray(raw)
        } catch (_: Exception) {
            JSONArray()
        }
    }

    fun upsert(context: Context, item: JSONObject) = synchronized(lock) {
        val id = item.optString("id")
        if (id.isBlank()) return
        val current = getAll(context)
        val next = JSONArray()
        var replaced = false
        for (i in 0 until current.length()) {
            val existing = current.optJSONObject(i) ?: continue
            if (existing.optString("id") == id) {
                next.put(item)
                replaced = true
            } else {
                next.put(existing)
            }
        }
        val finalArr = if (replaced) {
            next
        } else {
            val prepended = JSONArray()
            prepended.put(item)
            for (i in 0 until next.length()) {
                prepended.put(next.get(i))
            }
            prepended
        }
        save(context, finalArr)
    }

    fun updateProgress(
        context: Context,
        id: String,
        status: String,
        progress: Double,
        downloadedBytes: Long,
        totalBytes: Long,
        speedBps: Long,
        etaSec: Long,
        errorMessage: String?,
        filePath: String?
    ) = synchronized(lock) {
        val current = getAll(context)
        var changed = false
        for (i in 0 until current.length()) {
            val obj = current.optJSONObject(i) ?: continue
            if (obj.optString("id") == id) {
                obj.put("status", status)
                if (progress >= 0.0) obj.put("progress", progress)
                if (downloadedBytes > 0L) obj.put("downloadedBytes", downloadedBytes)
                if (totalBytes > 0L) obj.put("totalBytes", totalBytes)
                obj.put("speedBps", speedBps)
                obj.put("etaSec", etaSec)
                if (status == "completed") {
                    val now = System.currentTimeMillis()
                    obj.put("completedAt", now)
                    obj.put("justCompletedAt", now)
                }
                if (!errorMessage.isNullOrBlank()) {
                    obj.put("errorMessage", errorMessage)
                } else if (status == "downloading" || status == "completed" || status == "queued") {
                    obj.remove("errorMessage")
                }
                if (!filePath.isNullOrBlank()) {
                    obj.put("filePath", filePath)
                }
                changed = true
                break
            }
        }
        if (changed) save(context, current)
    }

    fun updateThumbnail(context: Context, id: String, thumbnailDataUri: String) = synchronized(lock) {
        if (thumbnailDataUri.isBlank()) return
        val current = getAll(context)
        var changed = false
        for (i in 0 until current.length()) {
            val obj = current.optJSONObject(i) ?: continue
            if (obj.optString("id") == id) {
                if (obj.optString("thumbnailUrl").isBlank() || !obj.optString("thumbnailUrl").startsWith("data:image/")) {
                    obj.put("thumbnailUrl", thumbnailDataUri)
                    changed = true
                }
                break
            }
        }
        if (changed) save(context, current)
    }

    fun removeByIds(context: Context, ids: Set<String>) = synchronized(lock) {
        if (ids.isEmpty()) return
        val current = getAll(context)
        val next = JSONArray()
        for (i in 0 until current.length()) {
            val obj = current.optJSONObject(i) ?: continue
            if (!ids.contains(obj.optString("id"))) {
                next.put(obj)
            }
        }
        save(context, next)
    }

    private fun save(context: Context, arr: JSONArray) {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().putString(KEY_DOWNLOADS, arr.toString()).apply()
    }
}
