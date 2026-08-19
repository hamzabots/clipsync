// The Mac side of the link.
//
// Watches the system clipboard, sends what changes, and applies whatever
// arrives from another device. Talks to the relay over loopback HTTP, so the
// self-signed certificate never enters the picture here.

import os from 'node:os';
import { readText, writeText } from './clipboard.js';
import { loadConfig } from '../server/setup.js';
import { classify } from '../core/protocol.js';

const config = loadConfig();
const BASE = `http://127.0.0.1:${config.httpPort}`;
const POLL_MS = 400;

const self = {
  id: `mac-${os.hostname().replace(/\.local$/, '')}`,
  name: config.deviceName,
  platform: 'darwin',
};

// Echo guard: the last value we know about, whether we read it or wrote it.
// The poller only reports a change when the clipboard differs from this.
let known = await readText();

async function send(text) {
  const res = await fetch(`${BASE}/api/clip`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-clipsync-token': config.token,
    },
    body: JSON.stringify({ kind: classify(text), text, from: self }),
  });
  if (!res.ok) throw new Error(`relay replied ${res.status}`);
}

async function watchClipboard() {
  for (;;) {
    await sleep(POLL_MS);
    let current;
    try {
      current = await readText();
    } catch {
      continue;
    }
    if (!current || current === known) continue;
    known = current;
    try {
      await send(current);
      console.log(`[send] ${preview(current)}`);
    } catch (err) {
      console.warn('[send] failed:', err.message);
    }
  }
}

async function applyRemote(clip) {
  if (clip.from?.id === self.id) return;
  if (clip.text === known) return;
  known = clip.text; // set before writing, so the poller never re-sends it
  try {
    await writeText(clip.text);
    console.log(`[recv] ${clip.from?.name || 'device'} → ${preview(clip.text)}`);
  } catch (err) {
    console.warn('[recv] could not write to the clipboard:', err.message);
  }
}

// SSE over fetch, so there is no dependency and reconnection stays explicit.
async function listen() {
  const params = new URLSearchParams({
    token: config.token,
    id: self.id,
    name: self.name,
    platform: self.platform,
  });

  for (;;) {
    try {
      const res = await fetch(`${BASE}/api/stream?${params}`, {
        headers: { accept: 'text/event-stream' },
      });
      if (!res.ok) throw new Error(`relay replied ${res.status}`);
      console.log('[link] connected to the relay');

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let split;
        while ((split = buffer.indexOf('\n\n')) !== -1) {
          const frame = buffer.slice(0, split);
          buffer = buffer.slice(split + 2);
          handleFrame(frame);
        }
      }
      console.log('[link] relay closed the stream');
    } catch (err) {
      console.warn('[link] disconnected:', err.message);
    }
    await sleep(2000);
  }
}

function handleFrame(frame) {
  let event = 'message';
  const data = [];
  for (const line of frame.split('\n')) {
    if (line.startsWith(':')) continue;
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).trim());
  }
  if (!data.length) return;

  let payload;
  try {
    payload = JSON.parse(data.join('\n'));
  } catch {
    return;
  }

  if (event === 'clip') applyRemote(payload);
  else if (event === 'hello' && payload.clips?.length) {
    // Adopt the newest clip on connect only if it came from elsewhere.
    const newest = payload.clips[0];
    if (newest.from?.id !== self.id) applyRemote(newest);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const preview = (t) => (t.length > 60 ? t.slice(0, 57).replace(/\s+/g, ' ') + '…' : t.replace(/\s+/g, ' '));

console.log(`[agent] watching the clipboard on ${self.name}`);
listen();
watchClipboard();
