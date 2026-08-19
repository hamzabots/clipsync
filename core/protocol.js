// The wire format. Everything that crosses a transport is an Envelope.
//
// Keeping one shape for every message is what makes new features cheap:
// adding images, files, or notifications later means registering a new
// `kind` here, not changing the server, transports, or clients.

export const PROTOCOL_VERSION = 1;

// Max payload the relay will accept, in bytes. Bumped later for images.
export const MAX_PAYLOAD = 512 * 1024;

/**
 * Kinds a clip can be. Clients switch on `kind` to decide how to render and
 * how to place the value on the system clipboard.
 *
 * To add a kind: add an entry, teach mac/clipboard.js to read/write it, and
 * add a renderer in web/app.js. Nothing else needs to know.
 */
export const KINDS = {
  text: { label: 'Text', clipboard: true },
  link: { label: 'Link', clipboard: true },
  // Reserved, not yet implemented end to end:
  // image: { label: 'Image', clipboard: true },
  // file:  { label: 'File',  clipboard: false },
};

export function isKnownKind(kind) {
  return Object.prototype.hasOwnProperty.call(KINDS, kind);
}

const LINK_RE = /^https?:\/\/\S+$/i;

/** Classify raw clipboard text into a kind. Cheap heuristics, easy to extend. */
export function classify(text) {
  if (LINK_RE.test(text.trim()) && !/\s/.test(text.trim())) return 'link';
  return 'text';
}

export function makeId() {
  return (
    Date.now().toString(36) +
    '-' +
    Math.random().toString(36).slice(2, 8)
  );
}

/**
 * Build an envelope. `from` describes the originating device so clients can
 * show direction and the relay can avoid echoing a clip back to its source.
 */
export function envelope({ kind = 'text', text = '', from, ts = Date.now(), id = makeId() }) {
  return { v: PROTOCOL_VERSION, id, kind, text, from, ts };
}

/** Returns an error string, or null when the envelope is acceptable. */
export function validate(env) {
  if (!env || typeof env !== 'object') return 'body must be an object';
  if (typeof env.text !== 'string') return 'text must be a string';
  if (env.text.length === 0) return 'text is empty';
  if (Buffer.byteLength(env.text, 'utf8') > MAX_PAYLOAD) return 'payload too large';
  if (env.kind && !isKnownKind(env.kind)) return `unknown kind "${env.kind}"`;
  if (!env.from || typeof env.from.id !== 'string') return 'from.id is required';
  return null;
}
