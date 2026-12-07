// Pure URL / path policy for the desktop shell, kept free of Electron imports so
// test/electron-policy.mjs can exercise exactly the code main.cjs runs.
'use strict';

const path = require('node:path');

// Only these sites may be opened, and only in the user's own browser.
const EXTERNAL_ALLOW = new Set(['github.com', 'threejs.org', 'rapier.rs']);

// Map an app:// URL pathname to a file inside `root`, or null if it must not be served.
// `pathname` is still percent-encoded (URL#pathname); the URL parser has already resolved
// literal and %2e dot segments, but %2f / %5c / %00 survive until we decode them here.
function resolveAppPath(root, pathname, p = path) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { return null; } // malformed %-escape
  if (rel.includes('\0')) return null;
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = p.normalize(p.join(root, rel));
  if (file === root || !file.startsWith(root + p.sep)) return null;
  return file;
}

// https only, exact host from the allow-list (optionally www.), no credentials, default port.
function isAllowedExternal(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  return u.protocol === 'https:' && !u.username && !u.password && !u.port &&
    EXTERNAL_ALLOW.has(u.hostname.replace(/^www\./, ''));
}

// Multiplayer (src/net/): while the player is in a room, the page may reach the game's signalling relays
// and nothing else: exactly the hosts in electron/relays.json (the list src/net/transport.js hands to the
// networking library), as wss:// on the default port, no credentials. The peer-to-peer game data itself
// goes over WebRTC (UDP), which is not a web request.
const RELAY_HOSTS = Object.freeze(require('./relays.json').relays.map((h) => String(h).toLowerCase()));
const RELAY_SET = new Set(RELAY_HOSTS);
function isAllowedNet(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  return u.protocol === 'wss:' && !u.username && !u.password && !u.port && RELAY_SET.has(u.hostname.toLowerCase());
}
// the CSP's connect-src entries for them
const relayCsp = () => RELAY_HOSTS.map((h) => `wss://${h}`).join(' ');

// The page's Content Security Policy: one policy for both builds. The desktop shell sends it as a header on
// every app:// response (main.cjs); the web build carries it as a <meta> tag that vite.config.js writes into
// dist/index.html (meta: true leaves out frame-ancestors, which a meta tag can't carry: vercel.json sends that
// one as a header). 'wasm-unsafe-eval': Rapier instantiates its inlined WASM; style 'unsafe-inline': the
// <style> blocks and style attributes of the menus; blob: / data: for three.js textures and models.
function appCsp({ meta = false } = {}) {
  return [
    "default-src 'none'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self' data: blob: ${relayCsp()}`, // the multiplayer signalling relays (electron/relays.json) only
    "media-src 'self' data: blob:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "frame-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    ...(meta ? [] : ["frame-ancestors 'none'"]),
  ].join('; ');
}
// index.html with the policy as the first thing in <head> (the web build)
function withCspMeta(html) {
  const tag = `<meta http-equiv="Content-Security-Policy" content="${appCsp({ meta: true })}">`;
  return html.replace(/<head(\s[^>]*)?>/i, (h) => `${h}\n${tag}`);
}

module.exports = { EXTERNAL_ALLOW, RELAY_HOSTS, resolveAppPath, isAllowedExternal, isAllowedNet, relayCsp, appCsp, withCspMeta };
