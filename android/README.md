# ClipSync for Android

The native half. Gets clipboard sync working without you touching the phone.

## Why this app exists

Android 10 stopped letting background apps read the clipboard. The platform
checks whether the calling app owns the focused window, so a web page — or a
normal background service — sees nothing. That is why the PWA needs you to
switch to it before it can send anything.

What still works in the background is the *change listener*: the system tells
an app that the clipboard changed, it just will not say what it now holds.

This app closes the gap with a one-pixel focusable overlay window. On a
clipboard change it takes window focus for roughly one frame, reads the
clipboard, and removes the window. You see nothing. That needs the
"Display over other apps" permission, and it is the permission that makes the
whole thing work.

## The ladder

`ClipboardBridge` escalates only as far as it must, and `MainActivity`'s
**Test clipboard capture** button reports which rung your phone reaches:

1. **Direct read** — whenever ClipSync happens to hold focus.
2. **Focus window** — the overlay trick. This is the background case.
3. **Manual** — the quick settings tile, the notification's Send button, or
   Share → ClipSync. One tap, no permissions, works on every build.

Mac → phone needs none of this: arriving clips are written straight to the
clipboard by the foreground service, and the same overlay is available if a
background write is refused.

## Build and install

```bash
cd ~/clipsync/android
./install.sh
```

Needs USB debugging on the phone. Without a cable, the script prints the APK
path so you can copy it over and sideload it by hand.

## Setup on the phone

1. Open ClipSync.
2. On the Mac, copy the link the relay printed. Send it to the phone however
   you like, copy it there, and tap **Paste link** — it fills in both the
   address and the token.
3. **Allow display over other apps.** Without this, background capture cannot
   work and you are back to one tap per copy.
4. **Stop battery optimisation**, so the OS does not kill the link.
5. **Start the link**, then **Test clipboard capture** to confirm which path
   you got.

Add the **Send clipboard** tile to your quick settings while you are there. It
is the fallback that cannot break.

## If capture is blocked

Some OEM builds — Xiaomi, Oppo, and Samsung in battery-saver modes — are
stricter than stock Android. In order:

- Confirm "Display over other apps" is actually on for ClipSync.
- Turn off any OEM-specific background restriction for the app.
- Grant accessibility (the button in the app). The service is declared with no
  window-content access and reacts to no events; it exists because some builds
  treat a resident accessibility process as focused enough to release the
  clipboard.
- Re-run `install.sh`, which tries the `READ_LOGS` grant over adb.

If none of it works on your build, the tile and Share → ClipSync still do,
at one tap each.

## Layout

```
Prefs.kt                     stored settings, and parsing the relay's setup link
Relay.kt                     SSE in, POST out, over plain HTTP on the LAN
ClipboardBridge.kt           read/write with the escalation ladder
FocusWindow.kt               the one-pixel overlay that borrows window focus
SyncService.kt               foreground service holding the link
ClipAccessibilityService.kt  optional; keeps the process resident
SendTile.kt                  quick settings tile
ShareActivity.kt             Share → ClipSync
MainActivity.kt              pairing, permissions, and the capture test
```

The app speaks plain HTTP to port 4477 on purpose. The HTTPS port exists for
the browser's benefit — a native app has no secure-context rule to satisfy, so
there is no certificate to trust.
