// Multiplayer entry point: the only piece of src/net/ that loads with the game. It adds the
// Multiplayer button to the menu and does nothing else until the player presses it, or the page was
// opened with ?room=CODE (an invite link) or the tab was in a room before a map switch. Then it loads
// src/net/session.js (and with it the networking library) as a separate chunk.
// main.js: mountNet(ctx) once after setup, netFrame(dt) once per frame before the render.
let ctx = null, session = null, loading = null;

const ROOM_KEY = 'lowrange.net.room';
function pendingRoom() {
  const q = new URLSearchParams(location.search).get('room');
  if (q) return q;
  try { return sessionStorage.getItem(ROOM_KEY); } catch { return null; }
}

function load() {
  if (session) return Promise.resolve(session);
  if (!loading) loading = import('./session.js').then((m) => (session = m.createSession(ctx))).catch((e) => { loading = null; console.warn('[net] multiplayer failed to load:', e); throw e; });
  return loading;
}

export async function openMultiplayer() { const s = await load(); s.open(); return s; }

// ctx: { game, courses, toast, scene, camera, getCar, getInput, getRace, isDriving, mapId, maps, winch, noOutline }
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
  const code = pendingRoom();
  if (code) load().then(async (s) => { await s.join(code); s.open(); }).catch(() => {});
  window.__net = { open: openMultiplayer, get session() { return session; } };
}

export function netFrame(dt) { if (session) session.frame(dt); }
