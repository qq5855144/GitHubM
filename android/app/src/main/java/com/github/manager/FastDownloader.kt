package com.github.manager

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import android.widget.Toast
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import kotlinx.coroutines.*
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.max

object FastDownloader {
    private const val THREAD_COUNT = 8
    private const val NOTIFICATION_ID_BASE = 1000

    suspend fun download(
        context: Context,
        originalUrl: String,
        fileName: String,
        originalToken: String,
        proxyUrl: String = ""
    ) = withContext(Dispatchers.IO) {
        val safeFileName = fileName
            .replace(Regex("[/\\\\:*?\"<>|]"), "_")
            .trim()
            .takeIf { it.isNotBlank() } ?: "download_${System.currentTimeMillis()}"

        val notificationManager = NotificationManagerCompat.from(context)
        val channelId = "fast_download_channel"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                channelId, "快速下载", NotificationManager.IMPORTANCE_LOW
            )
            notificationManager.createNotificationChannel(channel)
        }

        val notifyId = NOTIFICATION_ID_BASE + (Math.abs(safeFileName.hashCode()) % 10000)
        val builder = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle("正在下载: $safeFileName")
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setOngoing(true)
            .setOnlyAlertOnce(true)

        fun updateNotification(buildAction: NotificationCompat.Builder.() -> Unit) {
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
                builder.buildAction()
                notificationManager.notify(notifyId, builder.build())
            }
        }

        updateNotification {
            setProgress(100, 0, true)
            setContentText("解析下载地址...")
        }

        try {
            suspend fun fetchFile(attemptUrl: String, token: String, proxy: Boolean): File {
                val source = resolve(attemptUrl, token, proxy, safeFileName)
                val currentUrl = source.url
                val currentToken = source.token
                val contentLength = source.length
                val acceptRanges = source.range && contentLength >= 1024 * 1024
                val identity = MessageDigest.getInstance("SHA-256")
                    .digest(listOf(attemptUrl, safeFileName, token, proxy.toString()).joinToString("\u0000").toByteArray()).joinToString("") { "%02x".format(it) }
                val workDir = File(context.cacheDir, "download-$identity").apply { mkdirs() }
                val cacheFile = File(workDir, "payload")
                val metaFile = File(workDir, "parts.meta")
                // Multi-thread with resume
                if (acceptRanges) {
                    // Check meta file
                    var isResume = false
                    if (metaFile.exists()) {
                        val savedSource = metaFile.readText()
                        if (source.etag != null && savedSource == "${contentLength}:${source.etag}") {
                            isResume = true
                        }
                    }

                    if (!isResume) {
                        // Clean up old chunks and files
                        if (cacheFile.exists()) cacheFile.delete()
                        for (i in 0 until THREAD_COUNT) {
                            val chunkFile = File(workDir, "part$i")
                            if (chunkFile.exists()) chunkFile.delete()
                        }
                        metaFile.writeText("${contentLength}:${source.etag.orEmpty()}")
                    }

                    val chunkSize = contentLength / THREAD_COUNT
                    val downloadedBytes = AtomicLong(0)

                    // Calculate already downloaded bytes
                    for (i in 0 until THREAD_COUNT) {
                        val chunkFile = File(workDir, "part$i")
                        if (chunkFile.exists()) {
                            val end = if (i == THREAD_COUNT - 1) contentLength - 1 else (i + 1) * chunkSize - 1
                            val start = i * chunkSize
                            val expected = end - start + 1
                            if (chunkFile.length() > expected) {
                                chunkFile.delete() // Invalid size, restart chunk
                            } else {
                                downloadedBytes.addAndGet(chunkFile.length())
                            }
                        }
                    }

                    var lastBytes = downloadedBytes.get()
                    var lastTime = System.currentTimeMillis()

                    val progressJob = launch {
                        while (isActive) {
                            delay(1000)
                            val currentBytes = downloadedBytes.get()
                            val now = System.currentTimeMillis()
                            val speed = (currentBytes - lastBytes) * 1000 / max(1, now - lastTime)
                            lastBytes = currentBytes
                            lastTime = now
                            val progress = (currentBytes * 100 / contentLength).toInt()
                            val speedStr = formatBytes(speed) + "/s"
                            updateNotification {
                                setProgress(100, progress, false)
                                setContentText("$speedStr - 已下载 ${progress}%")
                            }
                        }
                    }

                    try {
                        coroutineScope {
                            (0 until THREAD_COUNT).map { i ->
                                async(Dispatchers.IO) {
                                    val start = i * chunkSize
                                    val end = if (i == THREAD_COUNT - 1) contentLength - 1 else (i + 1) * chunkSize - 1
                                    downloadChunk(currentUrl, currentToken, start, end, File(workDir, "part$i"), downloadedBytes, proxy)
                                }
                            }.awaitAll()
                        }
                    } catch (failure: RangeNotSupported) {
                        for (i in 0 until THREAD_COUNT) File(workDir, "part$i").delete()
                        metaFile.delete()
                        cacheFile.delete()
                        downloadSingle(currentUrl, currentToken, cacheFile, contentLength, proxy, safeFileName) { _, _ -> }
                        return verifyArchive(cacheFile, safeFileName)
                    } finally {
                        progressJob.cancel()
                    }

                    // Merge chunks
                    updateNotification {
                        setProgress(100, 100, true)
                        setContentText("正在合并文件...")
                    }

                    if (cacheFile.exists()) cacheFile.delete()
                    FileOutputStream(cacheFile).use { output ->
                        for (i in 0 until THREAD_COUNT) {
                            val chunkFile = File(workDir, "part$i")
                            if (chunkFile.exists()) {
                                FileInputStream(chunkFile).use { input ->
                                    input.copyTo(output)
                                }
                                chunkFile.delete()
                            }
                        }
                    }
                    metaFile.delete()
                } else {
                    cacheFile.delete()
                    metaFile.delete()

                    updateNotification {
                        setProgress(100, 0, contentLength <= 0)
                        setContentText("单线程下载中...")
                    }
                    downloadSingle(currentUrl, currentToken, cacheFile, contentLength, proxy, safeFileName) { current, total ->
                        if (total > 0) {
                            val progress = (current * 100 / total).toInt()
                            updateNotification {
                                setProgress(100, progress, false)
                                setContentText("已下载: ${formatBytes(current)}")
                            }
                        }
                    }
                }

                return verifyArchive(cacheFile, safeFileName)
            }

            val cacheFile = if (proxyUrl.isNotBlank() && proxyUrl != originalUrl) {
                try {
                    fetchFile(proxyUrl, "", true)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: IOException) {
                    updateNotification { setContentText("代理下载失败，正在使用 GitHub 直连…") }
                    fetchFile(originalUrl, originalToken, false)
                }
            } else {
                fetchFile(originalUrl, originalToken, false)
            }

            updateNotification {
                setProgress(100, 100, true)
                setContentText("正在保存到下载目录...")
            }

            val finalUri = moveToDownloads(context, cacheFile, safeFileName)
            cacheFile.delete()
            cacheFile.parentFile?.delete()

            val ext = File(safeFileName).extension.lowercase()
            var mimeType = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)
            if (mimeType == null) {
                if (ext == "apk") mimeType = "application/vnd.android.package-archive"
                else mimeType = "*/*"
            }
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(finalUri, mimeType)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            val pendingIntent = PendingIntent.getActivity(context, notifyId, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

            updateNotification {
                setContentTitle("下载完成: $safeFileName")
                setContentText("点击打开")
                setProgress(0, 0, false)
                setOngoing(false)
                setSmallIcon(android.R.drawable.stat_sys_download_done)
                setContentIntent(pendingIntent)
                setAutoCancel(true)
            }

            withContext(Dispatchers.Main) {
                Toast.makeText(context, "$safeFileName 下载完成", Toast.LENGTH_SHORT).show()
            }

        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (e: Exception) {
            e.printStackTrace()

            val resumeIntent = Intent(context, MainActivity::class.java).apply {
                action = "ACTION_RESUME_DOWNLOAD"
                putExtra("url", originalUrl)
                putExtra("fileName", fileName)
                putExtra("token", originalToken)
                putExtra("proxyUrl", proxyUrl)
                addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            }
            val resumePendingIntent = PendingIntent.getActivity(context, notifyId, resumeIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

            updateNotification {
                setContentTitle("下载暂停: $safeFileName")
                setContentText("网络问题，再次点击下载可继续: ${e.message}")
                setProgress(0, 0, false)
                setOngoing(false)
                setSmallIcon(android.R.drawable.stat_sys_warning)
                setContentIntent(resumePendingIntent)
                setAutoCancel(true)
            }
            withContext(Dispatchers.Main) {
                Toast.makeText(context, "下载异常，已暂停: ${e.message}", Toast.LENGTH_SHORT).show()
            }
        }
    }

    private data class DownloadSource(
        val url: String, val token: String, val length: Long, val range: Boolean, val etag: String?
    )

    private class RangeNotSupported : IOException()
    private class InvalidResponse(message: String) : IOException(message)

    private fun connection(url: String, token: String, proxy: Boolean = false): HttpURLConnection {
        val target = URL(url)
        if (target.protocol != "https" || target.userInfo != null) throw InvalidResponse("无效的下载地址")
        return (target.openConnection() as HttpURLConnection).apply {
            if (token.isNotBlank() && target.host in setOf("api.github.com", "raw.githubusercontent.com", "codeload.github.com")) {
                setRequestProperty("Authorization", "Bearer $token")
            }
            if (target.host == "api.github.com" && target.path.contains("/releases/assets/")) {
                setRequestProperty("Accept", "application/octet-stream")
            }
            setRequestProperty("User-Agent", "GitHub Manager Android/FastDownloader")
            setRequestProperty("Accept-Encoding", "identity")
            instanceFollowRedirects = false
            connectTimeout = if (proxy) 10_000 else 20_000
            readTimeout = if (proxy) 10_000 else 25_000
        }
    }

    private fun validateResponse(conn: HttpURLConnection, url: String, fileName: String, proxy: Boolean) {
        val contentType = conn.contentType.orEmpty().substringBefore(';')
        val mime = contentType.lowercase()
        val ext = fileName.substringAfterLast('.', "").lowercase()
        val archive = ext in setOf("apk", "zip", "gz", "7z", "rar", "aab", "jar", "ipa", "dmg", "exe", "msi")
        if ((archive && (mime.contains("html") || mime.contains("json") || mime.startsWith("text/"))) ||
            (proxy && mime.contains("html") && ext !in setOf("html", "htm", "xhtml")) ||
            (URL(url).host == "api.github.com" && URL(url).path.contains("/releases/assets/") && mime.contains("json"))) {
            throw InvalidResponse("服务器返回了网页或错误信息，无法保存为文件")
        }
    }

    private fun resolve(originalUrl: String, token: String, proxy: Boolean, fileName: String): DownloadSource {
        var url = originalUrl
        var activeToken = token
        var probeRange = true
        repeat(6) {
            val conn = connection(url, activeToken, proxy)
            try {
                if (probeRange) conn.setRequestProperty("Range", "bytes=0-63")
                val code = conn.responseCode
                val location = conn.getHeaderField("Location")
                if (code in 300..399 && !location.isNullOrBlank()) {
                    val next = URL(URL(url), location)
                    if (next.host != URL(url).host) activeToken = ""
                    url = next.toExternalForm()
                } else if (code == 416 && probeRange) {
                    probeRange = false
                } else {
                    if (code != 200 && code != 206) throw InvalidResponse("下载地址返回 HTTP $code")
                    validateResponse(conn, url, fileName, proxy)
                    val total = if (code == 206) {
                        conn.getHeaderField("Content-Range")?.substringAfterLast('/')?.toLongOrNull()
                    } else {
                        conn.getHeaderField("Content-Length")?.toLongOrNull()
                    }
                    val range = code == 206 && conn.getHeaderField("Content-Range").orEmpty().startsWith("bytes 0-")
                    val etag = conn.getHeaderField("ETag")?.takeUnless { it.startsWith("W/") }
                    return DownloadSource(url, activeToken, total ?: -1, range, etag)
                }
            } finally {
                conn.disconnect()
            }
        }
        throw InvalidResponse("下载地址重定向次数过多")
    }

    private fun verifyArchive(file: File, fileName: String): File {
        if (fileName.substringAfterLast('.', "").lowercase() in setOf("apk", "aab", "zip", "jar", "ipa")) {
            val valid = file.inputStream().use { input ->
                val first = input.read()
                val second = input.read()
                val third = input.read()
                val fourth = input.read()
                first == 0x50 && second == 0x4b && ((third == 3 && fourth == 4) || (third == 5 && fourth == 6))
            }
            if (!valid) {
                file.delete()
                throw InvalidResponse("下载内容不是有效的压缩文件")
            }
        }
        return file
    }

    private suspend fun downloadChunk(
        url: String, token: String, start: Long, end: Long, file: File, downloadedBytes: AtomicLong, proxy: Boolean,
    ) {
        val expected = end - start + 1
        val attempts = if (proxy) 1 else 3
        for (attempt in 0 until attempts) {
            currentCoroutineContext().ensureActive()
            if (file.length() == expected) return
            val offset = start + file.length()
            val conn = connection(url, token, proxy)
            try {
                conn.setRequestProperty("Range", "bytes=$offset-$end")
                val code = conn.responseCode
                if (code != 206 || !conn.getHeaderField("Content-Range").orEmpty().startsWith("bytes $offset-$end/")) {
                    throw RangeNotSupported()
                }
                conn.inputStream.use { input ->
                    FileOutputStream(file, true).use { output ->
                        val buffer = ByteArray(65536)
                        var remaining = end - offset + 1
                        while (remaining > 0) {
                            currentCoroutineContext().ensureActive()
                            val read = input.read(buffer, 0, minOf(buffer.size.toLong(), remaining).toInt())
                            if (read < 0) throw IOException("下载分段不完整")
                            output.write(buffer, 0, read)
                            remaining -= read
                            downloadedBytes.addAndGet(read.toLong())
                        }
                    }
                }
                return
            } catch (failure: IOException) {
                if (failure is RangeNotSupported || attempt == attempts - 1) throw failure
            } finally {
                conn.disconnect()
            }
            delay(500L shl attempt)
        }
    }

    private suspend fun downloadSingle(
        url: String, token: String, file: File, total: Long, proxy: Boolean, fileName: String,
        onProgress: (Long, Long) -> Unit
    ) {
        val attempts = if (proxy) 1 else 3
        for (attempt in 0 until attempts) {
            currentCoroutineContext().ensureActive()
            val conn = connection(url, token, proxy)
            try {
                val code = conn.responseCode
                if (code != 200) throw InvalidResponse("下载返回 HTTP $code")
                validateResponse(conn, url, fileName, proxy)
                val length = conn.getHeaderField("Content-Length")?.toLongOrNull() ?: total
                val written = conn.inputStream.use { input ->
                    FileOutputStream(file).use { output ->
                        val buffer = ByteArray(65536)
                        var count = 0L
                        var lastTime = System.currentTimeMillis()
                        while (true) {
                            currentCoroutineContext().ensureActive()
                            val read = input.read(buffer)
                            if (read < 0) break
                            output.write(buffer, 0, read)
                            count += read
                            val now = System.currentTimeMillis()
                            if (now - lastTime > 500) {
                                onProgress(count, length)
                                lastTime = now
                            }
                        }
                        count
                    }
                }
                if (length >= 0 && written != length) throw IOException("下载文件不完整")
                return
            } catch (failure: IOException) {
                if (failure is InvalidResponse || attempt == attempts - 1) throw failure
            } finally {
                conn.disconnect()
            }
            delay(500L shl attempt)
        }
    }

    private fun moveToDownloads(context: Context, source: File, fileName: String): Uri {
        val resolver = context.contentResolver
        val ext = File(fileName).extension.lowercase()
        var mimeType = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)
        if (mimeType == null) {
            if (ext == "apk") mimeType = "application/vnd.android.package-archive"
            else mimeType = "application/octet-stream"
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val contentValues = ContentValues().apply {
                put(MediaStore.MediaColumns.IS_PENDING, 1)
                put(MediaStore.MediaColumns.DISPLAY_NAME, fileName)
                put(MediaStore.MediaColumns.MIME_TYPE, mimeType)
                put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
            }
            val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, contentValues)
                ?: throw Exception("无法创建 MediaStore 记录")
            try {
                val output = resolver.openOutputStream(uri) ?: throw IOException("无法打开下载文件")
                output.use { target ->
                    FileInputStream(source).use { input -> input.copyTo(target) }
                }
                val published = ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }
                if (resolver.update(uri, published, null, null) != 1) throw IOException("无法发布下载文件")
                return uri
            } catch (failure: Exception) {
                runCatching { resolver.delete(uri, null, null) }
                throw failure
            }
        } else {
            val destDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
            if (!destDir.exists()) destDir.mkdirs()
            val destFile = File(destDir, fileName)
            source.copyTo(destFile, overwrite = true)
            return FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", destFile)
        }
    }

    private fun formatBytes(bytes: Long): String {
        if (bytes < 1024) return "$bytes B"
        val exp = (Math.log(bytes.toDouble()) / Math.log(1024.0)).toInt()
        val pre = "KMGTPE"[exp - 1]
        return String.format("%.1f %cB", bytes / Math.pow(1024.0, exp.toDouble()), pre)
    }
}
