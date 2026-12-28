package jp.aerogu.battery

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Environment
import android.os.SystemClock
import android.os.storage.StorageManager
import android.os.storage.StorageVolume
import android.provider.DocumentsContract
import java.io.File
import java.io.IOException
import java.util.concurrent.SynchronousQueue
import java.util.concurrent.TimeUnit

/**
 * Copies a UF2 file to the bootloader's USB drive. Runs on a worker thread.
 * The drive permission is asked once per drive and then kept by Android.
 */
class Flasher(
    private val activity: Activity,
    private val askPermission: (Intent) -> Unit,
    private val progress: (String) -> Unit
) {
    private val answers = SynchronousQueue<Uri>()

    /** Hand over the result of the permission dialog ([Uri.EMPTY] = refused). */
    fun answer(uri: Uri) { answers.offer(uri, 1, TimeUnit.SECONDS) }

    @Volatile private var stopped = false

    /** Ends the wait for a drive. Called while the worker thread is inside [flash]. */
    fun stop() { stopped = true }

    fun flash(file: File): String {
        stopped = false
        val data = file.readBytes()
        Uf2.check(data)?.let { throw IOException(it) }
        val end = SystemClock.elapsedRealtime() + WAIT_MS
        val refused = mutableSetOf<String>()
        while (SystemClock.elapsedRealtime() < end) {
            if (stopped) throw IOException("中止しました")
            for (volume in drives()) {
                val id = volume.uuid ?: continue
                if (id in refused) continue
                val root = granted(id) ?: request(volume) ?: run { refused += id; null } ?: continue
                val info = boardInfo(root) ?: continue
                Uf2.boardProblem(info, data)?.let { throw IOException(it) }
                progress("書き込んでいます… ケーブルを抜かないでください")
                return write(root, file.name, data)
            }
            if (refused.isNotEmpty()) throw IOException("ドライブの使用が許可されませんでした")
            Thread.sleep(500)
        }
        throw IOException("キーボードのドライブが見つかりませんでした。書き込みモードとケーブルを確認してください。")
    }

    private fun drives(): List<StorageVolume> =
        activity.getSystemService(StorageManager::class.java).storageVolumes.filter {
            it.isRemovable && !it.isPrimary && it.state == Environment.MEDIA_MOUNTED
        }

    private fun granted(id: String): Uri? = activity.contentResolver.persistedUriPermissions
        .firstOrNull { it.isWritePermission && treeId(it.uri).equals("$id:", ignoreCase = true) }?.uri

    private fun treeId(uri: Uri): String = try {
        DocumentsContract.getTreeDocumentId(uri)
    } catch (e: IllegalArgumentException) {
        ""
    }

    private fun request(volume: StorageVolume): Uri? {
        progress("「このフォルダを使用」を押して、キーボードのドライブを許可してください")
        askPermission(volume.createOpenDocumentTreeIntent())
        val uri = answers.poll(3, TimeUnit.MINUTES) ?: return null
        if (uri == Uri.EMPTY || !treeId(uri).equals("${volume.uuid}:", ignoreCase = true)) return null
        val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        activity.contentResolver.takePersistableUriPermission(uri, flags)
        return uri
    }

    /** Every UF2 bootloader has INFO_UF2.TXT; an ordinary USB stick does not (null). */
    private fun boardInfo(root: Uri): String? {
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(root, treeId(root))
        val columns = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME
        )
        return try {
            val id = activity.contentResolver.query(children, columns, null, null, null)?.use { c ->
                generateSequence { if (c.moveToNext()) c.getString(0) to c.getString(1) else null }
                    .firstOrNull { it.second.equals("INFO_UF2.TXT", ignoreCase = true) }?.first
            } ?: return null
            activity.contentResolver
                .openInputStream(DocumentsContract.buildDocumentUriUsingTree(root, id))
                ?.use { it.readBytes().toString(Charsets.US_ASCII) }
        } catch (e: Exception) {
            null // Not readable yet or already unplugged: look again.
        }
    }

    private fun write(root: Uri, name: String, data: ByteArray): String {
        val folder = DocumentsContract.buildDocumentUriUsingTree(root, treeId(root))
        val target = DocumentsContract.createDocument(
            activity.contentResolver, folder, "application/octet-stream", name
        ) ?: throw IOException("ドライブに書き込めません")
        var sent = 0
        var last = false
        try {
            activity.contentResolver.openFileDescriptor(target, "w")!!.use { descriptor ->
                val out = java.io.FileOutputStream(descriptor.fileDescriptor)
                while (sent < data.size) {
                    val n = minOf(16 * 1024, data.size - sent)
                    last = sent + n == data.size
                    out.write(data, sent, n)
                    sent += n
                    progress("書き込んでいます… ${sent * 100L / data.size}%")
                }
                descriptor.fileDescriptor.sync()
            }
        } catch (e: Exception) {
            // The keyboard restarts as soon as it has every block, which makes
            // the drive vanish while Android is still finishing the file, or even while the
            // last piece is on its way. Whether it did restart is seen below.
            if (!last) throw IOException("書き込みが途中で止まりました。もう一度やり直してください。", e)
        }
        progress("キーボードの再起動を待っています…")
        val end = SystemClock.elapsedRealtime() + 40_000
        while (SystemClock.elapsedRealtime() < end) {
            if (drives().none { it.uuid.equals(treeId(root).removeSuffix(":"), ignoreCase = true) }) {
                return "$name を書き込み、キーボードが再起動しました。"
            }
            Thread.sleep(500)
        }
        throw IOException("書き込みましたが、再起動を確認できません。キーが動くか確かめてください。")
    }

    private companion object {
        const val WAIT_MS = 5 * 60 * 1000L
    }
}
