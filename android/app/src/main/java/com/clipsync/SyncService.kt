package com.clipsync

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import android.widget.Toast

/**
 * Keeps the link alive.
 *
 * Runs in the foreground because the clipboard listener and the SSE stream
 * both have to survive the app being swiped away — which is the entire point
 * of the app.
 */
class SyncService : Service(), Relay.Listener {

    private lateinit var prefs: Prefs
    private lateinit var relay: Relay
    private val main = Handler(Looper.getMainLooper())

    private var clipListener: ClipboardManager.OnPrimaryClipChangedListener? = null
    private var wakeLock: PowerManager.WakeLock? = null

    /** Last value this phone has accounted for, sent or received. Stops loops. */
    @Volatile private var seen: String? = null
    @Volatile private var connected = false
    @Volatile private var lastMethod = ClipboardBridge.Method.UNAVAILABLE

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        prefs = Prefs(this)
        relay = Relay(prefs)
        createChannel()
        startForeground(NOTIFICATION_ID, buildNotification("Starting…"))
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_SEND_NOW -> { captureAndSend(manual = true); return START_STICKY }
            ACTION_STOP -> { stopSelf(); return START_NOT_STICKY }
        }

        if (!prefs.configured) {
            notify("Not paired yet — open ClipSync")
            return START_STICKY
        }

        prefs.enabled = true
        acquireWakeLock()
        startWatchingClipboard()
        relay.start(this)
        return START_STICKY
    }

    override fun onDestroy() {
        clipListener?.let { ClipboardBridge.unwatch(this, it) }
        clipListener = null
        relay.stop()
        runCatching { wakeLock?.release() }
        wakeLock = null
        super.onDestroy()
    }

    // ------------------------------------------------------------- phone → Mac

    private fun startWatchingClipboard() {
        if (clipListener != null) return
        // Fires even while ClipSync is in the background. Reading the content
        // is the part that needs help — see ClipboardBridge.
        clipListener = ClipboardBridge.watch(this) {
            if (prefs.autoSend) captureAndSend(manual = false)
        }
    }

    private fun captureAndSend(manual: Boolean) {
        ClipboardBridge.read(this) { result ->
            lastMethod = result.method
            val text = result.text

            if (text.isNullOrEmpty()) {
                if (manual) toast("Android would not hand over the clipboard")
                else notify(statusLine())
                return@read
            }
            if (text == seen) return@read
            seen = text

            Thread {
                val ok = relay.postClip(text)
                main.post {
                    if (manual) toast(if (ok) "Sent to your Mac" else "Could not reach your Mac")
                    notify(statusLine())
                }
            }.start()
        }
    }

    // ------------------------------------------------------------- Mac → phone

    override fun onClip(text: String, fromName: String, fromId: String, host: String?) {
        if (fromId == prefs.deviceId) return
        if (text == seen) return
        if (!prefs.autoCopy) return
        seen = text
        main.post {
            ClipboardBridge.write(this, text) { ok ->
                notify(if (ok) "Copied from $fromName" else "Could not set the clipboard")
                if (!ok) toast("ClipSync could not set the clipboard")
            }
        }
    }

    override fun onConnected() {
        connected = true
        main.post { notify(statusLine()) }
    }

    override fun onDisconnected(reason: String) {
        connected = false
        main.post { notify("Reconnecting…") }
        Log.i(TAG, "disconnected: $reason")
    }

    // ------------------------------------------------------------ notification

    private fun statusLine(): String = when {
        !connected -> "Reconnecting…"
        lastMethod == ClipboardBridge.Method.UNAVAILABLE && prefs.autoSend ->
            "Linked · tap Send for clipboard"
        else -> "Linked to ${prefs.host.substringBefore(':')}"
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val channel = NotificationChannel(
            CHANNEL_ID, "Clipboard link", NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = "Shows the link to your Mac and offers a send button."
            setShowBadge(false)
        }
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }

    private fun buildNotification(text: String): Notification {
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val sendNow = PendingIntent.getService(
            this, 1, Intent(this, SyncService::class.java).setAction(ACTION_SEND_NOW),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
            Notification.Builder(this, CHANNEL_ID) else
            @Suppress("DEPRECATION") Notification.Builder(this)

        return builder
            .setContentTitle("ClipSync")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentIntent(open)
            .setOngoing(true)
            .addAction(
                Notification.Action.Builder(
                    android.graphics.drawable.Icon.createWithResource(
                        this, android.R.drawable.ic_menu_upload,
                    ),
                    "Send clipboard", sendNow,
                ).build(),
            )
            .build()
    }

    private fun notify(text: String) {
        getSystemService(NotificationManager::class.java)
            .notify(NOTIFICATION_ID, buildNotification(text))
    }

    private fun acquireWakeLock() {
        if (wakeLock != null) return
        val pm = getSystemService(POWER_SERVICE) as PowerManager
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ClipSync::link").apply {
            setReferenceCounted(false)
            acquire(TimeUnit_12_HOURS)
        }
    }

    private fun toast(message: String) {
        main.post { Toast.makeText(this, message, Toast.LENGTH_SHORT).show() }
    }

    companion object {
        private const val TAG = "ClipSyncService"
        private const val CHANNEL_ID = "clipsync.link"
        private const val NOTIFICATION_ID = 42
        private const val TimeUnit_12_HOURS = 12L * 60 * 60 * 1000

        const val ACTION_SEND_NOW = "com.clipsync.SEND_NOW"
        const val ACTION_STOP = "com.clipsync.STOP"

        fun start(context: Context) = launch(context, Intent(context, SyncService::class.java))

        fun sendNow(context: Context) =
            launch(context, Intent(context, SyncService::class.java).setAction(ACTION_SEND_NOW))

        /**
         * Android 14 refuses a foreground-service start from the background.
         * Boot and quick-settings paths are normally exempt, but OEM policies
         * vary, so a refusal must not take the process down with it.
         */
        private fun launch(context: Context, intent: Intent) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
                    context.startForegroundService(intent)
                else
                    context.startService(intent)
            } catch (e: Exception) {
                Log.w(TAG, "could not start the service: ${e.message}")
            }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, SyncService::class.java))
        }
    }
}
