#!/bin/bash
# Hands the relay's address and token to the phone over adb, so there is
# nothing to type. The phone still has to be on the same Wi-Fi as the Mac.
set -euo pipefail
cd "$(dirname "$0")/.."

if ! adb get-state >/dev/null 2>&1; then
  echo "No phone visible to adb. Plug it in with USB debugging on."
  exit 1
fi

read -r IP TOKEN PORT <<<"$(node -e "
const c = JSON.parse(require('fs').readFileSync('config.json'));
const os = require('os');
let ip = '127.0.0.1';
for (const [name, addrs] of Object.entries(os.networkInterfaces()))
  for (const a of addrs)
    if (a.family === 'IPv4' && !a.internal && (name === 'en0' || ip === '127.0.0.1')) ip = a.address;
console.log(ip, c.token, c.httpPort);
")"

echo "==> pairing with $IP:$PORT"
adb shell am start -n com.clipsync/.MainActivity \
  -e host "$IP:$PORT" -e token "$TOKEN" >/dev/null

echo "Paired. On the phone, grant these two and the link runs unattended:"
echo "  · Allow display over other apps   ← the one that matters"
echo "  · Stop battery optimisation"
echo "Then tap 'Test clipboard capture' and read what it says."
