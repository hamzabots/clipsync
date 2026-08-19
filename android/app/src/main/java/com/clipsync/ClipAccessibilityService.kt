package com.clipsync

import android.accessibilityservice.AccessibilityService
import android.view.accessibility.AccessibilityEvent

/**
 * Optional. Some builds treat a running accessibility service as focused
 * enough to release the clipboard without the overlay trick, and the service
 * also keeps the process resident on aggressive OEM battery managers.
 *
 * It requests no window content and reacts to no events — the class is
 * deliberately near-empty. All real work stays in SyncService.
 */
class ClipAccessibilityService : AccessibilityService() {

    override fun onServiceConnected() {
        super.onServiceConnected()
        running = true
        if (Prefs(this).enabled) SyncService.start(this)
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) = Unit

    override fun onInterrupt() = Unit

    override fun onDestroy() {
        running = false
        super.onDestroy()
    }

    companion object {
        @Volatile var running = false
            private set
    }
}
