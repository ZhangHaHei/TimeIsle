package com.zhanghahei.timeisle

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.util.Base64
import android.widget.Toast
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.UUID
import org.json.JSONObject
import kotlin.concurrent.thread

class ShareActivity : Activity() {
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        if (intent.action != Intent.ACTION_SEND) return finish()
        val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.trim().orEmpty()
        val photo = intent.type?.startsWith("image/") == true
        if (!photo && text.isEmpty()) return finish()
        val title = text.lineSequence().first().take(80).ifEmpty { "分享的图片" }
        AlertDialog.Builder(this)
            .setTitle("保存到时光屿收件箱？")
            .setMessage(if (photo) "一张图片\n" + text.take(160) else text.take(200))
            .setNegativeButton("取消") { _, _ -> finish() }
            .setOnCancelListener { finish() }
            .setPositiveButton("保存") { _, _ ->
                thread {
                    val result = runCatching {
                        require(text.length <= 32000)
                        val json = JSONObject().put("title", title).put("note", if (text == title) "" else text)
                        if (photo) json.put("image", readImage())
                        val dir = File(filesDir, "incoming")
                        check(dir.mkdirs() || dir.isDirectory)
                        val id = UUID.randomUUID().toString()
                        val tmp = File(dir, "$id.tmp")
                        try {
                            tmp.writeText(json.toString())
                            check(tmp.renameTo(File(dir, "$id.json")))
                        } finally {
                            tmp.delete()
                        }
                    }
                    runOnUiThread {
                        val message = if (result.isSuccess) "已收下，下次打开时光屿可查看"
                            else "保存失败，请检查空间、文字长度或图片格式（JPEG、PNG、WebP，最大 4 MB）"
                        Toast.makeText(this, message, Toast.LENGTH_LONG).show()
                        finish()
                    }
                }
            }.show()
    }

    @Suppress("DEPRECATION")
    private fun readImage(): String {
        val uri = requireNotNull(intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
        require(uri.scheme == "content")
        val mime = contentResolver.getType(uri)
        require(mime in listOf("image/png", "image/jpeg", "image/webp"))
        val output = ByteArrayOutputStream()
        requireNotNull(contentResolver.openInputStream(uri)).use { input ->
            val buffer = ByteArray(8192)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                require(output.size() + count <= 4194304)
                output.write(buffer, 0, count)
            }
        }
        require(output.size() > 0)
        return "data:$mime;base64," + Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP)
    }
}
