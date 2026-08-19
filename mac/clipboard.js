// macOS clipboard adapter. The only file that knows about pbcopy/pbpaste —
// a Linux or Windows agent would drop in a sibling with the same two calls.

import { execFile } from 'node:child_process';

export function readText() {
  return new Promise((resolve) => {
    execFile('pbpaste', ['-Prefer', 'txt'], { maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      // A non-text clipboard (an image, a file) yields empty output. Treat it
      // as "nothing to sync" rather than an error.
      resolve(err ? '' : stdout);
    });
  });
}

export function writeText(text) {
  return new Promise((resolve, reject) => {
    const child = execFile('pbcopy', (err) => (err ? reject(err) : resolve()));
    child.stdin.end(text, 'utf8');
  });
}
