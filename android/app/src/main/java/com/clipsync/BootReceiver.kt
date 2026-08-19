package com.clipsync

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Brings the link back after a restart, if it was on when the phone went down. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != Intent.ACTION_BOOT_COMPLETED) return
        val prefs = Prefs(context)
        if (prefs.enabled && prefs.configured) SyncService.start(context)
    }
}
