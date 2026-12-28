package com.zhanghahei.timeisle

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.util.Base64
import android.webkit.MimeTypeMap
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import java.io.OutputStream
import java.util.concurrent.Executors
import org.json.JSONObject

// No filesystem path or URI is accepted from the web page. Each export needs a
// new document grant from the system picker. The worker owns the output stream.
internal object TimeIsleFiles {
    private const val PART = 192 * 1024
    private class Save(val id: String, val size: Int, val reply: JavaScriptReplyProxy) {
        var destination: Uri? = null
        var offset = 0
        var writing = false
        var stream: OutputStream? = null
        fun close() {
            val out = stream
            stream = null
            out?.close()
        }
    }

    fun attach(activity: ComponentActivity, web: WebView, origins: Set<String>) {
        val worker = Executors.newSingleThreadExecutor()
        var current: Save? = null
        var choosing = false
        fun respond(reply: JavaScriptReplyProxy, id: String, status: String, offset: Int = 0) {
            if (activity.isDestroyed) return
            runCatching {
                reply.postMessage(JSONObject().put("id", id).put("status", status)
                    .put("offset", offset).toString())
            }
        }
        fun discard() {
            val old = current ?: return
            current = null
            worker.execute { runCatching { old.close() } }
        }
        val picker = activity.activityResultRegistry.register(
            "timeisle.create.attachment", ActivityResultContracts.StartActivityForResult()
        ) { result ->
            choosing = false
            val saving = current ?: return@register
            val uri = result.data?.data
            when {
                result.resultCode == Activity.RESULT_CANCELED -> {
                    current = null
                    respond(saving.reply, saving.id, "cancel")
                }
                result.resultCode != Activity.RESULT_OK || uri?.scheme != "content" -> {
                    current = null
                    respond(saving.reply, saving.id, "error")
                }
                else -> {
                    saving.destination = uri
                    respond(saving.reply, saving.id, "ok")
                }
            }
        }
        activity.lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onDestroy(owner: LifecycleOwner) {
                picker.unregister()
                discard()
                worker.shutdown()
            }
        })

        WebViewCompat.addWebMessageListener(web, "TimeIsleFiles", origins) { _, message, _, main, reply ->
            if (!main || activity.isDestroyed) return@addWebMessageListener
            val cmd = runCatching { JSONObject(message.data ?: "") }.getOrNull() ?: return@addWebMessageListener
            val id = cmd.optString("id")
            if (!id.matches(Regex("[0-9a-f-]{36}"))) return@addWebMessageListener
            val saving = current
            when (cmd.optString("action")) {
                "choose" -> {
                    val name = cmd.optString("name")
                    val size = cmd.optInt("size")
                    // Only the complete JSON backup can exceed the single-attachment limit.
                    val limit = if (name.startsWith("TimeIsle-") && name.endsWith(".json"))
                        208L * 1024 * 1024 else ShareBatch.MAX_FILE
                    if (choosing || saving != null || size.toLong() !in 1L..limit ||
                        name.isBlank() || name.length > 240 || name.any { it == '/' || it == '\\' || it.isISOControl() }) {
                        respond(reply, id, "error")
                        return@addWebMessageListener
                    }
                    current = Save(id, size, reply)
                    choosing = true
                    val ext = name.substringAfterLast('.', "").lowercase()
                    try {
                        picker.launch(Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
                            putExtra(Intent.EXTRA_TITLE, name)
                        })
                    } catch (_: Exception) {
                        choosing = false
                        current = null
                        respond(reply, id, "error")
                    }
                }
                "abort" -> if (saving?.id == id) discard()
                "write" -> {
                    val uri = saving?.destination
                    val content = cmd.optString("bytes")
                    if (saving == null || saving.id != id || uri == null || saving.writing ||
                        cmd.optInt("offset", -1) != saving.offset || content.length !in 1..(PART / 3 * 4)) {
                        respond(reply, id, "error")
                        return@addWebMessageListener
                    }
                    saving.writing = true
                    val count = minOf(PART, saving.size - saving.offset)
                    val next = saving.offset + count
                    worker.execute {
                        val ok = runCatching {
                            val bytes = Base64.decode(content, Base64.NO_WRAP)
                            require(bytes.size == count)
                            val out = saving.stream ?: requireNotNull(
                                activity.contentResolver.openOutputStream(uri, "wt")
                            ).also { saving.stream = it }
                            out.write(bytes)
                            if (next == saving.size) saving.close()
                        }.isSuccess
                        activity.runOnUiThread {
                            if (current !== saving) return@runOnUiThread
                            if (!ok) {
                                discard()
                                respond(reply, id, "error")
                            } else {
                                saving.writing = false
                                saving.offset = next
                                if (next == saving.size) current = null
                                respond(reply, id, "ok", next)
                            }
                        }
                    }
                }
            }
        }
    }
}
