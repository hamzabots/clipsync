package com.clipsync

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Handler
import android.os.Looper

/**
 * Reads and writes the system clipboard, escalating only as far as it has to.
 *
 * The ladder, in order of preference:
 *   1. Read directly. Works whenever ClipSync happens to hold focus.
 *   2. Borrow focus with a one-pixel overlay, then read. Works in the
 *      background, and is the case that matters.
 *   3. Give up and report it, so the caller can fall back to the tile or the
 *      notification action.
 */
object ClipboardBridge {

    private val main = Handler(Looper.getMainLooper())

    enum class Method { DIRECT, FOCUS_WINDOW, UNAVAILABLE }

    data class Result(val text: String?, val method: Method)

    private fun manager(context: Context) =
        context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager

    /** Synchronous read. Returns null when the platform withholds the content. */
    private fun readDirect(context: Context): String? = try {
        val clip = manager(context).primaryClip
        if (clip == null || clip.itemCount == 0) null
        else clip.getItemAt(0).coerceToText(context)?.toString()?.takeIf { it.isNotEmpty() }
    } catch (e: SecurityException) {
        null
    }

    /** Reads the clipboard, taking focus if that is what it takes. */
    fun read(context: Context, callback: (Result) -> Unit) {
        readDirect(context)?.let {
            main.post { callback(Result(it, Method.DIRECT)) }
            return
        }
        FocusWindow.withFocus(context) { gotFocus ->
            if (!gotFocus) {
                callback(Result(null, Method.UNAVAILABLE))
            } else {
                // The read has to happen while the overlay still holds focus,
                // which is why it runs inside the callback rather than after.
                callback(Result(readDirect(context), Method.FOCUS_WINDOW))
            }
        }
    }

    /**
     * Writes to the clipboard. Background writes are accepted on most builds;
     * where they are not, the same focus trick applies.
     */
    fun write(context: Context, text: String, callback: (Boolean) -> Unit = {}) {
        val clip = ClipData.newPlainText("ClipSync", text)
        val ok = runCatching { manager(context).setPrimaryClip(clip) }.isSuccess
        if (ok && readDirect(context) == text) {
            main.post { callback(true) }
            return
        }
        FocusWindow.withFocus(context) { gotFocus ->
            val wrote = gotFocus &&
                runCatching { manager(context).setPrimaryClip(clip) }.isSuccess
            callback(wrote || ok)
        }
    }

    /**
     * A clipboard change fires this even in the background — only the content
     * is withheld. That makes it the trigger for the whole phone-to-Mac path.
     */
    fun watch(context: Context, onChange: () -> Unit): ClipboardManager.OnPrimaryClipChangedListener {
        val listener = ClipboardManager.OnPrimaryClipChangedListener { onChange() }
        manager(context).addPrimaryClipChangedListener(listener)
        return listener
    }

    fun unwatch(context: Context, listener: ClipboardManager.OnPrimaryClipChangedListener) {
        runCatching { manager(context).removePrimaryClipChangedListener(listener) }
    }
}
