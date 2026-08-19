package com.clipsync

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.widget.Toast

/**
 * Share → ClipSync. The one path that involves no clipboard permission at all,
 * because Android hands the text over directly.
 */
class ShareActivity : Activity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val text = intent?.getStringExtra(Intent.EXTRA_TEXT)
        if (text.isNullOrBlank()) {
            Toast.makeText(this, "Nothing to send", Toast.LENGTH_SHORT).show()
            finish()
            return
        }

        val prefs = Prefs(this)
        if (!prefs.configured) {
            Toast.makeText(this, "Pair ClipSync with your Mac first", Toast.LENGTH_LONG).show()
            startActivity(Intent(this, MainActivity::class.java))
            finish()
            return
        }

        Thread {
            val ok = Relay(prefs).postClip(text)
            runOnUiThread {
                Toast.makeText(
                    this,
                    if (ok) "Sent to your Mac" else "Could not reach your Mac",
                    Toast.LENGTH_SHORT,
                ).show()
                finish()
            }
        }.start()
    }
}
