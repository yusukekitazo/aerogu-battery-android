package jp.aerogu.battery

import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.zip.ZipInputStream

/** Talks to api.github.com only. Call from a worker thread. */
class Github(private val token: String) {

    class Reply(val status: Int, val body: String)

    private fun open(path: String): HttpURLConnection {
        require(path.startsWith("/") && !path.startsWith("//")) { "bad path" }
        val url = URL("https://api.github.com$path")
        require(url.host == "api.github.com") { "bad host" }
        return (url.openConnection() as HttpURLConnection).apply {
            connectTimeout = 15_000
            readTimeout = 30_000
            useCaches = false
            setRequestProperty("Authorization", "Bearer $token")
            setRequestProperty("Accept", "application/vnd.github+json")
            setRequestProperty("X-GitHub-Api-Version", "2022-11-28")
            setRequestProperty("User-Agent", "aerogu-battery-android")
        }
    }

    fun request(method: String, path: String, body: String?): Reply {
        require(method in setOf("GET", "POST", "PATCH")) { "bad method" }
        val connection = open(path)
        return try {
            connection.requestMethod = method
            if (body != null) {
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { it.write(body.toByteArray()) }
            }
            val status = connection.responseCode
            val stream = if (status < 400) connection.inputStream else connection.errorStream
            Reply(status, stream?.use { it.readBytes().toString(Charsets.UTF_8) }.orEmpty())
        } finally {
            connection.disconnect()
        }
    }

    /** Unpacks the UF2 files of a workflow artifact into [folder] and names them. */
    fun download(repo: String, artifact: Long, digest: String?, folder: File): List<String> {
        require(Regex("[\\w.-]+/[\\w.-]+").matches(repo)) { "bad repository" }
        val redirect = open("/repos/$repo/actions/artifacts/$artifact/zip")
        redirect.instanceFollowRedirects = false
        val location = try {
            if (redirect.responseCode != 302) {
                throw IOException("FWをダウンロードできません (${redirect.responseCode})")
            }
            redirect.getHeaderField("Location")
        } finally {
            redirect.disconnect()
        }
        // The signed storage URL must not be sent the GitHub token.
        val url = URL(location)
        if (url.protocol != "https") throw IOException("FWの保存先が安全ではありません")
        val storage = url.openConnection() as HttpURLConnection
        storage.connectTimeout = 15_000
        storage.readTimeout = 60_000
        folder.deleteRecursively()
        folder.mkdirs()
        val archive = File(folder, "firmware.zip")
        return try {
            storage.inputStream.use { input -> archive.outputStream().use { input.copyTo(it) } }
            // GitHub says what the file must hash to.
            val hash = MessageDigest.getInstance("SHA-256").digest(archive.readBytes())
                .joinToString("") { "%02x".format(it) }
            if (digest != null && digest != "sha256:$hash") {
                throw IOException("ダウンロードしたFWが壊れています。もう一度試してください")
            }
            ZipInputStream(archive.inputStream()).use { zip ->
                generateSequence { zip.nextEntry }
                    .filter { !it.isDirectory && it.name.endsWith(".uf2", ignoreCase = true) }
                    .map { entry ->
                        val name = entry.name.substringAfterLast('/').substringAfterLast('\\')
                        val bytes = zip.readBytes()
                        Uf2.check(bytes)?.let { throw IOException("$name: $it") }
                        File(folder, name).writeBytes(bytes)
                        name
                    }.toList().sorted()
            }
        } finally {
            archive.delete()
            storage.disconnect()
        }
    }
}
