// In-memory clip history with lazy JSON persistence, plus the live device
// registry. Swap the two file calls for SQLite later without touching callers.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HISTORY_FILE = path.join(ROOT, 'data', 'history.json');
const HISTORY_LIMIT = 200;

export class Store {
  constructor() {
    this.clips = load();
    this.devices = new Map(); // deviceId -> { id, name, platform, since, send }
    this._flushTimer = null;
  }

  addClip(env) {
    // Ignore an exact repeat of the newest clip; both sides poll, and a
    // round trip should never produce a second entry.
    const newest = this.clips[0];
    if (newest && newest.text === env.text && env.ts - newest.ts < 1500) return null;

    this.clips.unshift(env);
    if (this.clips.length > HISTORY_LIMIT) this.clips.length = HISTORY_LIMIT;
    this._scheduleFlush();
    return env;
  }

  recent(n = 50) {
    return this.clips.slice(0, n);
  }

  clear() {
    this.clips = [];
    this._scheduleFlush();
  }

  addDevice(device) {
    this.devices.set(device.id, device);
  }

  removeDevice(id) {
    this.devices.delete(id);
  }

  deviceList() {
    return [...this.devices.values()].map(({ id, name, platform, host, since }) => ({
      id,
      name,
      platform,
      host,
      since,
    }));
  }

  _scheduleFlush() {
    if (this._flushTimer) return;
    const timer = setTimeout(() => {
      this._flushTimer = null;
      try {
        fs.mkdirSync(path.dirname(HISTORY_FILE), { recursive: true });
        fs.writeFileSync(HISTORY_FILE, JSON.stringify(this.clips), 'utf8');
      } catch (err) {
        console.warn('[store] could not save history:', err.message);
      }
    }, 1000);
    timer.unref();
    this._flushTimer = timer;
  }
}

function load() {
  try {
    const raw = fs.readFileSync(HISTORY_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, HISTORY_LIMIT) : [];
  } catch {
    return [];
  }
}
