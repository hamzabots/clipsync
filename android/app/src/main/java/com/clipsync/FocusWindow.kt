package com.clipsync

import android.content.Context
import android.graphics.PixelFormat
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.view.WindowManager

/**
 * Borrows window focus for a few milliseconds.
 *
 * Android 10 stopped letting background apps read the clipboard: the platform
 * checks whether the calling UID owns the focused window. A change *listener*
 * still fires, so the app knows a copy happened — it just cannot see what.
 *
 * A one-pixel focusable overlay closes that gap. It takes focus, the read
 * succeeds, and it comes straight back off. The user sees nothing; the window
 * is a single transparent pixel in the corner and lives for about a frame.
 *
 * Requires "Display over other apps". Without it, [withFocus] reports failure
 * and the caller falls back to a manual path.
 */
object FocusWindow {

    private val main = Handler(Looper.getMainLooper())
    private const val FOCUS_TIMEOUT_MS = 600L

    fun available(context: Context): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context)

    /**
     * Runs [block] while this app holds window focus. [block] receives false
     * when focus could not be taken, and always runs exactly once.
     */
    fun withFocus(context: Context, block: (Boolean) -> Unit) {
        if (!available(context)) {
            main.post { block(false) }
            return
        }
        main.post { grab(context, block) }
    }

    private fun grab(context: Context, block: (Boolean) -> Unit) {
        val wm = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
        var finished = false
        var view: View? = null

        fun finish(gotFocus: Boolean) {
            if (finished) return
            finished = true
            view?.let { runCatching { wm.removeViewImmediate(it) } }
            block(gotFocus)
        }

        val grabber = object : View(context) {
            override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
                super.onWindowFocusChanged(hasWindowFocus)
                if (hasWindowFocus) finish(true)
            }
        }
        view = grabber

        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        else
            @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_SYSTEM_ALERT

        // Deliberately NOT flagged FLAG_NOT_FOCUSABLE — taking focus is the
        // entire point. FLAG_NOT_TOUCH_MODAL keeps taps flowing to the app
        // underneath so nothing feels frozen.
        val params = WindowManager.LayoutParams(
            1, 1, type,
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = 0
            y = 0
        }

        try {
            wm.addView(grabber, params)
        } catch (e: Exception) {
            finish(false)
            return
        }

        // Some builds never deliver focus to an overlay. Do not hang on it.
        main.postDelayed({ finish(false) }, FOCUS_TIMEOUT_MS)
    }
}
