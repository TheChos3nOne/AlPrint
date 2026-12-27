package com.almoukhtar.alprint.util

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

data class UpdateCheckResult(
    val currentVersion: String,
    val latestVersion: String,
    val updateAvailable: Boolean,
    val releaseUrl: String,
    val downloadUrl: String,
    val releaseNotes: String,
    val publishedAt: String
)

object UpdateChecker {
    private const val RELEASES_API_URL =
        "https://api.github.com/repos/TheChos3nOne/AlPrint/releases/latest"

    private fun parseSemver(raw: String): Triple<Long, Long, Long> {
        val clean = raw.trim()
            .removePrefix("v")
            .removePrefix("V")
            .substringBefore("-")
        val parts = clean.split(".").map { it.toLongOrNull() ?: 0L }
        return Triple(
            parts.getOrElse(0) { 0L },
            parts.getOrElse(1) { 0L },
            parts.getOrElse(2) { 0L }
        )
    }

    fun isNewerVersion(latestTag: String, currentVersion: String): Boolean {
        val (lMaj, lMin, lPat) = parseSemver(latestTag)
        val (cMaj, cMin, cPat) = parseSemver(currentVersion)
        return when {
            lMaj != cMaj -> lMaj > cMaj
            lMin != cMin -> lMin > cMin
            else -> lPat > cPat
        }
    }

    suspend fun checkForUpdates(currentVersion: String): Result<UpdateCheckResult> =
        withContext(Dispatchers.IO) {
            runCatching {
                val conn = (URL(RELEASES_API_URL).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 6000
                    readTimeout = 6000
                    setRequestProperty("Accept", "application/vnd.github+json")
                    setRequestProperty("User-Agent", "AlPrint-Android/$currentVersion")
                }
                try {
                    val code = conn.responseCode
                    if (code !in 200..299) {
                        error("GitHub Releases returned HTTP $code")
                    }
                    val body = conn.inputStream.bufferedReader().use { it.readText() }
                    val json = JSONObject(body)
                    val tagName = json.optString("tag_name", currentVersion).trim()
                    val latestVersion = tagName.removePrefix("v").removePrefix("V")
                    val releaseUrl = json.optString(
                        "html_url",
                        "https://github.com/TheChos3nOne/AlPrint/releases/latest"
                    )
                    val releaseNotes = json.optString("body", "")
                    val publishedAt = json.optString("published_at", "")

                    var downloadUrl = releaseUrl
                    val assets = json.optJSONArray("assets")
                    if (assets != null) {
                        for (i in 0 until assets.length()) {
                            val asset = assets.optJSONObject(i) ?: continue
                            val name = asset.optString("name", "")
                            if (name.lowercase().endsWith(".apk")) {
                                val url = asset.optString("browser_download_url", "")
                                if (url.isNotBlank()) {
                                    downloadUrl = url
                                    break
                                }
                            }
                        }
                    }

                    UpdateCheckResult(
                        currentVersion = currentVersion,
                        latestVersion = latestVersion,
                        updateAvailable = isNewerVersion(latestVersion, currentVersion),
                        releaseUrl = releaseUrl,
                        downloadUrl = downloadUrl,
                        releaseNotes = releaseNotes,
                        publishedAt = publishedAt
                    )
                } finally {
                    conn.disconnect()
                }
            }
        }
}
