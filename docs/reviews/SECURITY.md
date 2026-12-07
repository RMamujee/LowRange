# LowRange security review

Date: 2026-12-06. Code: `main` at `fc2c972`, plus the fixes on this review's branch.
Supersedes the 2026-11-26 review, which was written before the game had any network feature.

Threat model: a game with no backend and no accounts, now with **peer-to-peer multiplayer rooms**
(`src/net/`, Trystero 0.27.0 over public Nostr relays, then WebRTC data channels between the
players). Worth protecting: the player's machine (desktop build: files, programs, network), the
player's game (it must keep running and only do what the player chose), the player's privacy (IP
address, who plays with whom), the integrity of the shipped build, and the owner's personal data in
a public repository. **Every remote peer is hostile**: anything it sends is attacker-controlled. Local
saves are also untrusted input, but tampering with them only hurts the player who did it.

**Summary: 0 Critical, 0 High, 2 Medium, 10 Low, 10 Info.** Fixed on this branch: M2, L1, L3, L4,
L5, L6 and the critical `cross-spawn` advisory (L7). Open: M1 (room codes can be recovered from the
public relays; needs a wire change and an owner decision), L2 and L8 (accepted, by design), L7's
remaining build-time advisories, and the owner items L9-L10 carried over from the last review.
The decode paths themselves held up: no peer value reaches physics, the scene graph, an array index
or an HTML sink unchecked, and no peer string is used as a plain-object key.

| # | Sev | Finding | Status |
|---|---|---|---|
| M1 | Medium | The 6-character room code is the only secret, and anyone reading the public relays can recover it | **open**: needs a wire change (owner) |
| M2 | Medium | A peer could stall everyone's frames by sending a new look or name in every message | **fixed** |
| L1 | Low | A winch request could be accepted by an Enter meant for the spawn list; asks could flood the prompt | **fixed** |
| L2 | Low | Once a line is accepted, the other player steers its pull (any direction, up to their rated pull) | accepted (consented, capped, L releases) |
| L3 | Low | Snapshot velocities accepted up to 327 m/s and 65 rad/s (honest senders cap at 100 / 60) | **fixed** |
| L4 | Low | Invisible and bidi characters survived in player names (blank and look-alike names) | **fixed** |
| L5 | Low | Web build sent no CSP or security headers; the invite page could be framed | **fixed** (needs a browser check) |
| L6 | Low | Licence notices: none in the web build; desktop missing the networking library's | **fixed**; repo LICENSE is the owner's |
| L7 | Low | `npm audit`: 1 critical (fixed by lockfile), 1 high + 10 moderate left, all build-time only | partly fixed, rest accepted |
| L8 | Low | Room griefing by a member: fill the room, turn away a newcomer, fake run times, rejoin after being ignored | accepted (no accounts) |
| L9 | Low | Carried over: rig name "Cruiser 76" and internal ids `taco` / `lc70` / `wrx` | owner |
| L10 | Low | Carried over: CI is disabled, repository settings, unsigned Windows binaries | owner |
| I1-I10 | Info | Verified controls and inherent exposures, see below | n/a |

---

## Medium

### M1. Room codes can be recovered by anyone reading the public relays (open)
Evidence:
- `src/net/protocol.js:15-16`: a room code is 6 characters from a 31-letter alphabet: 31^6 = 887 million
  codes, about 30 bits.
- `src/net/session.js:130`: `roomId: 'room-' + code, password: 'lowrange-' + code`. The password is derived
  from the code, so it adds nothing once the code is known.
- Trystero 0.27.0 (`@trystero-p2p/core`, `dist/strategy.mjs:57,156`, `dist/utils.mjs:87`,
  `dist/crypto.mjs:93-99`): the room's Nostr topic is `base64url(SHA-256(JSON(["Trystero",
  "lowrange.vercel.app/net", "room-<code>"])))`, one unsalted fast hash. `@trystero-p2p/nostr`
  (`dist/index.mjs:281`) publishes it in clear as the event's `x` tag on the 8 public relays in
  `electron/relays.json`, and every player re-announces it about once a minute while in a room.

Impact: anyone can subscribe to those relays, collect the topics, and hash all 887 million codes once.
That takes minutes on one CPU core and well under a second on a GPU, and one table covers every room
ever made. With a room's code they can join it, which shows them every player's public IP address
(inherent to WebRTC, I1), names, map and live position, and lets them grief it (L2, L8). Without even
joining, the code also gives the PBKDF2 password, so they can decrypt the SDP offers on the relay and
read the players' ICE candidates (IP addresses). The 600,000 PBKDF2 rounds do not help because the
topic hash is the fast path to the code. The game tells players that people in the room see their IP;
it did not say that strangers can get into the room.

Fix (not done here): this needs more entropy in what both ends hash, which older clients cannot
follow. The brief requires an older client to keep meeting a current one (an older client only
accepts 6-character codes, `parseRoomCode` and `src/net/entry.js:15`), so I did not change it.
Owner's choice, at the next protocol change:
- Make codes at least 12 characters (31^12 = 7.9e17, about 60 bits; out of reach for offline hashing),
  keep accepting 6-character codes for a release, and say in the panel that an old game can't join a
  new room. Or
- Keep the short code people read aloud, and add a random secret of 16+ characters that travels only in
  the invite link (for example `#k=...` in the fragment, which is never sent to a server), mixed into
  `roomId` and `password`. Typed-in codes would then be for the old, weaker rooms only.
Either way `roomId` must carry the entropy, not just `password`, because the topic is hashed from
`roomId`. Until then the root `SECURITY.md` says that a room is not private.

### M2. Info flood: a new look or name in every message stalled the victim's frames (fixed)
Evidence: before the fix, every `hello` / `info` from an established peer was applied at once
(`src/net/room.js`, `gotMsg`). A changed `car` clears that peer's snapshot buffer and makes
`session.js:217,268` dispose and rebuild the whole remote truck (`new RemoteTruck`, which clones the rig's
models and builds its VehicleView, about 250 meshes) on the next frame. A changed name draws a new
canvas texture. The only limit was the general message bucket (8 a second, a burst of 24), so one peer
could force 8 truck rebuilds a second, and 7 peers 56 a second, at no cost to themselves.

Impact: a frame-rate denial of service for everyone in the room, by any member (and given M1, by
anyone). Nothing crashes, but the game becomes unplayable.

Fix: `src/net/room.js:19-22,66,101,131,173`. A per-peer info bucket (`ROOM.INFO_RATE` 1 a second, burst 4)
on top of the message bucket. The first hello is always applied at once. Over the rate, the newest info
waits and `tick()` applies it at the next free slot, so it is never lost and never faster, like mud.
An honest client sends one info per garage or name change. Clicking through paints quickly now reaches
the others up to a second later, with the truck held on its last look meanwhile. No wire change.
Test: `node test/net_hostile.mjs` part 3 (20 look changes at once: 4 rebuilds; 8 a second for 10 s:
1.0 a second; the last one lands; one honest change applies at once). Part 3 of `test/net_protocol.mjs`
still passes.

---

## Low

### L1. Winch request consent: an Enter for something else could accept it (fixed)
Evidence (before): `src/net/session.js` `onKey` accepted the pending request on any Enter while driving.
Enter is also the spawn list's key on the big map (`src/hud/hud.js:616`, routed by `src/main.js:613`, which
calls `preventDefault`), and a peer can send `tow ask` at any moment and as often as the message rate
allows. A request that was turned down could be sent again at once, and a repeat from the same peer
re-showed the prompt and added a feed note each time.

Impact: a player choosing a spawn point could accept another player's winch line without seeing the
prompt. That player can then pull their truck (L2) until they notice and press L. Repeated asks also
spammed the feed.

Fix: `AskGate` in `src/net/tow.js:122-144`, used in `src/net/session.js:317-321,381-383,411`. Enter accepts
only a prompt that has been up 600 ms (`ASK.ARM`), only if no earlier handler used the key
(`defaultPrevented`: the spawn list), and never on a key repeat. A repeat of the request on screen changes
nothing. A player whose request was turned down (L, or 15 s without an answer) is answered no for 5 s.
The list is bounded at 64 entries. Test: `node test/net_hostile.mjs` part 4. `net_browser.mjs` presses
Enter more than 1 s after its prompt appears, so its timing is unaffected (not run here).

### L2. An accepted line can be steered by the other player (accepted)
Evidence: `src/net/session.js:400-408` and `src/net/tow.js:73-84,86-111`. The pulled end aims its row at
the winching truck's fairlead as that peer reports it (position anywhere within +-1000 m, its velocity,
and its line length). The force is capped at the rated pull of the peer's rig, computed locally from the
rig id (`ratedPull`, about 38.8 kN for the Cruiser), never taken from the peer. The line lets go when the
reported end is more than the line length plus 8 m away.
Impact: after a player has accepted a line, a modified client can report its truck a few metres away in
any direction, including straight up, with a line length of 0, and drag the victim's truck that way at
up to the rated pull (about 1.5 g on a light rig). It is bounded by the cap, needs the victim's consent
(L1), and L lets go at any time while driving.
Not fixed: physically checking the other end (for example that its reported point is on or near the
ground) needs terrain queries in the line code. Suggested if this is abused: drop the line when the
reported end moves faster than its reported velocity explains, or sits more than a few metres above the
terrain (`heightAt`).

### L3. Snapshot velocities wider than an honest sender's (fixed)
Evidence: `src/net/protocol.js:103-104` encodes velocity within +-100 m/s and angular velocity within
+-60 rad/s, but the decoder read the full i16 range (up to 327.67 m/s and 65.5 rad/s). The values feed
the remote truck's extrapolation (`src/net/interp.js:130-131`), the teleport test and the tow damping term
(`src/net/tow.js:106`).
Impact: small. Values stayed finite and the tow force stayed capped, but a peer could make its truck
jump about 80 m in a 250 ms extrapolation and push the line's damping to its cap.
Fix: `src/net/protocol.js:138-140` clamps both on receive to the encoder's limits. Honest packets decode
exactly as before (PROTO unchanged). Test: `node test/net_hostile.mjs` part 1.

### L4. Invisible characters in player names (fixed)
Evidence: `src/net/protocol.js:171`. `BAD_CHARS` dropped control, zero-width and most bidi marks, but kept
U+061C (Arabic letter mark, a bidi control), U+3164 / U+115F / U+1160 / U+FFA0 (Hangul fillers, which
render blank), U+00AD (soft hyphen), U+034F, U+17B4-17B5, U+180B-180F, U+2060-2064 and U+FEFF.
Impact: a name that looks blank, or that looks exactly like another player's ("Bob" plus an invisible
character), shown in the panel, the name tags, the feed and the winch prompt ("Bob wants to winch your
truck"). Text only, never markup (I3).
Fix: those characters are stripped too. A name left empty becomes "Driver" as before. Ordinary letters
and emoji are untouched. Names are still not unique: two players may pick the same one, and the colour
swatch and pip are what tell them apart. Test: `node test/net_hostile.mjs` part 2.

### L5. The web build sent no CSP or security headers (fixed, needs a browser check)
Evidence (before): no `vercel.json`, no CSP `<meta>` in `index.html`. The desktop shell has sent a strict
CSP since the first review, but the website, which is what most players use, had none. Nothing was
injectable (I3, I7), so this was defence in depth, except for one real case: the invite page
(`?room=CODE`) shows a **Join room** button whose click exposes your IP to that room, and the page could be
framed by any site, which allows clickjacking that button.
Fix:
- `electron/policy.cjs:45-71`: `appCsp()` is now the one policy, and the shell sends it as before
  (`electron/main.cjs:20-22`; the string is unchanged, the test compares it). `withCspMeta()` writes it into a page.
- `vite.config.js`: at **build only**, `webCsp()` writes the same policy as the first `<meta>` in
  `dist/index.html` (without `frame-ancestors`, which a meta tag can't carry). The dev server is untouched.
  The relays come from `electron/relays.json`, so the list can't drift.
- `vercel.json` (new, headers only, the build stays auto-detected): `Content-Security-Policy:
  frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: no-referrer` (an invite URL holds the room code), `Cross-Origin-Opener-Policy:
  same-origin`, and a `Permissions-Policy` that turns off camera, microphone, geolocation, payment and USB.
Why it should not break the game: it is the policy the desktop build already runs under, including
multiplayer (`test/net_desktop.mjs`). `'wasm-unsafe-eval'` for Rapier's inlined WASM, `blob:` / `data:`
for three.js, `wss://` for exactly the 8 relays; WebRTC and STUN are not governed by CSP. Vercel's preview
toolbar script (`vercel.live`) will be blocked on preview deployments only.
Tests: `node test/electron-policy.mjs` (the policy string, no `unsafe-eval` / scheme / `*` sources, the meta
tag placed first) and `node test/web_policy.mjs` (vercel.json, the plugin at build only, index.html has no
inline script). **Not verified here** (the brief ruled out builds and browsers): a `vite build` +
`vite preview` run with multiplayer and no CSP console errors, and the headers on a Vercel preview.

### L6. Licence notices (fixed; the repository licence is the owner's)
Evidence: the game bundles three.js (MIT), Rapier (Apache-2.0), and since multiplayer Trystero,
`@trystero-p2p/core`, `@trystero-p2p/nostr` and `@noble/secp256k1` (all MIT). The production bundle strips
licence comments. The web build shipped no notices at all, and the desktop app shipped only three's and
Rapier's.
Fix: `vite.config.js` `licenses()` copies each bundled package's LICENSE to `dist/licenses/` at build (both
builds carry them; the website serves them at `/licenses/`), and fails the build if one is missing.
`package.json` `build.extraResources` adds the four new ones to the desktop app's `resources/licenses/`.
`test/web_policy.mjs` checks that every runtime package in the lockfile is in both lists, so a new
dependency can't ship without its notice. An About link to them is optional (code owners).
Owner: the repository still has no `LICENSE` file while `package.json` says `ISC`.

### L7. Dependency audit (partly fixed, rest accepted)
`npm audit --omit=dev`: **0 vulnerabilities** before and after. The full audit went from 13 (1 critical,
1 high, 11 moderate) to 12 (1 high, 11 moderate) with `npm audit fix --package-lock-only`: only dev
packages moved, by patch or minor (`cross-spawn` 7.0.6 -> 7.1.2, the critical one; `electron-builder` and
`app-builder-lib` 26.18.0 -> 26.18.1, `builder-util` 26.16.0 -> 26.18.1, `tar` 7.5.23 -> 7.5.24, `js-yaml`,
`brace-expansion`, `undici` under node-gyp, `@noble/hashes`). No runtime package changed.
Left: `tar` <= 8.0.1 (high; fixed only in tar 8, which `app-builder-lib` and `node-gyp` don't allow), and
`glob` / `minimatch` (moderate) through `electron-builder`'s `@electron/asar` / `@electron/universal`. Their
only fix is `npm audit fix --force`, which would downgrade electron-builder to 25.x. All of them run only
on the build machine, on archives and glob patterns from our own build (the Electron binary is
checksum-verified, node-gyp headers come from nodejs.org). Accepted until electron-builder moves to tar 8;
Dependabot will offer it.

### L8. Room griefing by a member (accepted)
A member of a room can: fill the 7 free places with extra identities so no one else gets in
(`src/net/room.js:59`); answer a newcomer's hello with `full` in its first 20 s while no one else has
answered it, which turns the newcomer away (`room.js:108-114`, a documented trade-off so that a full room can
turn people away); announce fake run times (cheating is out of scope); and come back under a new peer id
after being ignored for flooding (Trystero gives a new id per join). All of these need the room code
(see M1) and none touches the victim's machine or truck. With no accounts there is no identity to ban.
The per-peer colour map and the ignored set grow by one entry per identity seen, bounded by how fast
WebRTC connections can be made.

### L9. Carried over: real vehicle names (owner)
The 2026-11-26 review's M1. The user-facing blurbs are clean now (`src/specs.js:14,45,77`). Left: the rig name
"Cruiser 76" (`src/specs.js:44`, reads as "Land Cruiser 76"), the internal ids `taco` / `lc70` / `wrx` (in
file names in the shipped build and in `?shot=` URLs), and code comments and function names in
`src/vehicle_view.js:236,297`. Not a security issue; trademark exposure. Owner's call.

### L10. Carried over: CI, repository settings, signing (owner)
- CI: the workflow from the last review now sits disabled in `docs/ci/ci.yml.disabled`, so nothing runs on
  push. If it is turned back on, it now also runs `test/net_protocol.mjs`, `test/net_hostile.mjs` and
  `test/web_policy.mjs` (added to the disabled file on this branch).
- `.github/dependabot.yml` is in place (npm weekly, actions monthly). Owner: confirm Dependabot alerts and
  security updates and private vulnerability reporting are on (the root `SECURITY.md` points to it), and
  optionally protect `main`.
- Windows binaries are unsigned (SmartScreen "Unknown publisher"). Options as before: Azure Trusted
  Signing or an OV/EV certificate; until then publish SHA-256 hashes beside releases.

---

## Info (verified, no action needed)

**I1. What multiplayer exposes by design.** Joining a room shows your public IP address to every
other player in it (WebRTC connects the browsers directly, and there is no TURN relay). The 8 Nostr relays
see your IP, the room's topic hash and when you are in a room; the STUN servers in
`src/net/transport.js:30-33` (Google, Cloudflare, Nextcloud) see your IP. The panel says players see each
other's IP (`src/net/ui.js:113,167`). An invite link only opens the panel; nothing connects until the player
presses Join (`src/net/entry.js`), and only a tab that joined itself rejoins after a reload. The root
`SECURITY.md` now says all of this, plus M1.

**I2. Decode paths.** Snapshots: exact sizes only, a unit quaternion or nothing, positions within +-1000 m,
every number finite and clamped, written into a preallocated object (`src/net/protocol.js:122-158`). Room
messages: plain JSON objects only (`checkMsg` rejects other prototypes), size-capped, known types and fields,
enums from Sets, numbers clamped, strings cleaned and capped. Every peer-supplied string that is used as a key
goes into a `Map` or `Set`: rig ids, map ids, peer ids, best-list keys. Rig looks are matched against
`garage.sanitizeBuild`'s allow-list with `===`. The pixel fonts index plain objects by single characters only,
which can't be `__proto__` or `constructor`. `node test/net_protocol.mjs` fuzzes 20,000 snapshots and 20,000
messages plus a hostile list, through the room too: nothing throws.

**I3. Peer text never reaches HTML.** The panel, feed and prompt use `textContent` (`src/net/ui.js:50,92`),
name tags are canvas text (`src/net/remote_view.js:81-94`), toasts and the winch board are drawn by the HUD's
pixel font on canvases. `focusAct` / `data-act` selectors are built from our own ids and the map Set.

**I4. Electron: what multiplayer loosened.** Only the minimum. The CSP's `connect-src` names the 8 relays as
`wss://` (`electron/policy.cjs:57`), and the `webRequest` filter lets them out only while the player is in a
room (`electron/main.cjs:139-147`, `lowrange:enable-net` / `disable-net`, both checking the sender is
`app://lowrange`): `wss:` only, default port, no credentials, exact host (`isAllowedNet`, tested against IP
literals, local names, ports, look-alike hosts). Permissions, navigation, `setWindowOpenHandler`, the `app://`
path handling, IPC and the fuses are unchanged from the last review. WebRTC and STUN traffic is not a web
request, so neither CSP nor the filter governs it: page code could open peer connections at any time. Only
first-party code runs in the page, so this is the same trust as before. Not verified: whether Electron 45 hides
LAN addresses in host candidates the way Chrome does (mDNS).

**I5. Rate limits.** Per peer: snapshots 30 a second (burst 45), room messages 8 (burst 24), mud 4, info 1
(M2); 400 drops and the peer is ignored for the session (`src/net/room.js:12-25,80-85`). Trystero refuses
messages over 64 KB (`src/net/transport.js:37`) and the room over 8 players.

**I6. Trystero.** Pinned to exactly 0.27.0 (MIT; runtime dependencies `@trystero-p2p/core`,
`@trystero-p2p/nostr`, `@noble/secp256k1`; no `eval`, `new Function`, workers or WASM in them). Only our relay
list is used (Trystero's own 30 defaults are never contacted). I read its topic, key derivation and SDP
encryption code (M1); its wire framing and handshake were not audited.

**I7. Web page inputs and storage, re-checked.** `innerHTML` writes (`src/main.js:435,440,553,696,742,767`,
`src/garage_ui.js:128,152`, `src/settings.js:211`, `src/hud/hud.js:63`) interpolate code constants, numbers, or
`lastSpawn.name`, which comes from the map's own spawn list matched by a saved id (`src/spawns.js:286-289`). No
`insertAdjacentHTML`, `document.write`, `outerHTML`, `eval` or `new Function` in `src/`. URL parameters:
`?map=` selects one of six literal imports (`src/terrain.js:17-21`), `?room=` must match the code alphabet
(`src/net/entry.js:15-20`), `?car=` is clamped, `?shot=` checked against known ids, `?time=` / `?lights=`
parsed and range-checked (`src/daynight/store.js`), `?net=loop` only picks the test transport. Storage:
settings use `Object.hasOwn` (the last review's L3 is fixed, `src/settings.js:56-74,110-115`), builds are
allow-listed, the day / night store and waypoints are range-checked, the player name goes through `cleanName`.

**I8. Shipped assets.** `node scripts/png-metadata.mjs` reports no text chunks: the last review's L2 (a local
path in the loading-screen PNGs) is fixed. `art/blender/loading_screen.blend1` is no longer tracked.

**I9. Secrets and personal data.** `git grep` over tracked files for API-key, token and private-key patterns,
mail addresses and the owner's user name found nothing. Every commit's author and committer is the GitHub
noreply address. `test/local_paths.mjs` passes.

**I10. Not reviewed.** Physics and gameplay code outside the multiplayer hooks; Trystero's internals beyond
the parts named in I6; the packaged installer (not built for this review).
