package com.zhanghahei.timeisle

import java.io.ByteArrayInputStream
import java.io.File
import java.io.InputStream
import java.nio.file.Files
import java.util.UUID

// JVM-only fixtures exercise the exact same file processing as the Android activity.
fun main() {
    val root = Files.createTempDirectory("timeisle-share").toFile()
    val pdf = "%PDF-1.7\n".toByteArray() + ByteArray(5 * 1024 * 1024) { 65 }
    val png = byteArrayOf(-119, 80, 78, 71, 13, 10, 26, 10)
    fun file(name: String, bytes: ByteArray) = ShareBatch.Source(name) { ByteArrayInputStream(bytes) }
    val first = file("学习资料.pdf", pdf)
    val photo = file("图.png", png)
    try {
        check(ShareBatch.displayName(null, "application/pdf", 3) == "分享文件 3.pdf")
        check(ShareBatch.displayName("课表", "text/markdown", 1) == "课表.md")
        check(ShareBatch.displayName("图.png", "text/plain", 1) == "图.png")
        val id = UUID.randomUUID()
        val ready = File(root, "$id.share")
        var received = emptyList<ShareBatch.Ref>()
        val skipped = ShareBatch.publish(root, id, listOf(first, photo, file("副本.pdf", pdf))) { refs ->
            check(!ready.exists())
            received = refs
            "fixture"
        }
        check(skipped == 1 && received.map { it.name } == listOf("学习资料.pdf", "图.png"))
        check(File(ready, "share.json").readText() == "fixture")
        check(ready.listFiles()!!.size == 3)
        check(received.first().sha256.matches(Regex("[a-f0-9]{64}")))
        check(File(ready, received.first().sha256 + ".bin").readBytes().contentEquals(pdf))
        ShareBatch.publish(root, id, listOf(first)) { error("repeated delivery") }
        fun reject(batch: List<ShareBatch.Source>, reason: String) {
            val failed = runCatching { ShareBatch.publish(root, UUID.randomUUID(), batch) { "unexpected" } }
            check(failed.exceptionOrNull()?.message?.contains(reason) == true) { "expected $reason" }
            check(root.listFiles()!!.toList() == listOf(ready))
        }
        reject(List(9) { photo }, "8")
        reject(listOf(photo, file("伪装.pdf", png)), "伪装.pdf")
        reject(listOf(photo, file("../图.png", png)), "文件名")
        reject(listOf(file("COM1.pdf", pdf)), "文件名")
        reject(listOf(file("空.txt", byteArrayOf())), "文件为空")
        reject(listOf(file("不支持.zip", pdf)), "不支持此格式")
        reject(listOf(file("错误.md", byteArrayOf(-64, -81))), "UTF-8")
        reject(listOf(file("空白.txt", byteArrayOf(65, 0))), "UTF-8")
        reject(listOf(photo, ShareBatch.Source("保密.pdf") { throw SecurityException() }), "权限")
        reject(listOf(photo, ShareBatch.Source("截断.pdf", 600) {
            ByteArrayInputStream("%PDF-1.7".toByteArray())
        }), "读取不完整")
        reject(listOf(ShareBatch.Source("太大.pdf", ShareBatch.MAX_FILE + 1) {
            error("should reject before opening")
        }), "64 MiB")
        val tooBig = ShareBatch.Source("超限.pdf") {
            object : InputStream() {
                override fun read(): Int = 65
                override fun read(b: ByteArray, off: Int, len: Int): Int = len
            }
        }
        reject(listOf(tooBig), "64 MiB")
        val interrupted = runCatching {
            ShareBatch.publish(root, UUID.randomUUID(), listOf(photo)) { error("interrupted") }
        }
        check(interrupted.isFailure && root.listFiles()!!.toList() == listOf(ready))
        val another = UUID.randomUUID()
        ShareBatch.publish(root, another, listOf(file("笔记.md", "中文".toByteArray()), photo)) { "ok" }
        check(File(root, "$another.share").isDirectory)
        println("PASS Android shared-file processing on JVM: mixed selection, size, duplicate, malformed, permission, interrupted manifest and retry")
    } finally {
        root.deleteRecursively()
    }
}
