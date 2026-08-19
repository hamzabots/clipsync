package com.clipsync

import android.content.Context
import android.content.SharedPreferences
import java.util.UUID

/** Everything the app needs to remember, in one place. */
class Prefs(context: Context) {

    private val sp: SharedPreferences =
        context.getSharedPreferences("clipsync", Context.MODE_PRIVATE)

    var host: String
        get() = sp.getString(KEY_HOST, "") ?: ""
        set(v) = sp.edit().putString(KEY_HOST, v).apply()

    var token: String
        get() = sp.getString(KEY_TOKEN, "") ?: ""
        set(v) = sp.edit().putString(KEY_TOKEN, v).apply()

    var deviceName: String
        get() = sp.getString(KEY_NAME, null) ?: android.os.Build.MODEL
        set(v) = sp.edit().putString(KEY_NAME, v).apply()

    var autoSend: Boolean
        get() = sp.getBoolean(KEY_AUTO_SEND, true)
        set(v) = sp.edit().putBoolean(KEY_AUTO_SEND, v).apply()

    var autoCopy: Boolean
        get() = sp.getBoolean(KEY_AUTO_COPY, true)
        set(v) = sp.edit().putBoolean(KEY_AUTO_COPY, v).apply()

    var enabled: Boolean
        get() = sp.getBoolean(KEY_ENABLED, false)
        set(v) = sp.edit().putBoolean(KEY_ENABLED, v).apply()

    /** Stable id so the relay can tell this phone apart across restarts. */
    val deviceId: String
        get() {
            var id = sp.getString(KEY_ID, null)
            if (id == null) {
                id = "android-" + UUID.randomUUID().toString().take(8)
                sp.edit().putString(KEY_ID, id).apply()
            }
            return id
        }

    val configured: Boolean get() = host.isNotEmpty() && token.isNotEmpty()

    /**
     * Accepts the URL the relay prints, e.g.
     * `http://192.168.68.102:4477/#t=abc123`, and pulls out both halves.
     */
    fun applySetupLink(raw: String): Boolean {
        val text = raw.trim()
        val match = Regex("""https?://([^/\s]+)""").find(text) ?: return false
        val tokenMatch = Regex("""[#?&]t(?:oken)?=([A-Za-z0-9]+)""").find(text) ?: return false
        var authority = match.groupValues[1]
        // The app speaks plain HTTP on the LAN, so steer 4478 back to 4477.
        if (authority.endsWith(":4478")) authority = authority.removeSuffix(":4478") + ":4477"
        if (!authority.contains(':')) authority = "$authority:4477"
        host = authority
        token = tokenMatch.groupValues[1]
        return true
    }

    private companion object {
        const val KEY_HOST = "host"
        const val KEY_TOKEN = "token"
        const val KEY_NAME = "name"
        const val KEY_ID = "id"
        const val KEY_AUTO_SEND = "autoSend"
        const val KEY_AUTO_COPY = "autoCopy"
        const val KEY_ENABLED = "enabled"
    }
}
