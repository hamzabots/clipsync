package com.clipsync

import android.util.Log
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/**
 * Talks to the Mac relay: Server-Sent Events in, POST out.
 *
 * Hand-rolled on HttpURLConnection so the app carries no networking library —
 * the protocol is four lines of text and reconnection is a loop.
 */
class Relay(private val prefs: Prefs) {

    interface Listener {
        fun onConnected()
        fun onDisconnected(reason: String)
        fun onClip(text: String, fromName: String, fromId: String, host: String?)
    }

    @Volatile private var running = false
    private var thread: Thread? = null

    private fun base() = "http://${prefs.host}"

    fun start(listener: Listener) {
        if (running) return
        running = true
        thread = Thread({ loop(listener) }, "clipsync-sse").apply {
            isDaemon = true
            start()
        }
    }

    fun stop() {
        running = false
        thread?.interrupt()
        thread = null
    }

    private fun loop(listener: Listener) {
        var backoff = 2000L
        while (running) {
            var conn: HttpURLConnection? = null
            try {
                val q = "token=${enc(prefs.token)}&id=${enc(prefs.deviceId)}" +
                    "&name=${enc(prefs.deviceName)}&platform=android"
                conn = (URL("${base()}/api/stream?$q").openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    setRequestProperty("Accept", "text/event-stream")
                    connectTimeout = 8000
                    readTimeout = 0 // the stream is meant to stay open
                    doInput = true
                }

                if (conn.responseCode != 200) throw IllegalStateException("relay replied ${conn.responseCode}")

                listener.onConnected()
                backoff = 2000L

                BufferedReader(InputStreamReader(conn.inputStream)).use { reader ->
                    var event = "message"
                    val data = StringBuilder()
                    while (running) {
                        val line = reader.readLine() ?: break
                        when {
                            line.startsWith(":") -> Unit // keep-alive
                            line.startsWith("event:") -> event = line.substring(6).trim()
                            line.startsWith("data:") -> data.append(line.substring(5).trim())
                            line.isEmpty() -> {
                                if (data.isNotEmpty()) dispatch(event, data.toString(), listener)
                                event = "message"
                                data.setLength(0)
                            }
                        }
                    }
                }
                listener.onDisconnected("stream closed")
            } catch (e: Exception) {
                if (running) listener.onDisconnected(e.message ?: e.javaClass.simpleName)
            } finally {
                runCatching { conn?.disconnect() }
            }

            if (!running) break
            try {
                Thread.sleep(backoff)
            } catch (e: InterruptedException) {
                break
            }
            backoff = (backoff * 2).coerceAtMost(30_000L)
        }
    }

    private fun dispatch(event: String, data: String, listener: Listener) {
        try {
            when (event) {
                "clip" -> emitClip(JSONObject(data), listener)
                "hello" -> {
                    val clips = JSONObject(data).optJSONArray("clips") ?: return
                    // Adopt the newest clip on connect so a phone that was
                    // asleep catches up with whatever the Mac copied.
                    if (clips.length() > 0) emitClip(clips.getJSONObject(0), listener)
                }
            }
        } catch (e: Exception) {
            Log.w(TAG, "bad frame: ${e.message}")
        }
    }

    private fun emitClip(obj: JSONObject, listener: Listener) {
        val text = obj.optString("text")
        if (text.isEmpty()) return
        val from = obj.optJSONObject("from")
        listener.onClip(
            text,
            from?.optString("name") ?: "Mac",
            from?.optString("id") ?: "",
            from?.optString("host"),
        )
    }

    /** Sends a clip. Blocking — callers run it off the main thread. */
    fun postClip(text: String): Boolean {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL("${base()}/api/clip").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("X-ClipSync-Token", prefs.token)
                connectTimeout = 6000
                readTimeout = 6000
                doOutput = true
            }
            val from = JSONObject()
                .put("id", prefs.deviceId)
                .put("name", prefs.deviceName)
                .put("platform", "android")
            val body = JSONObject().put("text", text).put("from", from).toString()

            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(body) }
            conn.responseCode in 200..299
        } catch (e: Exception) {
            Log.w(TAG, "post failed: ${e.message}")
            false
        } finally {
            runCatching { conn?.disconnect() }
        }
    }

    private fun enc(s: String) = URLEncoder.encode(s, "UTF-8")

    companion object {
        private const val TAG = "ClipSyncRelay"
    }
}
