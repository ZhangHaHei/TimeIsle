package com.zhanghahei.timeisle

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import android.text.InputType
import android.text.format.Formatter
import android.widget.TextView
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Toast
import java.io.File
import java.util.UUID
import kotlin.concurrent.thread
import org.json.JSONArray
import org.json.JSONObject

class ShareActivity : Activity() {
    private var delivery = UUID.randomUUID()
    private val queue get() = File(filesDir, "incoming")

    override fun onSaveInstanceState(state: Bundle) {
        state.putString("delivery", delivery.toString())
        super.onSaveInstanceState(state)
    }

    @Suppress("DEPRECATION")
    private fun streams(): List<Uri> {
        val multiple = intent.action == Intent.ACTION_SEND_MULTIPLE
        val supplied = if (multiple) {
            intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)?.toList().orEmpty()
        } else {
            listOfNotNull(intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
        }
        val clip = intent.clipData
        // Android can put the same grant in both places.
        val uris = if (supplied.isNotEmpty()) supplied else if (clip != null) {
            (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri }
        } else emptyList()
        require(uris.size <= ShareBatch.MAX_FILES) { "一次最多分享 8 个文件，请分批选择" }
        require(uris.isNotEmpty() || (!multiple && !intent.hasExtra(Intent.EXTRA_STREAM) &&
            intent.type?.startsWith("text/") == true)) { "没有可读取的文件，请重新分享" }
        return uris
    }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        if (intent.action != Intent.ACTION_SEND && intent.action != Intent.ACTION_SEND_MULTIPLE) return finish()
        state?.getString("delivery")?.let { delivery = UUID.fromString(it) }
        if (File(queue, "$delivery.share").isDirectory) return finish()
        val text: String
        val uris: List<Uri>
        try {
            uris = streams()
            text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.trim().orEmpty()
            require(text.length <= 32000) { "分享文字超过 32000 字符，请缩短后重试" }
            require(uris.isNotEmpty() || text.isNotEmpty()) { "没有可保存的文字或文件" }
        } catch (e: Exception) {
            val reason = if (e is IllegalArgumentException) e.message else "无法读取分享，请重新选择"
            Toast.makeText(this, reason, Toast.LENGTH_LONG).show()
            return finish()
        }
        thread {
            // Never traverse nested intents, request broad storage access or open a file:// URI.
            val sources = uris.mapIndexed { index, uri ->
                val info = if (uri.scheme == "content") runCatching {
                    val columns = arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
                    contentResolver.query(uri, columns, null, null, null)?.use { cursor ->
                        if (!cursor.moveToFirst()) return@use null
                        val name = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        val size = cursor.getColumnIndex(OpenableColumns.SIZE)
                        val raw = if (name >= 0 && !cursor.isNull(name)) cursor.getString(name) else null
                        val expected = if (size >= 0 && !cursor.isNull(size)) cursor.getLong(size) else null
                        Pair(raw, expected)
                    }
                }.getOrNull() else null
                val type = if (uri.scheme == "content") runCatching { contentResolver.getType(uri) }.getOrNull() else null
                val name = ShareBatch.displayName(info?.first, type ?: intent.type, index + 1)
                ShareBatch.Source(name, info?.second) {
                    require(uri.scheme == "content") { "需要可读取的系统分享文件" }
                    requireNotNull(contentResolver.openInputStream(uri)) { "文件不可用，请重新分享" }
                }
            }
            runOnUiThread {
                if (!isFinishing && !isDestroyed) confirm(text, sources)
            }
        }
    }

    private fun confirm(text: String, sources: List<ShareBatch.Source>) {
        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            val pad = (20 * resources.displayMetrics.density).toInt()
            setPadding(pad, 0, pad, 0)
        }
        if (sources.isNotEmpty()) body.addView(TextView(this).apply {
            this.text = "勾选的文件会存为一条收件。同一批相同文件只保留一份。单个最多 64 MiB，合计最多 128 MiB。"
        })
        val choices = sources.map { source ->
            CheckBox(this).apply {
                val size = source.expected?.takeIf { it > 0 }?.let { Formatter.formatShortFileSize(context, it) }
                this.text = if (size == null) source.name else source.name + " · " + size
                isChecked = true
                body.addView(this)
            }
        }
        val note = EditText(this).apply {
            hint = if (sources.isEmpty()) "文字或链接" else "补充说明（可选）"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
            maxLines = 5
            setText(text)
            body.addView(this)
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle("保存到时光屿收件箱")
            .setView(ScrollView(this).apply { addView(body) })
            .setNegativeButton("取消") { _, _ -> finish() }
            .setOnCancelListener { finish() }
            .setPositiveButton("保存", null).show()
        val save = dialog.getButton(AlertDialog.BUTTON_POSITIVE)
        fun busy(value: Boolean) {
            dialog.setCancelable(!value)
            save.isEnabled = !value
            save.text = if (value) "正在保存…" else "保存"
            dialog.getButton(AlertDialog.BUTTON_NEGATIVE).isEnabled = !value
            choices.forEach { it.isEnabled = !value }
            note.isEnabled = !value
        }
        save.setOnClickListener {
            val selected = sources.filterIndexed { index, _ -> choices[index].isChecked }
            val message = note.text.toString().trim()
            if (message.length > 32000 || (message.isEmpty() && selected.isEmpty())) {
                note.error = if (message.isEmpty()) "请勾选文件或输入文字" else "请缩短至 32000 字符以内"
                return@setOnClickListener
            }
            busy(true)
            thread {
                val result = runCatching {
                    ShareBatch.publish(queue, delivery, selected) { files ->
                        val title = message.lineSequence().first().take(80).trimEnd { it.isHighSurrogate() }
                            .ifBlank { files.first().name }
                        val item = JSONObject().put("title", title).put("note", if (message == title) "" else message)
                        if (files.isNotEmpty()) item.put("files", JSONArray().apply {
                            for (file in files) put(JSONObject().put("name", file.name)
                                .put("size", file.size).put("sha256", file.sha256))
                        })
                        item.toString()
                    }
                }
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    result.fold({ skipped ->
                        val extra = if (skipped > 0) "，已跳过 $skipped 个重复文件" else ""
                        Toast.makeText(this, "已暂存，打开时光屿后收件$extra", Toast.LENGTH_LONG).show()
                        dialog.dismiss()
                        finish()
                    }, { e ->
                        busy(false)
                        val reason = if (e is IllegalArgumentException) e.message else "请检查存储空间后重试"
                        AlertDialog.Builder(this).setTitle("本次分享未保存").setMessage(reason)
                            .setPositiveButton("重新选择", null).show()
                    })
                }
            }
        }
    }
}
