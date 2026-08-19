# ClipSync

Shared clipboard between a Mac and an Android phone. Copy on one, paste on the
other. No accounts, no cloud, no dependencies — everything runs on your own
network.

## Run it

```bash
cd ~/clipsync
./start.sh
```

That starts two things: the relay (which also serves the phone app) and the Mac
agent that watches your clipboard. It prints two URLs.

## Pair the phone

Two clients exist. The **Android app** (`android/`) is the one that syncs
without you touching the phone; the **web app** works anywhere but can only
capture the clipboard while it is open and focused, because of an Android
platform rule. See `android/README.md` for why.

```bash
cd android && ./install.sh
```

For the web client instead:

1. Make sure the phone is on the same Wi-Fi as the Mac.
2. Open the `https://192.168.x.x:4478/#t=...` URL it printed.
3. Chrome will warn about the certificate. Tap **Advanced → Proceed**. It is
   your own Mac, and Android only allows clipboard access over HTTPS.
4. Chrome menu → **Add to Home screen** to install it as an app.

The pairing token is in the URL. It is saved on first open and then stripped
from the address bar.

## Using it

- **Mac → phone.** Copy anything. It appears in the feed; with auto-copy on it
  goes straight onto the phone's clipboard when the app is open.
- **Phone → Mac.** With the Android app installed and "Display over other
  apps" granted, copying anywhere on the phone sends it — nothing to tap. With
  the web client, turn on **Auto-send** and switching to ClipSync sends
  whatever you copied. Either way, **Share → ClipSync** and the quick settings
  tile are one-tap paths that need no permission at all.

The web client cannot write the clipboard while backgrounded — an arriving clip
is held and applied the moment you open it. The Android app has no such limit.

## Layout

```
core/protocol.js   the envelope every message uses, and the kind registry
server/index.js    the relay: SSE out, POST in, static files
server/setup.js    pairing token and the self-signed certificate
server/store.js    clip history and the live device registry
mac/clipboard.js   the only file that knows about pbcopy/pbpaste
mac/agent.js       watches the Mac clipboard, applies what arrives
web/               browser client, installable as a PWA
android/           native Android app — background capture, no tapping
transports/        notes on adding Bluetooth or a hosted relay later
```

`config.json` holds the token, ports, and this Mac's display name. Delete it to
re-pair with a fresh token.

## Start it at login

```bash
cat > ~/Library/LaunchAgents/com.clipsync.plist <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.clipsync</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>REPLACE_WITH_HOME/clipsync/start.sh</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict></plist>
PLIST
sed -i '' "s|REPLACE_WITH_HOME|$HOME|" ~/Library/LaunchAgents/com.clipsync.plist
launchctl load ~/Library/LaunchAgents/com.clipsync.plist
```

## Known limits

- Text only for now. Images and files are the next kinds; see `transports/`.
- Background clipboard capture on Android depends on the overlay permission,
  and some OEM builds are stricter than stock. `android/README.md` covers what
  to do when a build refuses.
- Same network required. `transports/README.md` covers hotspot, Tailscale, and
  hosted-relay options.
