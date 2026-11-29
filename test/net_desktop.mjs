// Multiplayer in the desktop build (Electron, the dev shell over dist/: run `npm run build` first):
// the shell lets the signalling relays' secure WebSockets out only after the player opens Multiplayer,
// the CSP allows them, a room opens and its relays connect; with REAL=1 PORT=<dev server port> a web
// browser joins the same room and the two see each other's trucks over WebRTC (Electron <-> Chrome).
//   [CHROME=<chrome.exe> PORT=<port> REAL=1] node test/net_desktop.mjs
import { _electron as electron, chromium } from 'playwright';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const app = await electron.launch({ args: [root], cwd: root });
const win = await app.firstWindow();
const errors = [];
win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
win.on('pageerror', (e) => errors.push(String(e)));
await win.waitForFunction(() => window.__game?.car && window.__net, null, { timeout: 90000 });
// before Multiplayer is opened, the shell refuses a WebSocket to the outside
// try a WebSocket from the page: 'open', 'refused' (the shell / CSP stopped it), 'timeout'
const tryWs = (url) => win.evaluate((u) => new Promise((r) => { try { const ws = new WebSocket(u); ws.onopen = () => { ws.close(); r('open'); }; ws.onerror = () => r('refused'); setTimeout(() => r('timeout'), 6000); } catch (e) { r('threw ' + e.message); } }), url);
const RELAY0 = 'wss://' + JSON.parse((await import('node:fs')).readFileSync(join(root, 'electron', 'relays.json'), 'utf8')).relays[0] + '/';
const early = await tryWs(RELAY0);
check(early !== 'open', `before joining a room, even a listed relay (${RELAY0}) is not reached (${early})`);
const loaded = await win.evaluate(() => !!window.__net.session);
check(!loaded, 'no multiplayer code loaded before the menu is opened');
await win.click('#netBtn');
await win.waitForSelector('#lrNet [data-act=create]', { timeout: 30000 });
await win.click('#lrNet [data-act=create]');
await win.waitForFunction(() => window.__net.session?.state.code, null, { timeout: 60000 });
const code = await win.evaluate(() => window.__net.session.state.code);
let relays = 0;
for (let i = 0; i < 30 && relays < 1; i++) { await sleep(500); relays = await win.evaluate(() => window.__net.session.debug().S.transport.health().relays); }
check(relays > 0, `room ${code} open in the desktop app: ${relays} signalling relay connection(s) up`);
for (const u of ['wss://relay.damus.io/', 'wss://127.0.0.1:9/', 'wss://192.168.1.1/']) { const r = await tryWs(u); check(r !== 'open', `in a room, a host not on the relay list is not reached: ${u} (${r})`); }
let joined = null;
if (process.env.REAL === '1' && process.env.CHROME) {
  const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
  const t0 = Date.now();
  await page.goto(`http://localhost:${process.env.PORT || 5213}/?map=park&room=${code}`);
  await page.waitForSelector('#lrNet [data-act=join-offer]', { timeout: 120000 }); // the invite asks first
  await page.click('#lrNet [data-act=join-offer]');
  await page.waitForFunction(() => window.__game?.car && window.__net?.session?.state.code, null, { timeout: 60000 });
  await page.keyboard.press('Escape');
  const t1 = Date.now();
  await page.evaluate(() => document.getElementById('goBtn').click());
  await win.evaluate(() => document.getElementById('goBtn').click());
  for (let i = 0; i < 120 && !joined; i++) {
    await sleep(500);
    const a = await win.evaluate(() => [...window.__net.session.debug().remotes.values()].some((R) => R.shown));
    const b = await page.evaluate(() => [...window.__net.session.debug().remotes.values()].some((R) => R.shown));
    if (a && b) joined = `${((Date.now() - t1) / 1000).toFixed(1)} s after the browser joined (${((Date.now() - t0) / 1000).toFixed(1)} s with its page load)`;
  }
  check(!!joined, `the desktop app and a web browser see each other's trucks${joined ? ': ' + joined : ''}`);
  await page.evaluate(() => window.__net.session.leave());
  await browser.close();
}
await win.evaluate(() => window.__net.session.leave());
const after = await tryWs(RELAY0);
check(after !== 'open', `after leaving the room the relays are shut off again (${after})`);
const relayErr = (e) => /^WebSocket connection to 'wss:\/\//.test(e) || /ERR_BLOCKED_BY_CLIENT|net::ERR_/.test(e) || /^(Refused to connect to|Connecting to) 'wss:.*Content Security Policy/.test(e); // the deliberate tries above, and relays that refuse
const errs = errors.filter((e) => !relayErr(e));
if (errors.length - errs.length) console.log(`  (${errors.length - errs.length} console errors from refused / failed relay connections, incl. the deliberate early one)`);
check(errs.length === 0, `no other console or page errors${errs.length ? ': ' + errs.slice(0, 5).join(' | ') : ''}`);
await app.close();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
