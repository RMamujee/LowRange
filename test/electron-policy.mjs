// Unit test for the desktop shell's URL / path policy (electron/policy.cjs): app:// path
// traversal, the shell.openExternal allow-list, the relay allow-list and the page's CSP (also the web
// build's). No Electron needed: node test/electron-policy.mjs
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { resolveAppPath, isAllowedExternal, isAllowedNet, relayCsp, RELAY_HOSTS, appCsp, withCspMeta } = require('../electron/policy.cjs');

let fails = 0;
const check = (name, got, want) => {
  const ok = got === want;
  if (!ok) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${JSON.stringify(got)}${ok ? '' : ' (want ' + JSON.stringify(want) + ')'}`);
};

// ---- app:// -> dist/ ----
// Pathnames are passed raw (still %-encoded and NOT dot-normalised), which is stricter than
// what Chromium hands the handler for a standard scheme.
for (const [p, root] of [[path.win32, 'C:\\Apps\\LowRange\\resources\\app.asar\\dist'], [path.posix, '/opt/LowRange/resources/app.asar/dist']]) {
  const tag = p === path.win32 ? 'win' : 'posix';
  const r = (pathname) => resolveAppPath(root, pathname, p);
  check(`${tag} root -> index.html`, r('/'), p.join(root, 'index.html'));
  check(`${tag} plain asset`, r('/assets/index-abc.js'), p.join(root, 'assets', 'index-abc.js'));
  check(`${tag} encoded space`, r('/models/a%20b.glb'), p.join(root, 'models', 'a b.glb'));
  const denied = [
    '/../package.json', '/..%2fpackage.json', '/%2e%2e/package.json', '/%2e%2e%2f%2e%2e%2fpackage.json',
    '/assets/../../electron/main.cjs', '/%252e%252e/x' /* double-encoded stays literal: allowed below */,
    '/index.html%00.png', '/%00', '/%', '/%E0%A4%A', '/..', '/%2e%2e',
    '/..%2f..%2f..%2f..%2fWindows%2fwin.ini', '/../dist-evil/x', '/..%2fdist2%2fx',
    // backslash is a separator only on Windows (on POSIX it is part of a file name inside dist)
    ...(p === path.win32 ? ['/%2E%2E%5Cpackage.json', '/..\\..\\x', '/assets%5C..%5C..%5Cx'] : []),
  ];
  for (const d of denied) {
    const got = r(d);
    if (d === '/%252e%252e/x') { check(`${tag} double-encoded is a literal name inside dist`, got, p.join(root, '%2e%2e', 'x')); continue; }
    check(`${tag} deny ${d}`, got, null);
  }
  if (p === path.win32) {
    // absolute / UNC / drive paths are joined *under* dist, never replace it
    for (const d of ['/C:/Windows/win.ini', '/C:%5CWindows%5Cwin.ini', '//server/share/x', '/%5C%5Cserver%5Cshare%5Cx', '/%5C%5C%3F%5CC:%5Cx']) {
      const got = r(d);
      check(`win absolute/UNC ${d} stays in dist`, got !== null && got.startsWith(root + '\\'), true);
    }
    // case: a different-case root prefix is not accepted as "inside"
    check('win case trick', resolveAppPath(root, '/..%2fDIST%2fx', p), null);
  }
}

// ---- shell.openExternal allow-list ----
const allow = ['https://github.com/RMamujee/LowRange', 'https://www.github.com/', 'https://threejs.org/docs/', 'https://rapier.rs/', 'https://GITHUB.COM/x', 'https://github%2ecom/' /* host is percent-decoded to github.com */];
const deny = [
  'http://github.com/', 'https://github.com.evil.tld/', 'https://evil.tld/github.com', 'https://github.com@evil.tld/',
  'https://user:pass@github.com/', 'https://github.com:8443/', 'https://evilgithub.com/', 'https://gist.github.com/',
  'https://github.com./', 'https://www.www.github.com/', 'javascript:alert(1)', 'file:///C:/Windows/System32/calc.exe',
  'ms-settings:', 'search-ms:query=x', 'app://lowrange/index.html', 'https://xn--gthub-n4a.com/',
  'https://[::1]/', 'https://127.0.0.1/', '', 'not a url', '\\\\server\\share',
];
for (const u of allow) check(`allow ${u}`, isAllowedExternal(u), true);
for (const u of deny) check(`deny ${u}`, isAllowedExternal(u), false);

// ---- multiplayer signalling: only the relays in electron/relays.json (main.cjs lets them out only while in a room) ----
const relayFile = require('../electron/relays.json').relays;
check('relay list: 8 hosts, plain DNS names', relayFile.length === 8 && relayFile.every((h) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h)) && JSON.stringify(RELAY_HOSTS) === JSON.stringify(relayFile), true);
for (const h of relayFile) { check(`net allow wss://${h}/`, isAllowedNet(`wss://${h}/`), true); check(`net allow wss://${h.toUpperCase()}`, isAllowedNet(`wss://${h.toUpperCase()}`), true); }
const r0 = relayFile[0];
for (const u of [
  'wss://192.168.1.1/', 'wss://127.0.0.1/', 'wss://10.0.0.5:443/', 'wss://[::1]/', 'wss://[fe80::1]/', 'wss://0x7f000001/', 'wss://2130706433/',
  'wss://printer.local/', 'wss://router.lan/', 'wss://localhost/', 'wss://relay.example.net/', 'wss://nostr.example.org:443/path',
  `ws://${r0}/`, `https://${r0}/`, `wss://user:pw@${r0}/`, `wss://${r0}:8443/`, `wss://${r0}.evil.tld/`, `wss://evil${r0}/`, `wss://x.${r0}/`, `wss://${r0}@evil.tld/`,
  'file:///x', 'not a url', '',
]) check(`net deny ${u}`, isAllowedNet(u), false);
check('CSP connect-src names exactly the relays', relayCsp() === relayFile.map((h) => 'wss://' + h).join(' '), true);

// ---- the page's CSP (one policy: the desktop header, and the web build's <meta> tag) ----
const want = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
  "font-src 'self' data:", `connect-src 'self' data: blob: ${relayFile.map((h) => 'wss://' + h).join(' ')}`, "media-src 'self' data: blob:",
  "worker-src 'self' blob:", "object-src 'none'", "frame-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join('; ');
check('desktop CSP: the policy the shell has always sent (no unsafe-eval, no remote script, relays only)', appCsp(), want);
check('web <meta> CSP: the same minus frame-ancestors (a meta tag cannot carry it; vercel.json sends it)', appCsp({ meta: true }), want.replace("; frame-ancestors 'none'", ''));
for (const bad of ["'unsafe-eval'", 'http:', 'https:', 'ws:', '*']) check(`CSP has no ${bad} source`, appCsp().split(/[ ;]+/).includes(bad), false);
const html = withCspMeta('<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="UTF-8" />\n<script type="module" src="./a.js"></script></head></html>');
check('the meta tag is written first in <head>, before any script', /<head>\n<meta http-equiv="Content-Security-Policy" content="default-src 'none'; [^"]+">\n<meta charset/.test(html) && html.indexOf('http-equiv') < html.indexOf('<script'), true);
check('the meta tag is written once', html.split('http-equiv').length - 1, 1);

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
