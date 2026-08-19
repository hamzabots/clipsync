// The relay. Runs on the Mac; every device connects to it.
//
// Transport today is HTTP: Server-Sent Events for push, POST for send. It is
// deliberately boring — no dependencies, no build step, reconnects for free.
// A second transport (Bluetooth, a cloud relay) would implement the same
// broadcast/receive contract against this Store.

import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Store } from './store.js';
import { ensureCert, lanAddress, loadConfig } from './setup.js';
import { classify, envelope, validate, MAX_PAYLOAD } from '../core/protocol.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB_DIR = path.join(ROOT, 'web');

const config = loadConfig();
const store = new Store();
const IP = lanAddress();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
};

// -------------------------------------------------------------------- hosts

/**
 * Which machine a connection came from.
 *
 * Devices are grouped by machine, not by connection. The Mac runs an agent
 * *and* can have the page open in a browser tab; those are two clients on one
 * machine and must not be shown — or synced — as if they were two devices.
 */
function hostKeyFor(req) {
  const raw = req.socket.remoteAddress || '';
  const ip = raw.replace(/^::ffff:/, '');
  if (ip === '127.0.0.1' || ip === '::1' || ip === IP) return 'host:self';
  return `host:${ip}`;
}

const SELF_HOST = 'host:self';

// ---------------------------------------------------------------- broadcast

/** Push an envelope to every connected device except its origin. */
function broadcast(env) {
  const saved = store.addClip(env);
  if (!saved) return null;
  for (const device of store.devices.values()) {
    if (device.id === env.from.id) continue;
    // Every other client hears about it, including other tabs on the same
    // machine — they still need to render it. Whether a client *applies* it to
    // its clipboard is decided there, from the `from.host` stamp.
    device.send('clip', saved);
  }
  return saved;
}

function announceDevices() {
  const list = store.deviceList();
  for (const device of store.devices.values()) {
    device.send('devices', list);
  }
}

// ------------------------------------------------------------------ routing

function authorized(url, req) {
  const token = url.searchParams.get('token') || req.headers['x-clipsync-token'];
  return token === config.token;
}

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(payload);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_PAYLOAD + 4096) throw new Error('payload too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function handleStream(req, res, url) {
  const id = url.searchParams.get('id');
  if (!id) return json(res, 400, { error: 'id is required' });

  const host = hostKeyFor(req);
  const device = {
    id,
    name: url.searchParams.get('name') || 'Unnamed device',
    platform: url.searchParams.get('platform') || 'unknown',
    host,
    since: Date.now(),
    send(event, data) {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    },
  };

  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  res.write(': connected\n\n');

  // Replace any stale connection carrying the same id (phone reconnects).
  const previous = store.devices.get(id);
  if (previous && previous !== device) previous.close?.();

  store.addDevice(device);
  device.send('hello', {
    self: { id, name: device.name, host, onRelayMachine: host === SELF_HOST },
    server: { name: config.deviceName, platform: 'darwin' },
    devices: store.deviceList(),
    clips: store.recent(50),
  });
  announceDevices();
  console.log(`[link] ${device.name} (${device.platform}) connected`);

  const keepAlive = setInterval(() => {
    if (res.writableEnded) return;
    res.write(': ping\n\n');
  }, 20000);
  keepAlive.unref();

  device.close = () => res.end();
  req.on('close', () => {
    clearInterval(keepAlive);
    if (store.devices.get(id) === device) {
      store.removeDevice(id);
      announceDevices();
      console.log(`[link] ${device.name} disconnected`);
    }
  });
}

async function handleClip(req, res) {
  const host = hostKeyFor(req);
  let body;
  try {
    body = JSON.parse(await readBody(req));
  } catch (err) {
    return json(res, 400, { error: err.message });
  }

  // The sender names itself, but the machine is decided here — a client
  // cannot claim to be somewhere it is not.
  const from = body.from && typeof body.from === 'object' ? { ...body.from, host } : body.from;

  const env = envelope({
    kind: body.kind || classify(String(body.text ?? '')),
    text: String(body.text ?? ''),
    from,
  });

  const problem = validate(env);
  if (problem) return json(res, 400, { error: problem });

  const saved = broadcast(env);
  return json(res, saved ? 201 : 200, { ok: true, clip: saved, duplicate: !saved });
}

function serveStatic(req, res, url) {
  // The Web Share Target lands on /share; the SPA reads the query string.
  const rel = url.pathname === '/' || url.pathname === '/share' ? '/index.html' : url.pathname;
  const file = path.join(WEB_DIR, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(WEB_DIR)) return json(res, 403, { error: 'forbidden' });

  fs.readFile(file, (err, data) => {
    if (err) return json(res, 404, { error: 'not found' });
    res.writeHead(200, {
      'content-type': MIME[path.extname(file)] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(data);
  });
}

function handler(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (url.pathname.startsWith('/api/')) {
    if (!authorized(url, req)) return json(res, 401, { error: 'bad or missing token' });

    if (url.pathname === '/api/stream' && req.method === 'GET') return handleStream(req, res, url);
    if (url.pathname === '/api/clip' && req.method === 'POST') return handleClip(req, res);
    if (url.pathname === '/api/history' && req.method === 'GET') {
      return json(res, 200, { clips: store.recent(50) });
    }
    if (url.pathname === '/api/history' && req.method === 'DELETE') {
      store.clear();
      return json(res, 200, { ok: true });
    }
    if (url.pathname === '/api/devices' && req.method === 'GET') {
      return json(res, 200, { devices: store.deviceList(), server: { name: config.deviceName } });
    }
    return json(res, 404, { error: 'no such endpoint' });
  }

  return serveStatic(req, res, url);
}

// ------------------------------------------------------------------- listen

const httpServer = http.createServer(handler);
httpServer.listen(config.httpPort, '0.0.0.0');

const creds = ensureCert(IP);
let httpsServer = null;
if (creds) {
  httpsServer = https.createServer(creds, handler);
  httpsServer.listen(config.httpsPort, '0.0.0.0');
}

for (const server of [httpServer, httpsServer]) {
  server?.on('error', (err) => {
    console.error(`[relay] ${err.code === 'EADDRINUSE' ? 'port already in use' : err.message}`);
    process.exit(1);
  });
}

const phoneUrl = creds
  ? `https://${IP}:${config.httpsPort}/#t=${config.token}`
  : `http://${IP}:${config.httpPort}/#t=${config.token}`;

console.log('');
console.log('  ClipSync relay is up.');
console.log('');
console.log(`  On this Mac   http://127.0.0.1:${config.httpPort}/#t=${config.token}`);
console.log(`  On the phone  ${phoneUrl}`);
if (creds) {
  console.log('');
  console.log('  The phone will warn about the certificate the first time.');
  console.log('  Tap Advanced, then Proceed — it is your own Mac, and the');
  console.log('  Clipboard API needs HTTPS to work on Android.');
}
console.log('');

export { store, broadcast, config };
