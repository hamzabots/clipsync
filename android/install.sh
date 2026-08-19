#!/bin/bash
# Builds the app and puts it on a phone plugged in over USB.
#
# On the phone first: Settings → About → tap Build number seven times, then
# Developer options → USB debugging. Plug in and accept the prompt.
set -euo pipefail
cd "$(dirname "$0")"

echo "==> building"
./gradlew :app:assembleDebug --console=plain -q

APK=app/build/outputs/apk/debug/app-debug.apk
echo "==> built $(du -h "$APK" | cut -f1)"

if ! adb get-state >/dev/null 2>&1; then
  echo
  echo "No phone visible to adb. Check:"
  echo "  - USB debugging is on"
  echo "  - the cable carries data, not just power"
  echo "  - you accepted the 'Allow USB debugging' prompt on the phone"
  echo
  echo "The APK is ready at:"
  echo "  $PWD/$APK"
  echo "Copy it to the phone and open it to sideload instead."
  exit 1
fi

echo "==> installing on $(adb shell getprop ro.product.model | tr -d '\r')" \
     "(Android $(adb shell getprop ro.build.version.release | tr -d '\r'))"
adb install -r "$APK"

# Optional. Some builds log clipboard activity; this lets ClipSync see those
# entries as a second way to notice a copy. Harmless if it fails.
if adb shell pm grant com.clipsync android.permission.READ_LOGS 2>/dev/null; then
  echo "==> granted READ_LOGS"
else
  echo "==> READ_LOGS not grantable on this build (fine, the overlay path is primary)"
fi

echo
echo "Done. On the phone:"
echo "  1. Open ClipSync"
echo "  2. Copy the relay link on your Mac, then tap Paste link"
echo "  3. Tap 'Allow display over other apps' — this is the one that matters"
echo "  4. Tap 'Stop battery optimisation'"
echo "  5. Tap 'Start the link', then 'Test clipboard capture'"
