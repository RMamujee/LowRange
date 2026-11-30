// Multiplayer screens: the Multiplayer panel (opened from the menu), a small feed of room events
// while driving, and the line prompt. In the menu's pixel style (the same frame, parchment and button
// art variables as the F10 settings overlay, src/menu/menu.css). Every piece of text that came from
// another player is set with textContent, never as HTML. Keyboard: Tab / arrows move between
// controls, Enter presses, Esc closes; while the panel is open the game sees no keys.

const CSS = `
#lrNet { position: fixed; inset: 0; z-index: 40; display: flex; align-items: center; justify-content: center; background: rgba(30, 18, 10, 0.5);
  font-family: var(--pix, monospace); font-size: var(--f1, 18px); line-height: var(--lh1, 24px); color: var(--text, #2a1a14);
  -webkit-font-smoothing: none; will-change: transform; }
#lrNet.hidden { display: none; }
#lrNet .box { width: min(calc(100vw - 16 * var(--p, 2px)), calc(300 * var(--p, 2px))); max-height: 94vh; overflow-y: auto;
  border: calc(6 * var(--p, 2px)) solid transparent; border-image: var(--frame-wood) 6 / calc(6 * var(--p, 2px)) stretch;
  background: #f4e5b9 var(--tex-paper) 0 0 / calc(48 * var(--p, 2px)); background-clip: padding-box; image-rendering: pixelated;
  padding: calc(4 * var(--p, 2px)) calc(8 * var(--p, 2px)) calc(6 * var(--p, 2px)); --focus: #c4392b; }
#lrNet h2 { margin: 0 0 calc(3 * var(--p, 2px)); font-size: var(--f2, 36px); line-height: var(--lh2, 48px); font-weight: normal; }
#lrNet h3 { margin: calc(4 * var(--p, 2px)) 0 calc(1 * var(--p, 2px)); font-size: inherit; font-weight: normal; color: var(--text-soft, #5e3f24); }
#lrNet p { margin: calc(2 * var(--p, 2px)) 0; }
#lrNet .soft { color: var(--text-soft, #5e3f24); }
#lrNet .row { display: flex; align-items: center; gap: calc(4 * var(--p, 2px)); margin: calc(3 * var(--p, 2px)) 0; flex-wrap: wrap; }
#lrNet .grow { flex: 1; }
#lrNet button {
  --face: #e6b77a; --hi: #f6d7a0; --lo: #cf9757; font: inherit; color: var(--text, #2a1a14); background: var(--face); border: 0; border-radius: 0; cursor: pointer;
  padding: var(--p, 2px) calc(4 * var(--p, 2px)) calc(2 * var(--p, 2px)); margin: var(--p, 2px) var(--p, 2px) calc(3 * var(--p, 2px));
  box-shadow: inset 0 var(--p, 2px) 0 var(--hi), inset 0 calc(-1 * var(--p, 2px)) 0 var(--lo), 0 0 0 var(--p, 2px) var(--ol, #2a1a14), 0 calc(2 * var(--p, 2px)) 0 0 var(--ol, #2a1a14); }
#lrNet button:hover { --face: #f0c78e; }
#lrNet button:active { transform: translateY(var(--p, 2px)); }
#lrNet button.primary { --face: var(--amber, #ffb347); --hi: #ffe08a; --lo: #d9922f; }
#lrNet button:disabled { opacity: .5; cursor: default; }
#lrNet button:focus { outline: none; }
#lrNet :is(button, input):focus-visible { outline: var(--p, 2px) solid var(--focus); outline-offset: calc(2 * var(--p, 2px)); }
#lrNet input[type=text] { font: inherit; color: var(--text, #2a1a14); background: #fff8de; border: 0; border-radius: 0; padding: 0 calc(3 * var(--p, 2px));
  box-shadow: 0 0 0 var(--p, 2px) var(--ol, #2a1a14), inset 0 var(--p, 2px) 0 #e0c68d; width: calc(90 * var(--p, 2px)); }
#lrNet .code { font-size: var(--f2, 36px); line-height: var(--lh2, 48px); letter-spacing: calc(2 * var(--p, 2px)); }
#lrNet .status { min-height: var(--lh1, 24px); }
#lrNet .status.bad { color: #a8281c; }
#lrNet ul { list-style: none; margin: 0; padding: 0; }
#lrNet li { display: flex; gap: calc(4 * var(--p, 2px)); align-items: center; padding: var(--p, 2px) 0; border-bottom: var(--p, 2px) solid #e0c68d; }
#lrNet li .nm { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#lrNet li .sw { width: calc(5 * var(--p, 2px)); height: calc(5 * var(--p, 2px)); box-shadow: 0 0 0 var(--p, 2px) var(--ol, #2a1a14); }
#lrNet .foot { display: flex; justify-content: space-between; align-items: center; margin-top: calc(5 * var(--p, 2px)); padding-top: calc(3 * var(--p, 2px)); border-top: var(--p, 2px) solid #e0c68d; color: var(--text-soft, #5e3f24); }
#lrNetFeed { position: fixed; top: calc(6 * var(--p, 2px)); left: 50%; transform: translateX(-50%); z-index: 8; pointer-events: none; display: flex; flex-direction: column; align-items: center; gap: var(--p, 2px);
  font-family: var(--pix, monospace); font-size: var(--f1, 18px); line-height: var(--lh1, 24px); -webkit-font-smoothing: none; }
#lrNetFeed div { color: #f8e8b8; background: rgba(42, 26, 20, 0.84); padding: 0 calc(4 * var(--p, 2px)); box-shadow: 0 0 0 var(--p, 2px) #2a1a14; transition: opacity .6s; }
#lrNetPrompt { position: fixed; left: 50%; bottom: 22%; transform: translateX(-50%); z-index: 8; pointer-events: none; font-family: var(--pix, monospace); font-size: var(--f1, 18px); line-height: var(--lh1, 24px);
  color: #2a1a14; background: #ffd866; padding: calc(2 * var(--p, 2px)) calc(6 * var(--p, 2px)); box-shadow: 0 0 0 var(--p, 2px) #2a1a14, 0 calc(2 * var(--p, 2px)) 0 #2a1a14; -webkit-font-smoothing: none; }
#lrNetPrompt.hidden, #lrNetFeed.hidden { display: none; }
`;

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const btn = (label, fn, cls = '') => { const b = el('button', cls, label); b.type = 'button'; b.addEventListener('click', fn); return b; };

export class NetUi {
  // h: { create(), join(code), leave(), setName(name), copyInvite(), switchMap(mapId), state() }
  constructor(h) {
    this.h = h;
    const st = el('style'); st.textContent = CSS; document.head.appendChild(st); this.style = st;
    this.feed = el('div'); this.feed.id = 'lrNetFeed'; document.body.appendChild(this.feed);
    this.prompt = el('div', 'hidden'); this.prompt.id = 'lrNetPrompt'; document.body.appendChild(this.prompt);
    this.root = el('div', 'hidden'); this.root.id = 'lrNet';
    this.root.setAttribute('role', 'dialog'); this.root.setAttribute('aria-label', 'Multiplayer');
    this.box = el('div', 'box'); this.root.appendChild(this.box);
    document.body.appendChild(this.root);
    this.root.addEventListener('mousedown', (e) => { if (e.target === this.root) this.close(); });
    this.onKey = (e) => {
      if (!this.isOpen) return;
      e.stopImmediatePropagation(); // the game sees nothing while the panel is up (typing a name, a code)
      if (e.code === 'Escape') { e.preventDefault(); this.close(); return; }
      if (e.code === 'Enter' && e.target?.dataset?.enter) { e.preventDefault(); this.box.querySelector(`[data-act="${e.target.dataset.enter}"]`)?.click(); }
      if ((e.code === 'ArrowDown' || e.code === 'ArrowUp') && e.target?.tagName !== 'INPUT') {
        const f = [...this.box.querySelectorAll('button:not(:disabled), input')];
        const i = f.indexOf(document.activeElement);
        if (f.length) { e.preventDefault(); f[(i + (e.code === 'ArrowDown' ? 1 : -1) + f.length) % f.length].focus(); }
      }
    };
    addEventListener('keydown', this.onKey, true);
    this.feedTimers = new Set();
  }
  get isOpen() { return !this.root.classList.contains('hidden'); }
  open() { this.root.classList.remove('hidden'); this.render(); (this.box.querySelector('button.primary') || this.box.querySelector('input, button'))?.focus({ preventScroll: true }); }
  close() { this.root.classList.add('hidden'); if (this.root.contains(document.activeElement)) document.activeElement.blur(); }

  // a line in the feed for a few seconds (text only)
  note(text, secs = 5) {
    const d = el('div', '', text);
    this.feed.appendChild(d);
    while (this.feed.children.length > 4) this.feed.firstChild.remove();
    const t1 = setTimeout(() => { d.style.opacity = '0'; }, secs * 1000);
    const t2 = setTimeout(() => { d.remove(); this.feedTimers.delete(t1); this.feedTimers.delete(t2); }, secs * 1000 + 700);
    this.feedTimers.add(t1); this.feedTimers.add(t2);
  }
  setPrompt(text) { if (!text) { this.prompt.classList.add('hidden'); return; } this.prompt.textContent = text; this.prompt.classList.remove('hidden'); }

  // rebuild the panel from the session's state (called on changes and every second while open)
  render() {
    if (!this.isOpen) return;
    const s = this.h.state();
    if (!this.top) this.build(s);
    // the two text fields are never rebuilt (a rebuild every second under the caret made typing jumpy and could save a
    // half-typed or empty name); only the parts around them are
    const focusAct = document.activeElement?.dataset?.act;
    if (document.activeElement !== this.nameIn && this.nameDraft == null && this.nameIn.value !== s.name) this.nameIn.value = s.name;
    if (this.codeDraft != null) { this.codeIn.value = this.codeDraft; this.codeDraft = null; } // an invite link's code
    this.codeRow.style.display = s.code ? 'none' : '';
    this.joinBtn.disabled = s.busy;
    this.mid.replaceChildren(); this.rest.replaceChildren();
    let b = this.mid;
    const status = el('p', 'status' + (s.error ? ' bad' : ''), s.error || s.status || '');
    status.setAttribute('aria-live', 'polite');
    b.appendChild(status);
    if (!s.code) {
      if (s.offer) { // an invite link: nothing has connected yet; joining is the player's choice
        b.appendChild(el('p', '', `You were invited to room ${s.offer}. Joining connects you to its players, who will see your IP address.`));
        const r0 = el('div', 'row');
        const jo = btn(`Join room ${s.offer}`, () => this.h.join(s.offer), 'primary'); jo.dataset.act = 'join-offer'; jo.disabled = s.busy; r0.appendChild(jo);
        b.appendChild(r0);
      }
      const r1 = el('div', 'row');
      const cr = btn('Create room', () => this.h.create(), s.offer ? '' : 'primary'); cr.dataset.act = 'create'; cr.disabled = s.busy; r1.appendChild(cr);
      b.appendChild(r1);
    } else {
      b = this.rest;
      const r = el('div', 'row');
      r.appendChild(el('span', '', 'Room'));
      r.appendChild(el('span', 'code grow', s.code));
      const cp = btn(s.copied ? 'Copied' : 'Copy invite link', () => this.h.copyInvite(), 'primary'); cp.dataset.act = 'copy'; r.appendChild(cp);
      b.appendChild(r);
      b.appendChild(el('h3', '', `Players (${s.players.length + 1} of 8)`));
      const ul = el('ul');
      const me = el('li'); const sw0 = el('span', 'sw'); sw0.style.background = '#f8e8b8'; me.append(sw0, el('span', 'nm', `${s.name} (you)`), el('span', 'soft', s.mapName));
      ul.appendChild(me);
      for (const p of s.players) {
        const li = el('li');
        const sw = el('span', 'sw'); sw.style.background = p.color; li.appendChild(sw);
        li.appendChild(el('span', 'nm', p.name));
        li.appendChild(el('span', 'soft', p.where));
        if (p.ping != null) li.appendChild(el('span', 'soft', `${p.ping} ms`));
        if (p.otherMap) { const go = btn(`Go to ${p.otherMapName}`, () => this.h.switchMap(p.otherMap)); go.dataset.act = 'go-' + p.otherMap; li.appendChild(go); }
        ul.appendChild(li);
      }
      b.appendChild(ul);
      if (!s.players.length) b.appendChild(el('p', 'soft', 'Waiting for players. Send them the code or the invite link.'));
      if (s.bests.length) {
        b.appendChild(el('h3', '', 'Best times this session'));
        const bl = el('ul');
        for (const t of s.bests) { const li = el('li'); li.append(el('span', 'nm', t.trail), el('span', '', t.who), el('span', 'soft', t.time)); bl.appendChild(li); }
        b.appendChild(bl);
      }
      const r3 = el('div', 'row');
      const lv = btn('Leave room', () => this.h.leave()); lv.dataset.act = 'leave'; r3.appendChild(lv);
      b.appendChild(r3);
    }
    b = this.rest;
    b.appendChild(el('p', 'soft', 'Driving: K picks another player\'s truck as a winch anchor too; they press Enter to accept, L to let go.'));
    const foot = el('div', 'foot');
    foot.appendChild(el('span', '', 'Esc to close'));
    const cl = btn('Close', () => this.close()); cl.dataset.act = 'close'; foot.appendChild(cl);
    b.appendChild(foot);
    // keep focus on the button it was on across a re-render (the text fields are never rebuilt, so they keep theirs)
    if (focusAct && !this.box.contains(document.activeElement)) this.box.querySelector(`[data-act="${focusAct}"]`)?.focus({ preventScroll: true });
  }

  // the parts of the panel that are built once: the heading, the name row and the room-code row
  build(s) {
    this.top = el('div'); this.mid = el('div'); this.codeRow = el('div', 'row'); this.rest = el('div');
    this.top.appendChild(el('h2', '', 'Multiplayer'));
    this.top.appendChild(el('p', 'soft', 'Peer to peer: players in a room can see each other\'s IP addresses.'));
    const nameRow = el('div', 'row');
    nameRow.appendChild(el('span', '', 'Your name'));
    const name = el('input'); name.type = 'text'; name.maxLength = 16; name.value = s.name; name.dataset.input = 'name'; name.dataset.enter = 'name';
    name.setAttribute('aria-label', 'Your name'); name.autocomplete = 'off'; name.spellcheck = false;
    name.addEventListener('input', () => { this.nameDraft = name.value; });
    name.addEventListener('focus', () => name.select()); // typing replaces the old name instead of adding to it
    // an empty field keeps the name you had (it used to turn into "Driver")
    const saveName = () => { const v = name.value.trim(); this.nameDraft = null; if (v) this.h.setName(v); name.value = this.h.state().name; };
    name.addEventListener('change', saveName);
    nameRow.appendChild(name);
    const save = btn('Save', saveName); save.dataset.act = 'name'; nameRow.appendChild(save);
    this.top.appendChild(nameRow);
    this.nameIn = name;
    this.codeRow.appendChild(el('span', '', 'Room code'));
    const code = el('input'); code.type = 'text'; code.maxLength = 8; code.placeholder = 'ABC234'; code.dataset.input = 'code'; code.dataset.enter = 'join';
    code.setAttribute('aria-label', 'Room code'); code.autocomplete = 'off'; code.spellcheck = false;
    this.codeRow.appendChild(code);
    this.codeIn = code;
    this.joinBtn = btn('Join', () => this.h.join(code.value)); this.joinBtn.dataset.act = 'join'; this.codeRow.appendChild(this.joinBtn);
    this.box.replaceChildren(this.top, this.mid, this.codeRow, this.rest);
  }

  dispose() {
    removeEventListener('keydown', this.onKey, true);
    for (const t of this.feedTimers) clearTimeout(t);
    this.root.remove(); this.feed.remove(); this.prompt.remove(); this.style.remove();
  }
}
