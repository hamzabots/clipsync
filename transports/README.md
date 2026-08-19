# Transports

Today there is one transport: the LAN relay in `server/index.js`, speaking
Server-Sent Events for push and `POST /api/clip` for send.

Everything above the transport is deliberately unaware of it. `core/protocol.js`
owns the envelope, `mac/clipboard.js` owns the macOS pasteboard, and the web
client only knows how to receive envelopes and hand them to the clipboard. A new
transport has to do exactly two things:

1. Deliver `envelope()` objects it receives to the local clipboard adapter.
2. Hand locally-observed clips to its peers, tagged with the local `from`.

## Adding Bluetooth later

Bluetooth was considered as the primary transport and set aside, for reasons
worth writing down before anyone tries again:

- macOS has no Bluetooth API reachable from Node. RFCOMM lives in IOBluetooth
  and BLE in CoreBluetooth, both Objective-C — a Bluetooth transport means a
  native Swift helper process that this agent talks to over a local socket.
- Android needs a real APK for Bluetooth. The PWA in `web/` cannot open a
  Bluetooth socket to a paired device; Web Bluetooth is GATT-only, requires a
  user gesture per connection, and Chrome will not keep it alive in the
  background.
- BLE throughput tops out around a few KB/s with a 512-byte MTU ceiling. Fine
  for a URL, poor for a long snippet, unusable for the images and files that
  are the obvious next features.
- Range is roughly one room, and Android's background restrictions drop
  long-lived BLE links aggressively.

Its one genuine advantage is working with no Wi-Fi at all. Cheaper ways to
close that gap first:

- **Phone hotspot.** The Mac joins the phone's hotspot; the relay works
  unchanged, since it only needs the two devices on one subnet.
- **Tailscale or WireGuard.** Gives both devices a stable private address
  anywhere, and again nothing here changes but the host in `config.json`.
- **A hosted relay.** Same SSE contract, running somewhere public, with the
  payload encrypted end to end before it leaves either device.

If Bluetooth is still wanted after that, the shape is: a Swift helper
advertising a GATT service, chunking envelopes across writes, plus an Android
app doing the same, both reusing `core/protocol.js` as the wire format.

## Other things this layer leaves room for

- **More kinds.** Add to `KINDS` in `core/protocol.js`, teach the clipboard
  adapters to read and write it, add a renderer. Images and files are the
  intended next two.
- **End-to-end encryption.** The pairing token is already a shared secret;
  deriving a key from it and encrypting `text` before it reaches the relay
  touches only `send`/`receive`.
- **More devices.** The relay already broadcasts to every connected device
  except the origin, so a second phone or a Linux box needs no server change.
