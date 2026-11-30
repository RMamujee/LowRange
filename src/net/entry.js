// Multiplayer entry point: the only piece of src/net/ that loads with the game. It adds the
// Multiplayer button to the menu and does nothing else until the player presses it, or the page was
// opened with ?room=CODE (an invite link), or this tab was in a room before a map switch. Then it loads
// src/net/session.js (and with it the networking library) as a separate chunk.
//
// Consent: joining a room shows your IP address to the other players, so an invite link only opens the
// Multiplayer panel with the code filled in; nothing contacts a relay or a peer until the player presses
// "Join room CODE". Only a tab that joined a room itself (sessionStorage, set by the session on join)
// goes straight back in after the map-switch reload ("Go to <map>").
// main.js: mountNet(ctx) once after setup, netFrame(dt) once per frame before the render.
let ctx = null, session = null, loading = null;

const ROOM_KEY = 'lowrange.net.room';
// a room code as src/net/protocol.js makes them (ROOM_ALPHABET, ROOM_LEN), checked before use or display
const CODE_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;
const cleanCode = (s) => {
  if (typeof s !== 'string' || s.length > 32) return null;
  const c = s.toUpperCase().replace(/[\s-]/g, '');
  return CODE_RE.test(c) ? c : null;
};
// { code, auto }: auto only when this tab already joined that room itself
function pendingRoom() {
  let mine = null;
  try { mine = cleanCode(sessionStorage.getItem(ROOM_KEY)); } catch { /* no session storage */ }
  const link = cleanCode(new URLSearchParams(location.search).get('room'));
  if (mine && (!link || link === mine)) return { code: mine, auto: true };
  if (link) return { code: link, auto: false };
  return null;
}

function load() {
  if (session) return Promise.resolve(session);
  if (!loading) loading = import('./session.js').then((m) => (session = m.createSession(ctx))).catch((e) => { loading = null; console.warn('[net] multiplayer failed to load:', e); throw e; });
  return loading;
}

export async function openMultiplayer() { const s = await load(); s.open(); return s; }

// ctx: { game, courses, toast, scene, camera, getCar, getInput, getRace, isDriving, mapId, maps, winch, noOutline, getMud }
export function mountNet(c) {
  ctx = c;
  const bar = document.getElementById('lrMenuBar') || document.getElementById('mActions');
  if (bar && !document.getElementById('netBtn')) {
    const b = document.createElement('button');
    b.className = 'pbtn'; b.id = 'netBtn'; b.type = 'button';
    const t = document.createElement('span'); t.textContent = 'Multiplayer'; b.appendChild(t);
    b.addEventListener('click', () => { openMultiplayer().catch(() => {}); });
    bar.insertBefore(b, bar.firstChild);
  }
  const pend = pendingRoom();
  if (pend) {
    load().then(async (s) => {
      if (pend.auto) { await s.join(pend.code); s.open(); } // this tab's own room, after a map switch
      else s.offer(pend.code); // an invite link: the panel asks first
    }).catch(() => {});
  }
  window.__net = { open: openMultiplayer, get session() { return session; } };
}

export function netFrame(dt) { if (session) session.frame(dt); }
