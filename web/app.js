// ClipSync web client. Runs on the phone (installed as a PWA) and on the Mac
// in a browser tab. Same code either way — the relay treats every device alike.

const $ = (id) => document.getElementById(id);

const el = {
  gateway: $('gateway'), gatewayForm: $('gateway-form'), gatewayToken: $('gateway-token'),
  app: $('app'), status: $('status'), statusText: $('status-text'),
  wire: $('wire'), spark: $('spark'),
  localName: $('local-name'), remote: $('remote'), remoteName: $('remote-name'), remoteRole: $('remote-role'),
  composer: $('composer'), field: $('composer-field'), sendBtn: $('send-btn'), grabBtn: $('grab-btn'),
  autocopy: $('autocopy'), autosend: $('autosend'), clearBtn: $('clear-btn'),
  feed: $('feed'), empty: $('empty'), toast: $('toast'),
};

const store = {
  get token() { return localStorage.getItem('clipsync.token') || ''; },
  set token(v) { localStorage.setItem('clipsync.token', v); },
  get deviceId() {
    let id = localStorage.getItem('clipsync.deviceId');
    if (!id) {
      id = 'web-' + Math.random().toString(36).slice(2, 10);
      localStorage.setItem('clipsync.deviceId', id);
    }
    return id;
  },
  get deviceName() {
    return localStorage.getItem('clipsync.deviceName') || guessDeviceName();
  },
  get autocopy() { return localStorage.getItem('clipsync.autocopy') !== 'off'; },
  set autocopy(on) { localStorage.setItem('clipsync.autocopy', on ? 'on' : 'off'); },
  get autosend() { return localStorage.getItem('clipsync.autosend') === 'on'; },
  set autosend(on) { localStorage.setItem('clipsync.autosend', on ? 'on' : 'off'); },
};

const self = { id: store.deviceId, name: store.deviceName, platform: guessPlatform() };

let clips = [];
let source = null;
// Which machine this browser is on, as the relay sees it. Clients on the same
// machine are one device: the Mac agent and a Mac browser tab are not a link.
let myHost = null;
let hostName = null;
let lastAppliedId = null;
let pendingCopy = null; // a clip that could not be copied because we lost focus
// The last clipboard value this device has already accounted for, whether it
// was read from the clipboard or written to it. Keeps a clip from bouncing.
let seenClipboard = null;

// ------------------------------------------------------------------ pairing

function tokenFromUrl() {
  const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
  const query = new URLSearchParams(location.search);
  return hash.get('t') || query.get('t') || query.get('token') || '';
}

function boot() {
  const fromUrl = tokenFromUrl();
  if (fromUrl) {
    store.token = fromUrl;
    // Drop the token from the address bar so it stays out of screenshots.
    history.replaceState(null, '', location.pathname + location.search.replace(/[?&](t|token)=[^&]*/g, ''));
  }
  if (!store.token) {
    el.gateway.hidden = false;
    el.gatewayToken.focus();
    return;
  }
  start();
}

el.gatewayForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const value = el.gatewayToken.value.trim();
  if (!value) return;
  store.token = value;
  el.gateway.hidden = true;
  start();
});

function start() {
  el.gateway.hidden = true;
  el.app.hidden = false;
  el.autocopy.checked = store.autocopy;
  el.autosend.checked = store.autosend;
  if (store.autosend) clipboardReadGranted().then((ok) => ok && captureClipboard());
  connect();
  handleShareTarget();
  registerServiceWorker();
  setInterval(refreshTimes, 30000);
}

// --------------------------------------------------------------- connection

function connect() {
  source?.close();
  const params = new URLSearchParams({
    token: store.token,
    id: self.id,
    name: self.name,
    platform: self.platform,
  });

  setStatus('connecting', 'Connecting');
  source = new EventSource(`/api/stream?${params}`);

  source.addEventListener('hello', (e) => {
    const data = JSON.parse(e.data);
    setStatus('live', 'Linked');
    myHost = data.self?.host || null;
    // On the Mac itself, the endpoint is the Mac — not "the browser tab".
    hostName = data.self?.onRelayMachine ? data.server?.name || self.name : self.name;
    el.localName.textContent = hostName;
    clips = data.clips || [];
    lastAppliedId = clips[0]?.id || null;
    renderDevices(data.devices, data.server);
    renderFeed();
  });

  source.addEventListener('devices', (e) => renderDevices(JSON.parse(e.data)));

  source.addEventListener('clip', (e) => {
    const clip = JSON.parse(e.data);
    clips.unshift(clip);
    clips = clips.slice(0, 50);
    renderFeed({ newId: clip.id });
    fireSpark('inbound');
    receive(clip);
  });

  source.onerror = () => {
    // EventSource reconnects on its own; surface the gap and wait.
    setStatus('lost', 'Reconnecting');
  };
}

function setStatus(state, text) {
  el.status.dataset.state = state;
  el.statusText.textContent = text;
  el.wire.dataset.linked = state === 'live' ? 'true' : 'false';
}

function renderDevices(devices) {
  // Collapse each machine to one entry, so two tabs on the phone read as one
  // device and the Mac's own browser tab never appears opposite the Mac.
  const machines = new Map();
  for (const d of devices || []) {
    if (d.id === self.id) continue;
    if (myHost && d.host === myHost) continue;
    // Prefer the agent's name over a browser tab's for the machine label.
    const existing = machines.get(d.host);
    if (!existing || (existing.platform === 'web' && d.platform !== 'web')) {
      machines.set(d.host, d);
    }
  }

  const others = [...machines.values()];
  if (others.length === 0) {
    el.remote.classList.add('is-idle');
    el.remoteName.textContent = 'No device yet';
    el.remoteRole.textContent = 'Waiting';
    return;
  }
  el.remote.classList.remove('is-idle');
  el.remoteName.textContent = others[0].name;
  el.remoteRole.textContent = others.length > 1 ? `+${others.length - 1} more` : 'Linked';
}

function fireSpark(direction) {
  el.spark.className = `spark is-${direction}`;
  void el.spark.offsetWidth; // restart the animation
  el.spark.classList.add('is-firing');
}

// ------------------------------------------------------------------ sending

async function send(text, kind) {
  const body = { text, from: self };
  if (kind) body.kind = kind;

  const res = await fetch('/api/clip', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-clipsync-token': store.token },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}));
    throw new Error(detail.error || `Relay replied ${res.status}`);
  }

  const { clip, duplicate } = await res.json();
  if (clip && !duplicate) {
    clips.unshift(clip);
    clips = clips.slice(0, 50);
    renderFeed({ newId: clip.id });
    fireSpark('outbound');
  }
  return clip;
}

el.field.addEventListener('input', () => {
  el.sendBtn.disabled = el.field.value.trim().length === 0;
});

el.composer.addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = el.field.value.trim();
  if (!text) return;
  el.sendBtn.disabled = true;
  try {
    await send(text);
    el.field.value = '';
    toast('Sent');
  } catch (err) {
    toast(err.message);
    el.sendBtn.disabled = false;
  }
});

el.grabBtn.addEventListener('click', async () => {
  if (!navigator.clipboard?.readText) {
    toast('This browser will not hand over the clipboard — paste above instead');
    el.field.focus();
    return;
  }
  try {
    const text = await navigator.clipboard.readText();
    if (!text.trim()) return toast('Your clipboard is empty');
    await send(text);
    toast('Sent your clipboard');
  } catch {
    // Chrome refuses without a permission grant, and always refuses on
    // insecure origins. Fall back to the field rather than failing silently.
    toast('Clipboard blocked — paste into the box and send');
    el.field.focus();
  }
});

el.clearBtn.addEventListener('click', async () => {
  await fetch('/api/history', {
    method: 'DELETE',
    headers: { 'x-clipsync-token': store.token },
  });
  clips = [];
  renderFeed();
  toast('History cleared');
});

el.autocopy.addEventListener('change', () => {
  store.autocopy = el.autocopy.checked;
  toast(el.autocopy.checked ? 'Auto-copy on' : 'Auto-copy off');
});

el.autosend.addEventListener('change', async () => {
  if (!el.autosend.checked) {
    store.autosend = false;
    toast('Auto-send off');
    return;
  }
  // This click is the gesture Chrome wants before it will prompt for
  // clipboard access, so ask for it here rather than on a later focus.
  store.autosend = true;
  try {
    const text = await navigator.clipboard.readText();
    seenClipboard = text;
    toast('Auto-send on — switching to ClipSync now sends your clipboard');
  } catch {
    store.autosend = false;
    el.autosend.checked = false;
    toast('Chrome blocked clipboard access — allow it and try again');
  }
});

// ------------------------------------------------------------- auto-capture

/**
 * Read the clipboard and send anything new.
 *
 * Android only permits this while ClipSync holds focus, so it runs on focus
 * and on becoming visible: switching to the app is the whole interaction, and
 * there is nothing to paste by hand.
 */
async function captureClipboard() {
  if (!store.autosend || !navigator.clipboard?.readText) return;
  if (!document.hasFocus()) return;

  let text;
  try {
    text = await navigator.clipboard.readText();
  } catch {
    return; // permission not granted, or the browser wants a gesture
  }

  if (!text || !text.trim()) return;
  if (text === seenClipboard) return;
  seenClipboard = text;
  if (clips[0]?.text === text) return; // already on the wire

  try {
    await send(text);
    toast('Sent from your clipboard');
  } catch (err) {
    toast(err.message);
  }
}

/** Chrome grants clipboard-read per origin; once granted, no gesture needed. */
async function clipboardReadGranted() {
  try {
    const status = await navigator.permissions.query({ name: 'clipboard-read' });
    return status.state === 'granted';
  } catch {
    return false; // Permissions API does not know this name — just try it
  }
}

window.addEventListener('focus', captureClipboard);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') captureClipboard();
});

// ---------------------------------------------------------------- receiving

async function receive(clip) {
  // Same machine, same clipboard — writing it back would only fight the agent.
  if (isMine(clip)) return;
  if (clip.id === lastAppliedId) return;
  lastAppliedId = clip.id;
  if (!store.autocopy) return;

  const ok = await writeClipboard(clip.text);
  if (ok) {
    toast(`Copied from ${clip.from?.name || 'your other device'}`);
  } else {
    // Browsers reject clipboard writes while the page is in the background.
    // Hold it and apply the moment the user comes back.
    pendingCopy = clip;
    toast('Open ClipSync to finish copying');
  }
}

document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !pendingCopy) return;
  const clip = pendingCopy;
  pendingCopy = null;
  if (await writeClipboard(clip.text)) toast(`Copied from ${clip.from?.name || 'your other device'}`);
});

async function writeClipboard(text) {
  seenClipboard = text;
  if (navigator.clipboard?.writeText && document.hasFocus()) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch { /* fall through to the legacy path */ }
  }
  return legacyCopy(text);
}

// Works where the Clipboard API does not: insecure origins, older WebViews.
function legacyCopy(text) {
  const scratch = document.createElement('textarea');
  scratch.value = text;
  scratch.setAttribute('readonly', '');
  scratch.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
  document.body.appendChild(scratch);
  scratch.select();
  scratch.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  scratch.remove();
  return ok;
}

// -------------------------------------------------------------------- feed

function renderFeed({ newId } = {}) {
  el.empty.hidden = clips.length > 0;
  el.feed.replaceChildren(...clips.map((clip) => renderClip(clip, clip.id === newId)));
}

function renderClip(clip, isNew) {
  const local = isMine(clip);

  const li = document.createElement('li');
  li.className = `clip ${local ? 'is-local' : 'is-remote'}${isNew ? ' is-new' : ''}`;

  const body = document.createElement('div');
  body.className = 'clip-body';

  const card = document.createElement('article');
  card.className = 'clip-card';

  const meta = document.createElement('div');
  meta.className = 'clip-meta';
  meta.append(
    span('clip-origin', clip.from?.id === self.id ? 'You' : clip.from?.name || 'Unknown device'),
    span('clip-kind', clip.kind === 'link' ? 'Link' : 'Text'),
    time(clip.ts),
  );

  const text = document.createElement('p');
  text.className = 'clip-text';
  if (clip.kind === 'link') {
    const a = document.createElement('a');
    a.href = clip.text;
    a.textContent = clip.text;
    a.rel = 'noreferrer noopener';
    a.target = '_blank';
    text.append(a);
  } else {
    text.textContent = clip.text;
  }

  const actions = document.createElement('div');
  actions.className = 'clip-actions';

  const copy = chip('Copy', async (btn) => {
    if (await writeClipboard(clip.text)) {
      btn.textContent = 'Copied';
      btn.classList.add('is-done');
      setTimeout(() => { btn.textContent = 'Copy'; btn.classList.remove('is-done'); }, 1400);
    } else {
      toast('Could not reach the clipboard');
    }
  });

  const resend = chip('Send again', async () => {
    try { await send(clip.text, clip.kind); toast('Sent'); }
    catch (err) { toast(err.message); }
  });

  actions.append(copy, resend);

  // Only offer to expand when there is something hidden.
  if (clip.text.split('\n').length > 5 || clip.text.length > 320) {
    actions.append(chip('Expand', (btn) => {
      li.classList.toggle('is-open');
      btn.textContent = li.classList.contains('is-open') ? 'Collapse' : 'Expand';
    }));
  }

  card.append(meta, text, actions);
  body.append(card);
  li.append(body);
  return li;
}

/** True when a clip originated on the machine this browser is running on. */
function isMine(clip) {
  if (clip.from?.id === self.id) return true;
  return Boolean(myHost && clip.from?.host && clip.from.host === myHost);
}

function span(cls, txt) {
  const s = document.createElement('span');
  s.className = cls;
  s.textContent = txt;
  return s;
}

function time(ts) {
  const t = document.createElement('time');
  t.dateTime = new Date(ts).toISOString();
  t.dataset.ts = String(ts);
  t.textContent = relative(ts);
  return t;
}

function relative(ts) {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

function refreshTimes() {
  for (const t of el.feed.querySelectorAll('time[data-ts]')) {
    t.textContent = relative(Number(t.dataset.ts));
  }
}

function chip(label, onClick) {
  const b = document.createElement('button');
  b.className = 'chip';
  b.type = 'button';
  b.textContent = label;
  b.addEventListener('click', () => onClick(b));
  return b;
}

// --------------------------------------------------------------- share target

// Android shares land here when ClipSync is installed: Share → ClipSync sends
// straight through, no clipboard permission involved.
async function handleShareTarget() {
  if (!location.pathname.startsWith('/share')) return;
  const q = new URLSearchParams(location.search);
  const shared = [q.get('text'), q.get('url')].filter(Boolean).join('\n').trim();
  history.replaceState(null, '', '/');
  if (!shared) return;
  try {
    await send(shared);
    toast('Sent from share');
  } catch (err) {
    el.field.value = shared;
    el.sendBtn.disabled = false;
    toast(err.message);
  }
}

// ------------------------------------------------------------------- helpers

let toastTimer;
function toast(message) {
  el.toast.textContent = message;
  el.toast.classList.add('is-shown');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove('is-shown'), 2600);
}

function guessPlatform() {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad/i.test(ua)) return 'ios';
  if (/Macintosh/i.test(ua)) return 'darwin';
  return 'web';
}

function guessDeviceName() {
  const p = guessPlatform();
  return { android: 'Android phone', ios: 'iPhone', darwin: 'Mac browser' }[p] || 'Browser';
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

boot();
