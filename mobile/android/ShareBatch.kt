package com.zhanghahei.timeisle

import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.io.InputStreamReader
import java.nio.charset.CodingErrorAction
import java.security.MessageDigest
import java.util.UUID

// Only generated names are used on disk. Provider names are display metadata.
internal object ShareBatch {
    const val MAX_FILES = 8
    const val MAX_FILE = 64L * 1024 * 1024
    const val MAX_BATCH = 128L * 1024 * 1024

    data class Source(val name: String, val expected: Long? = null, val open: () -> InputStream)
    data class Ref(val name: String, val size: Long, val sha256: String)

    private val mimeExtensions = mapOf(
        "application/pdf" to "pdf", "text/plain" to "txt", "text/markdown" to "md",
        "image/jpeg" to "jpg", "image/png" to "png", "image/webp" to "webp",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document" to "docx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" to "xlsx",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation" to "pptx"
    )
    private val unsafe = Regex("""[\p{Cc}\p{Cs}<>:"/\\|?*\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]""")
    private val device = Regex("""(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³])""", RegexOption.IGNORE_CASE)

    fun displayName(raw: String?, mime: String?, index: Int): String {
        val name = raw.orEmpty().trim().ifEmpty { "分享文件 $index" }
        val suffix = name.substringAfterLast('.', "")
        val ext = mimeExtensions[mime?.lowercase()]
        return if (suffix.isEmpty() && ext != null) "$name.$ext" else name
    }

    private fun extension(name: String): String {
        val stem = name.substringBeforeLast('.', "")
        require(name.codePointCount(0, name.length) <= 120 && name == name.trim() &&
            !unsafe.containsMatchIn(name) && stem.any { it != '.' && !it.isWhitespace() } &&
            !device.matches(stem.substringBefore('.').trimEnd())) { "文件名无效，请先改名" }
        return name.substringAfterLast('.').lowercase().also {
            require(it == "jpeg" || it in mimeExtensions.values) { "不支持此格式，请重新选择" }
        }
    }

    private fun validate(file: File, ext: String) {
        if (ext == "txt" || ext == "md") {
            val decoder = Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
            try {
                InputStreamReader(file.inputStream(), decoder).use { reader ->
                    val buf = CharArray(8192)
                    while (true) {
                        val n = reader.read(buf)
                        if (n < 0) break
                        for (i in 0 until n) require(buf[i] != '\u0000') { "请使用 UTF-8 纯文本" }
                    }
                }
            } catch (_: java.nio.charset.CharacterCodingException) {
                throw IllegalArgumentException("请使用 UTF-8 纯文本")
            }
            return
        }
        val header = ByteArray(12)
        val count = file.inputStream().use { it.read(header) }
        val prefix = String(header, 0, count, Charsets.ISO_8859_1)
        val valid = when (ext) {
            "pdf" -> prefix.startsWith("%PDF-")
            "jpg", "jpeg" -> prefix.startsWith("\u00ff\u00d8\u00ff")
            "png" -> prefix.startsWith("\u0089PNG\r\n\u001a\n")
            "webp" -> count == 12 && prefix.startsWith("RIFF") && prefix.endsWith("WEBP")
            "docx", "xlsx", "pptx" -> prefix.startsWith("PK\u0003\u0004")
            else -> false
        }
        require(valid) { "内容与扩展名不符" }
    }

    private fun copy(input: Source, tmp: File): Ref {
        val ext = extension(input.name)
        val expected = input.expected?.takeIf { it > 0 }
        require(expected == null || expected <= MAX_FILE) { "单个文件不能超过 64 MiB" }
        val hash = MessageDigest.getInstance("SHA-256")
        var size = 0L
        input.open().use { src ->
            FileOutputStream(tmp).use { dest ->
                val buffer = ByteArray(65536)
                while (true) {
                    val n = src.read(buffer)
                    if (n < 0) break
                    require(n > 0) { "读取中断，请重新分享" }
                    size += n
                    require(size <= MAX_FILE) { "单个文件不能超过 64 MiB" }
                    hash.update(buffer, 0, n)
                    dest.write(buffer, 0, n)
                }
                dest.fd.sync()
            }
        }
        require(size > 0) { "文件为空" }
        require(expected == null || expected == size) { "文件大小已变化或读取不完整，请重新分享" }
        validate(tmp, ext)
        return Ref(input.name, size, hash.digest().joinToString("") { "%02x".format(it) })
    }

    // Publish the files and their manifest together. The main app ignores staging directories.
    fun publish(root: File, id: UUID, sources: List<Source>, manifest: (List<Ref>) -> String): Int {
        require(sources.size <= MAX_FILES) { "一次最多选择 8 个文件" }
        check(root.mkdirs() || root.isDirectory)
        val destination = File(root, "$id.share")
        if (destination.isDirectory) return 0
        // A killed process may leave an unpublished draft. Never touch a committed batch.
        val cutoff = System.currentTimeMillis() - 24L * 60 * 60 * 1000
        root.listFiles()?.filter {
            it.isDirectory && it.name.matches(Regex("[0-9a-f-]{36}\\.tmp")) && it.lastModified() in 1 until cutoff
        }?.forEach { it.deleteRecursively() }
        val staging = File(root, UUID.randomUUID().toString() + ".tmp")
        check(staging.mkdir())
        try {
            val refs = linkedMapOf<String, Ref>()
            var size = 0L
            val tmp = File(staging, "partial")
            for ((index, src) in sources.withIndex()) {
                val ref = try {
                    copy(src, tmp)
                } catch (e: Exception) {
                    val reason = when (e) {
                        is IllegalArgumentException -> e.message
                        is SecurityException -> "没有读取权限，请重新分享"
                        else -> "读取或保存失败，请检查权限和空间"
                    }
                    throw IllegalArgumentException("第 "+(index+1)+" 个文件「"+src.name.take(70)+"」"+reason)
                }
                if (refs.containsKey(ref.sha256)) {
                    check(tmp.delete())
                    continue
                }
                size += ref.size
                require(size <= MAX_BATCH) { "去重后超过 128 MiB，请减少所选文件" }
                check(tmp.renameTo(File(staging, ref.sha256+".bin")))
                refs[ref.sha256] = ref
            }
            FileOutputStream(File(staging, "share.json")).use {
                it.write(manifest(refs.values.toList()).toByteArray(Charsets.UTF_8))
                it.fd.sync()
            }
            check(staging.renameTo(destination))
            return sources.size - refs.size
        } finally {
            if (staging.exists()) staging.deleteRecursively()
        }
    }
}
