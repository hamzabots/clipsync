package com.clipsync

import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

/**
 * The always-works path: pull down the shade, tap once, clipboard goes to the
 * Mac. Costs a tap, but needs nothing granted and cannot be broken by an OEM
 * battery policy.
 */
class SendTile : TileService() {

    override fun onStartListening() {
        qsTile?.apply {
            state = if (Prefs(this@SendTile).configured) Tile.STATE_INACTIVE else Tile.STATE_UNAVAILABLE
            label = "Send clipboard"
            updateTile()
        }
    }

    override fun onClick() {
        // A tile click gives this app focus briefly, which is often enough on
        // its own; SyncService still escalates if it is not.
        SyncService.sendNow(applicationContext)
    }
}
