// The web build's security headers and notices, headless (no build, no browser):
//  1. vercel.json: the headers a <meta> CSP can't carry (frame-ancestors / X-Frame-Options against framing the
//     invite page's Join button, nosniff, no referrer: invite links carry the room code)
//  2. vite.config.js writes the desktop shell's CSP into index.html as a <meta> tag, at build only
//  3. every package that ships in the game (the lockfile's runtime packages) has its licence copied into
//     dist/licenses/ by the build and into the desktop app's resources/licenses/
//   node test/web_policy.mjs
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { appCsp } = require('../electron/policy.cjs');
let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };

// ---- 1. vercel.json
const vj = JSON.parse(fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const all = (vj.headers || []).find((h) => h.source === '/(.*)');
const H = Object.fromEntries((all?.headers || []).map((h) => [h.key.toLowerCase(), h.value]));
check(!!all, 'vercel.json: one header rule for every path');
check(H['content-security-policy'] === "frame-ancestors 'none'", `the header CSP only forbids framing (the rest is the meta tag): ${H['content-security-policy']}`);
check(H['x-frame-options'] === 'DENY', 'X-Frame-Options DENY (older browsers)');
check(H['x-content-type-options'] === 'nosniff', 'nosniff');
check(H['referrer-policy'] === 'no-referrer', 'no referrer (an invite URL holds the room code)');
check(/camera=\(\)/.test(H['permissions-policy'] || '') && /microphone=\(\)/.test(H['permissions-policy'] || ''), 'no camera / microphone');
check(!/fullscreen|gamepad/.test(H['permissions-policy'] || ''), 'fullscreen and gamepads keep their defaults');
check(Object.keys(vj).every((k) => k === '$schema' || k === 'headers'), 'vercel.json changes headers only (the build stays auto-detected)');

// ---- 2. the CSP meta tag (vite.config.js imports vite: resolved from this or a parent checkout)
const cfg = await import('../vite.config.js');
const plugins = cfg.default.plugins.flat();
const csp = plugins.find((p) => p?.name === 'lowrange-csp');
check(csp?.apply === 'build', 'the CSP plugin runs at build only (the dev server is untouched)');
const src = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const out = csp.transformIndexHtml.handler(src);
const meta = out.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
check(meta?.[1] === appCsp({ meta: true }), 'built index.html carries the shell\'s CSP (relays from electron/relays.json)');
check(out.indexOf('http-equiv') < out.indexOf('<script') && out.indexOf('http-equiv') < out.indexOf('<style'), 'before the first script and style');
check(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(src), 'index.html has no inline script (script-src has no unsafe-inline)');

// ---- 3. licences
const lock = JSON.parse(fs.readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
const runtime = Object.entries(lock.packages).filter(([k, v]) => k.startsWith('node_modules/') && !v.dev && !v.optional).map(([k]) => k.slice('node_modules/'.length));
check(runtime.length >= 6, `runtime packages in the lockfile: ${runtime.join(', ')}`);
for (const name of runtime) check(cfg.BUNDLED_LICENSES.includes(name), `the web build copies ${name}'s licence`);
const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const res = (pkg.build.extraResources || []).map((r) => r.from);
for (const name of runtime) check(res.includes(`node_modules/${name}/LICENSE`), `the desktop app ships ${name}'s licence`);
check(!!cfg.findLicense('three'), 'a licence file is found through a parent checkout\'s node_modules');
check(plugins.some((p) => p?.name === 'lowrange-licenses' && p.apply === 'build'), 'the licence plugin is wired in');

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
