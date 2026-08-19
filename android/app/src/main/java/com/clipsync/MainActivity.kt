package com.clipsync

import android.Manifest
import android.app.Activity
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast

/**
 * Setup and diagnosis. The app does its real work in SyncService; this screen
 * exists to pair with the Mac, hand over the permissions Android requires, and
 * say plainly which capture method is actually working on this phone.
 */
class MainActivity : Activity() {

    private lateinit var prefs: Prefs

    private lateinit var status: TextView
    private lateinit var hostField: EditText
    private lateinit var tokenField: EditText
    private lateinit var testResult: TextView
    private lateinit var toggle: Button

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        prefs = Prefs(this)

        status = findViewById(R.id.status)
        hostField = findViewById(R.id.host)
        tokenField = findViewById(R.id.token)
        testResult = findViewById(R.id.test_result)
        toggle = findViewById(R.id.toggle)

        hostField.setText(prefs.host)
        tokenField.setText(prefs.token)

        findViewById<Button>(R.id.paste).setOnClickListener { pasteSetupLink() }
        findViewById<Button>(R.id.save).setOnClickListener { saveAndLink() }
        findViewById<Button>(R.id.overlay).setOnClickListener { requestOverlay() }
        findViewById<Button>(R.id.battery).setOnClickListener { requestBatteryExemption() }
        findViewById<Button>(R.id.accessibility).setOnClickListener {
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
        }
        findViewById<Button>(R.id.test).setOnClickListener { testCapture() }

        findViewById<Switch>(R.id.auto_send).apply {
            isChecked = prefs.autoSend
            setOnCheckedChangeListener { _, on -> prefs.autoSend = on }
        }
        findViewById<Switch>(R.id.auto_copy).apply {
            isChecked = prefs.autoCopy
            setOnCheckedChangeListener { _, on -> prefs.autoCopy = on }
        }

        toggle.setOnClickListener {
            if (prefs.enabled) {
                prefs.enabled = false
                SyncService.stop(this)
            } else {
                saveAndLink()
            }
            refresh()
        }

        askForNotifications()
        consumePairingIntent(intent)
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        setIntent(intent)
        consumePairingIntent(intent)
    }

    /**
     * Pairing handed over by adb, so nobody has to thumb-type a 32-character
     * token:
     *   adb shell am start -n com.clipsync/.MainActivity \
     *       -e host 192.168.1.10:4477 -e token <token>
     */
    private fun consumePairingIntent(source: Intent?) {
        val pairing = source ?: return
        val host = pairing.getStringExtra("host")?.trim().orEmpty()
        val token = pairing.getStringExtra("token")?.trim().orEmpty()
        if (host.isEmpty() || token.isEmpty()) return

        hostField.setText(host)
        tokenField.setText(token)
        // Clear them so a later relaunch does not re-pair from a stale intent.
        pairing.removeExtra("host")
        pairing.removeExtra("token")
        saveAndLink()
    }

    override fun onResume() {
        super.onResume()
        refresh()
    }

    // ------------------------------------------------------------------ pairing

    private fun pasteSetupLink() {
        // The activity is focused, so this read needs no help.
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val text = cm.primaryClip?.takeIf { it.itemCount > 0 }
            ?.getItemAt(0)?.coerceToText(this)?.toString()

        if (text.isNullOrBlank()) {
            toast("Nothing on the clipboard to read")
            return
        }
        if (!prefs.applySetupLink(text)) {
            toast("That does not look like a ClipSync link")
            return
        }
        hostField.setText(prefs.host)
        tokenField.setText(prefs.token)
        toast("Paired with ${prefs.host.substringBefore(':')}")
        refresh()
    }

    private fun saveAndLink() {
        val host = hostField.text.toString().trim()
            .removePrefix("http://").removePrefix("https://").trimEnd('/')
        val token = tokenField.text.toString().trim()

        if (host.isEmpty() || token.isEmpty()) {
            toast("Fill in the address and token, or tap Paste link")
            return
        }
        prefs.host = if (host.contains(':')) host else "$host:4477"
        prefs.token = token
        prefs.enabled = true
        SyncService.start(this)
        toast("Linking…")
        refresh()
    }

    // -------------------------------------------------------------- permissions

    private fun askForNotifications() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return
        requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
    }

    private fun requestOverlay() {
        if (FocusWindow.available(this)) {
            toast("Already allowed")
            return
        }
        startActivity(
            Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:$packageName"),
            ),
        )
    }

    @Suppress("BatteryLife") // The whole point is an always-on link the user asked for.
    private fun requestBatteryExemption() {
        val pm = getSystemService(POWER_SERVICE) as PowerManager
        if (pm.isIgnoringBatteryOptimizations(packageName)) {
            toast("Already exempt")
            return
        }
        runCatching {
            startActivity(
                Intent(
                    Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:$packageName"),
                ),
            )
        }.onFailure {
            startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        }
    }

    // ------------------------------------------------------------- diagnostics

    /**
     * Says which rung of the ladder this phone actually reaches. Worth running
     * once after setup — the answer differs by Android version and OEM.
     */
    private fun testCapture() {
        testResult.visibility = View.VISIBLE
        testResult.text = "Testing…"

        ClipboardBridge.read(this) { result ->
            val line = when {
                result.text.isNullOrEmpty() && result.method == ClipboardBridge.Method.UNAVAILABLE ->
                    "BLOCKED — no overlay permission.\nGrant Display over other apps, then retest."
                result.text.isNullOrEmpty() ->
                    "BLOCKED — this build refuses background reads.\nUse the quick settings tile or Share → ClipSync."
                result.method == ClipboardBridge.Method.DIRECT ->
                    "OK via direct read (ClipSync has focus).\nRetest from the quick settings tile to check the background path."
                else ->
                    "OK via focus window — background capture works.\nCopy anywhere and it reaches your Mac."
            }
            testResult.text = line
        }
    }

    // ------------------------------------------------------------------ display

    private fun refresh() {
        val bits = mutableListOf<String>()
        bits += if (prefs.configured) prefs.host else "not paired"
        bits += if (prefs.enabled) "link on" else "link off"
        if (!FocusWindow.available(this)) bits += "no overlay"
        if (ClipAccessibilityService.running) bits += "accessibility on"
        status.text = bits.joinToString(" · ")
        toggle.text = if (prefs.enabled) "Stop the link" else "Start the link"
    }

    private fun toast(message: String) =
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
}
