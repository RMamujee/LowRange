// The multiplayer panel's name and room-code fields while typing: the panel refreshes every second, and that must not
// touch the field under the caret (it used to be rebuilt, which made typing jumpy and could save "Driver").
//   CHROME=<chrome.exe> PORT=<port> node test/net_name.mjs
import { chromium } from 'playwright';
const PORT = process.env.PORT || 5213;
let fails = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-gl=angle', '--enable-unsafe-swiftshader'] });
const P = await browser.newPage();
const errs = []; P.on('pageerror', (e) => errs.push(String(e)));
await P.goto(`http://localhost:${PORT}/?map=race&net=loop`);
await P.waitForFunction(() => window.__game?.car && window.__net, null, { timeout: 120000 });
await P.evaluate(() => window.__net.open());
await P.waitForSelector('#lrNet [data-input=name]');
const name0 = await P.evaluate(() => window.__net.session.state.name);
// type slowly, across several one-second refreshes
await P.click('#lrNet [data-input=name]');
await P.evaluate(() => { window.__nameEl = document.querySelector('#lrNet [data-input=name]'); });
await P.keyboard.type('Rocky Road', { delay: 450 });
const mid = await P.evaluate(() => ({ same: document.querySelector('#lrNet [data-input=name]') === window.__nameEl, focused: document.activeElement === window.__nameEl, value: window.__nameEl.value, saved: window.__net.session.state.name }));
ok(mid.same, 'the name field is the same element after 4 s of typing');
ok(mid.focused, 'it kept the focus');
ok(mid.value === 'Rocky Road', `it holds what was typed ("${mid.value}")`);
ok(mid.saved === name0, `nothing was saved while typing ("${mid.saved}")`);
await P.keyboard.press('Enter');
ok(await P.evaluate(() => window.__net.session.state.name) === 'Rocky Road', 'Enter saves the name');
// an emptied field keeps the name
await P.click('#lrNet [data-input=name]');
await P.keyboard.press('Control+A'); await P.keyboard.press('Delete');
await P.waitForTimeout(2300);
ok(await P.evaluate(() => window.__nameEl.value) === '', 'an emptied field stays empty while you think');
await P.keyboard.press('Tab');
const after = await P.evaluate(() => ({ saved: window.__net.session.state.name, value: window.__nameEl.value }));
ok(after.saved === 'Rocky Road' && after.value === 'Rocky Road', `leaving it empty keeps the name ("${after.saved}", field "${after.value}")`);
// the room-code field
await P.click('#lrNet [data-input=code]');
await P.evaluate(() => { window.__codeEl = document.querySelector('#lrNet [data-input=code]'); });
await P.keyboard.type('k7pq2m', { delay: 450 });
const c = await P.evaluate(() => ({ same: document.querySelector('#lrNet [data-input=code]') === window.__codeEl, focused: document.activeElement === window.__codeEl, value: window.__codeEl.value }));
ok(c.same && c.focused && c.value === 'k7pq2m', `the room-code field keeps focus and text ("${c.value}")`);
ok(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
await browser.close();
console.log(fails ? `${fails} FAILED` : 'all passed'); process.exit(fails ? 1 : 0);
