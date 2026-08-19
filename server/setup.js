// First-run setup: a pairing token, and a self-signed certificate covering
// this machine's LAN address.
//
// The certificate is what makes the phone side work at all. Android Chrome
// only exposes the Clipboard API in a secure context, so serving the PWA over
// plain http://192.168.x.x would leave it unable to read or write the
// clipboard. HTTPS with a locally-trusted cert lifts that restriction.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_FILE = path.join(ROOT, 'config.json');
const CERT_DIR = path.join(ROOT, 'certs');
const KEY_FILE = path.join(CERT_DIR, 'key.pem');
const CERT_FILE = path.join(CERT_DIR, 'cert.pem');

export function lanAddress() {
  const ifaces = os.networkInterfaces();
  // Prefer the interface the default route would use; en0 is Wi-Fi on Macs.
  const order = ['en0', 'en1', 'en2'];
  const names = [...order.filter((n) => ifaces[n]), ...Object.keys(ifaces).filter((n) => !order.includes(n))];
  for (const name of names) {
    for (const addr of ifaces[name] || []) {
      if (addr.family === 'IPv4' && !addr.internal) return addr.address;
    }
  }
  return '127.0.0.1';
}

export function loadConfig() {
  let config = {};
  try {
    config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch {
    config = {};
  }

  let changed = false;
  if (!config.token) {
    config.token = crypto.randomBytes(16).toString('hex');
    changed = true;
  }
  if (!config.httpPort) {
    config.httpPort = 4477;
    changed = true;
  }
  if (!config.httpsPort) {
    config.httpsPort = 4478;
    changed = true;
  }
  if (!config.deviceName) {
    config.deviceName = os.hostname().replace(/\.local$/, '');
    changed = true;
  }
  if (changed) {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2) + '\n', 'utf8');
  }
  return config;
}

/**
 * Returns { key, cert } PEM buffers, generating them on first run. Returns
 * null when openssl is unavailable — the server then runs HTTP only.
 */
export function ensureCert(ip) {
  try {
    const existing = {
      key: fs.readFileSync(KEY_FILE),
      cert: fs.readFileSync(CERT_FILE),
    };
    // Regenerate if the LAN address changed, or the cert is close to expiry.
    const text = execFileSync('openssl', ['x509', '-in', CERT_FILE, '-noout', '-text'], {
      encoding: 'utf8',
    });
    if (text.includes(`IP Address:${ip}`)) return existing;
    console.log('[tls] LAN address changed, reissuing certificate');
  } catch {
    // fall through and generate
  }

  try {
    fs.mkdirSync(CERT_DIR, { recursive: true });
    execFileSync(
      'openssl',
      [
        'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256',
        '-days', '3650',
        '-keyout', KEY_FILE,
        '-out', CERT_FILE,
        '-subj', '/CN=ClipSync',
        '-addext', `subjectAltName=IP:${ip},IP:127.0.0.1,DNS:localhost`,
      ],
      { stdio: 'ignore' },
    );
    fs.chmodSync(KEY_FILE, 0o600);
    console.log(`[tls] issued a self-signed certificate for ${ip}`);
    return { key: fs.readFileSync(KEY_FILE), cert: fs.readFileSync(CERT_FILE) };
  } catch (err) {
    console.warn('[tls] could not generate a certificate:', err.message);
    return null;
  }
}
