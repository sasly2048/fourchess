import * as E from './engine.js';
import { LEVELS } from './ai.js';
import { Room, CLOCKS, timeLeft, mySeats, botTurn } from './room.js';
import { identity, connect, seal, unseal } from './net.js';
import { pieceSvg, PIECE_NAMES } from './pieces.js';
import { sound, playSound } from './sound.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls = '', text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const CLOCK_NAMES = { none: 'No clock', '5': '5 min + 5 s', '10': '10 min + 10 s', '20': '20 min + 15 s' };
const saved = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } },
};

// ---- Bots think in a worker so the board never freezes ----
const worker = new Worker(new URL('./bot-worker.js', import.meta.url), { type: 'module' });
const thinking = new Map();
let jobs = 0;
worker.onmessage = ({ data }) => { thinking.get(data.id)(data.move); thinking.delete(data.id); };
const choose = (g, level) => new Promise((done) => { thinking.set(++jobs, done); worker.postMessage({ id: jobs, g, level }); });

// ---- The table: one game being shown, local or online ----
// { kind, g, seats: [{ name, bot }], mine: [seats this device plays], act(name, data), clock(o) -> ms | null }
let table = null, shown = null, view = 0, sel = null, targets = [], timer = 0;

function show(screen) {
  for (const s of ['home', 'lobby', 'game']) $(s).hidden = s !== screen;
  if (screen !== 'game') { table = null; shown = null; }
  if (screen === 'home') $('resume').hidden = !saved.get('local');
}
function toast(text) {
  $('toast').textContent = text; $('toast').classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => $('toast').classList.remove('show'), 2600);
}
function dialog(title, hint, buttons, body) {
  const d = $('dialog');
  d.replaceChildren(el('h2', '', title), el('p', 'hint', hint));
  if (body) d.append(body);
  const row = el('div', 'row');
  for (const [text, fn, cls] of buttons) { const b = el('button', cls || '', text); b.onclick = () => { d.close(); fn?.(); }; row.append(b); }
  if (buttons.length) d.append(row);
  if (!d.open) d.showModal();
}

// ---- Board ----
const squares = [], pieces = new Map(); // square -> element
const cards = [];
const board = $('board');
const place = (e, s) => { const [r, c] = E.toLocal(...E.rc(s), view); e.style.left = `${c / 0.14}%`; e.style.top = `${r / 0.14}%`; };
for (let s = 0; s < E.N * E.N; s++) {
  const [r, c] = E.rc(s);
  if (!E.onBoard(r, c)) continue;
  const q = el('div', `sq ${(r + c) % 2 ? 'd' : ''}`);
  q.dataset.s = s; q.setAttribute('role', 'gridcell'); q.tabIndex = -1;
  squares[s] = q; board.append(q);
}
squares[E.sq(12, 6)].tabIndex = 0;
for (let o = 0; o < 4; o++) {
  const w = el('div'), box = el('div');
  box.append(el('b'), el('span', 'pts'), el('span', 'clk'));
  w.append(box); cards.push(w); board.append(w);
}
const CORNERS = [['left', 'bottom'], ['left', 'top'], ['right', 'top'], ['right', 'bottom']];

function layout() {
  squares.forEach((q, s) => place(q, s));
  pieces.forEach((e, s) => place(e, s));
  cards.forEach((w, o) => {
    w.style.cssText = '';
    for (const side of CORNERS[(o - view + 4) % 4]) w.style[side] = 0;
  });
}

function drawPieces(g) {
  const same = (e, p) => e && p && e.dataset.p === p.t + p.o;
  // Slide the piece that moved, and the rook when castling.
  const slides = [];
  if (g.last) slides.push(g.last);
  for (const [s, e] of pieces) if (!same(e, g.board[s]) && e.dataset.p[0] === 'R' && s !== g.last?.[0]) {
    for (let t = 0; t < g.board.length; t++) if (same(e, g.board[t]) && !same(pieces.get(t), g.board[t]) && t !== g.last?.[1]) { slides.push([s, t]); break; }
  }
  for (const [from, to] of slides) {
    const e = pieces.get(from);
    if (!e || same(e, g.board[from]) || !g.board[to] || g.board[to].o !== +e.dataset.p[1]) continue;
    const hit = pieces.get(to);
    if (hit) { hit.classList.add('gone'); setTimeout(() => hit.remove(), 200); }
    pieces.delete(from); pieces.set(to, e); place(e, to);
    if (e.dataset.p !== g.board[to].t + g.board[to].o) { e.dataset.p = g.board[to].t + g.board[to].o; e.innerHTML = pieceSvg(g.board[to].t); }
  }
  for (const [s, e] of [...pieces]) if (!same(e, g.board[s])) { e.classList.add('gone'); setTimeout(() => e.remove(), 200); pieces.delete(s); }
  g.board.forEach((p, s) => {
    if (p && !pieces.has(s)) {
      const e = el('div'); e.dataset.p = p.t + p.o; e.innerHTML = pieceSvg(p.t);
      place(e, s); pieces.set(s, e); board.append(e);
    }
    if (p) pieces.get(s).className = `pc ${g.alive[p.o] ? 'c' + p.o : 'out'}`;
  });
}

const WHY = { checkmate: 'is checkmated', stalemate: 'is stalemated', resigned: 'resigned', 'out of time': 'ran out of time', left: 'was removed', 'king captured': 'lost their king' };
const nameOf = (o) => table.seats[o]?.name || E.NAMES[o];

function draw() {
  if (!table?.g) return;
  const g = table.g, fresh = shown !== g, step = fresh && shown && g.ply - shown.ply <= 1 && g.ply >= shown.ply;
  if (fresh) { sel = null; targets = []; }
  drawPieces(g);
  const checked = [0, 1, 2, 3].filter((o) => g.alive[o] && !g.over && E.inCheck(g, o)).map((o) => E.kingSquare(g, o));
  squares.forEach((q, s) => {
    const p = g.board[s];
    q.classList.toggle('last', !!g.last?.includes(s));
    q.classList.toggle('sel', sel === s);
    q.classList.toggle('to', targets.includes(s));
    q.classList.toggle('hit', targets.includes(s) && !!p);
    q.classList.toggle('chk', checked.includes(s));
    q.setAttribute('aria-label', `${E.squareName(s)}${p ? `, ${E.NAMES[p.o]} ${PIECE_NAMES[p.t]}` : ''}${targets.includes(s) ? ', can move here' : ''}`);
  });
  cards.forEach((w, o) => {
    w.className = `who c${o}${g.turn === o && !g.over ? ' on' : ''}${g.alive[o] ? '' : ' out'}`;
    w.querySelector('b').textContent = nameOf(o);
    w.querySelector('.pts').textContent = g.mode === 'ffa' ? g.score[o] : g.alive[o] ? '' : 'Out';
  });
  drawClocks();
  const mine = table.mine, turn = g.turn, alive = mine.filter((o) => g.alive[o]);
  $('status').textContent = g.over ? result(g)[0]
    : mine.includes(turn) ? `${mine.length > 1 ? nameOf(turn) + ', your' : 'Your'} move${checked.includes(E.kingSquare(g, turn)) ? ' (you are in check)' : ''}`
      : `${nameOf(turn)} is thinking…`;
  $('undo').hidden = table.kind !== 'local';
  $('undo').disabled = !table.canUndo;
  $('draw').hidden = $('resign').hidden = !!g.over || !alive.length;
  $('draw').textContent = table.drawAsked ? 'Agree to draw' : 'Draw';
  $('claim').hidden = !alive.some((o) => E.canClaim(g, o));
  $('taken').replaceChildren(...g.taken.flatMap((list, o) => {
    if (!list.length) return [];
    const d = el('div', `c${o}`);
    d.append(el('span', 'dot'), ...[...list].sort((a, b) => E.VALUE[b[0]] - E.VALUE[a[0]]).map((x) => { const m = el('span', `mini c${x[1]}`); m.innerHTML = pieceSvg(x[0]); return m; }));
    return d;
  }));
  if (fresh) {
    const list = [];
    let row = -1, col = 4;
    for (const { o, text } of g.log) {
      if (o <= col && !(col === 4 && row >= 0)) { while (row >= 0 && ++col < 4) list.push(el('li')); row++; list.push(el('li', '', `${row + 1}.`)); col = -1; }
      while (++col < o) list.push(el('li'));
      list.push(el('li', `c${o}`, text));
    }
    $('moves').replaceChildren(...list); $('moves').scrollTop = 1e6;
    if (step) announce(shown, g);
    const over = g.over && !shown?.over;
    shown = g;
    if (over) setTimeout(() => table?.g === g && finish(g), 700);
  }
}

function announce(was, g) {
  const types = g.events.map((e) => e.type), out = g.events.find((e) => e.type === 'out');
  if (types.includes('over')) playSound('win');
  else if (out) playSound('out');
  else if (types.includes('check')) playSound('check');
  else if (types.includes('capture')) playSound('capture');
  else if (g.ply > was.ply) playSound('move');
  if (out) toast(`${nameOf(out.of)} ${WHY[out.why] || 'is out'}`);
  if (g.ply > was.ply && g.score[was.turn] > was.score[was.turn]) {
    const f = el('div', 'fly', `+${g.score[was.turn] - was.score[was.turn]}`), [r, c] = E.toLocal(...E.rc(g.last[1]), view);
    f.style.left = `${(c + 0.5) / 0.14}%`; f.style.top = `${(r + 0.5) / 0.14}%`;
    board.append(f); setTimeout(() => f.remove(), 1000);
  }
}
function result(g) {
  const w = g.over.winners, names = w.map(nameOf);
  const title = !w.length ? 'Draw' : `${names.join(' and ')} ${w.length > 1 ? (g.mode === 'teams' ? 'win' : 'share the win') : 'wins'}!`;
  return [title, g.over.why[0].toUpperCase() + g.over.why.slice(1)];
}
function finish(g) {
  const [title, why] = result(g), list = el('div');
  for (const o of [0, 1, 2, 3].sort((a, b) => g.over.winners.includes(b) - g.over.winners.includes(a) || g.score[b] - g.score[a])) {
    const r = el('div', `rank c${o}`);
    r.append(el('span', 'dot'), el('b', '', nameOf(o)), el('span', '', g.mode === 'ffa' ? g.score[o] : g.over.winners.includes(o) ? 'Won' : g.alive[o] ? '' : 'Out'));
    list.append(r);
  }
  dialog(title, why, [['Look at board'], ['Play again', () => table?.act('again'), 'primary']], list);
}

function drawClocks() {
  if (!table?.g) return;
  cards.forEach((w, o) => {
    const ms = table.clock(o), c = w.querySelector('.clk');
    if (ms == null) { c.textContent = ''; return; }
    const s = Math.max(0, Math.ceil(ms / 1000));
    c.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    c.classList.toggle('low', s < 20 && table.g.turn === o && !table.g.over);
  });
  $('absent').hidden = !table.absent?.();
}
setInterval(() => { table?.tick?.(); drawClocks(); }, 250);

// ---- Choosing moves: tap, drag or keyboard ----
const canPlay = () => table?.g && !table.g.over && table.mine.includes(table.g.turn) && !table.busy;
function pick(s) {
  const p = table.g.board[s];
  if (canPlay() && p?.o === table.g.turn) { sel = s; targets = E.movesFrom(table.g, s); } else { sel = null; targets = []; }
  draw();
}
function tryMove(from, to) {
  if (!targets.includes(to)) return false;
  sel = null; targets = [];
  const g = table.g, t = table;
  if (E.promotes(g, from, to)) {
    const row = el('div', `promo c${g.turn}`);
    for (const x of 'QRBN') {
      const b = el('button'); b.innerHTML = pieceSvg(x); b.setAttribute('aria-label', PIECE_NAMES[x]);
      b.onclick = () => { $('dialog').close(); if (table === t && t.g === g) t.act('move', [from, to, x]); };
      row.append(b);
    }
    dialog('Promote to', '', [], row);
    draw();
  } else t.act('move', [from, to]);
  return true;
}
let drag = null;
const squareAt = (e) => {
  const b = board.getBoundingClientRect(), c = Math.floor((e.clientX - b.left) / b.width * 14), r = Math.floor((e.clientY - b.top) / b.height * 14);
  return E.onBoard(r, c) ? E.sq(...E.toBoard(r, c, view)) : -1;
};
board.onpointerdown = (e) => {
  if (!table?.g || e.button) return;
  const s = squareAt(e);
  if (s < 0 || (sel !== null && tryMove(sel, s))) return;
  const again = sel === s;
  pick(s);
  if (sel === null) return;
  drag = { s, again, moved: false, x: e.clientX, y: e.clientY, e: pieces.get(s) };
  board.setPointerCapture(e.pointerId);
};
board.onpointermove = (e) => {
  if (!drag || sel !== drag.s) return;
  if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 8) return;
  drag.moved = true;
  const b = board.getBoundingClientRect();
  drag.e.classList.add('drag');
  drag.e.style.left = `${(e.clientX - b.left) / b.width * 100 - 3.57}%`; drag.e.style.top = `${(e.clientY - b.top) / b.height * 100 - 3.57}%`;
};
board.onpointerup = board.onpointercancel = (e) => {
  if (!drag) return;
  const d = drag; drag = null;
  d.e.classList.remove('drag');
  if (d.moved) { if (e.type === 'pointercancel' || sel !== d.s || !tryMove(d.s, squareAt(e))) place(d.e, d.s); }
  else if (d.again) { sel = null; targets = []; draw(); }
};
board.onkeydown = (e) => {
  const s = Number(e.target.dataset?.s), d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
  if (Number.isNaN(s)) return;
  if (d) {
    const [r, c] = E.toLocal(...E.rc(s), view);
    if (E.onBoard(r + d[0], c + d[1])) {
      const n = squares[E.sq(...E.toBoard(r + d[0], c + d[1], view))];
      e.target.tabIndex = -1; n.tabIndex = 0; n.focus();
    }
  } else if (e.key === 'Enter' || e.key === ' ') { if (sel === null || !tryMove(sel, s)) pick(s); } else if (e.key === 'Escape') { sel = null; targets = []; draw(); } else return;
  e.preventDefault();
};

function open(t, bottom) {
  table = t; shown = null; sel = null; targets = []; view = bottom;
  pieces.forEach((e) => e.remove()); pieces.clear();
  show('game'); layout(); draw();
}

// ---- Local games: people sharing this device, and bots ----
function localTable(s) { // s: { mode, clock, seats, g, past, left }
  const limit = CLOCKS[s.clock];
  let last = Date.now(), run = 0;
  const t = {
    kind: 'local', g: s.g, seats: s.seats, mine: s.seats.flatMap((x, o) => (x.bot ? [] : [o])),
    get canUndo() { return s.past.length > 0; },
    clock: (o) => (limit ? s.left[o] : null),
    tick() {
      const now = Date.now(), used = Math.min(1000, now - last); last = now;
      if (!limit || t.g.over || $('dialog').open) return;
      s.left[t.g.turn] -= used;
      if (s.left[t.g.turn] <= 0) set(E.leave(t.g, t.g.turn, 'out of time'));
    },
    act(name, data) {
      const g = t.g, me = t.mine.includes(g.turn) ? g.turn : t.mine.find((o) => g.alive[o]);
      if (name === 'move') {
        const next = E.play(g, ...data);
        if (!next) return;
        s.past.push(g); if (s.past.length > 200) s.past.shift();
        if (limit) s.left[g.turn] += limit[1] * 1000;
        set(next);
      } else if (name === 'undo') {
        let back; do back = s.past.pop(); while (s.past.length && !t.mine.includes(back.turn));
        if (back) { shown = null; set(back); }
      } else if (name === 'resign') set(E.leave(g, me, 'resigned'));
      else if (name === 'draw') set(E.agreeDraw(g));
      else if (name === 'claim') set(E.claim(g, me));
      else if (name === 'again') startLocal(s);
    },
  };
  async function set(g) {
    if (!g) return;
    t.g = s.g = g;
    saved.set('local', g.over ? null : { ...s, past: s.past.slice(-12) });
    if (table === t) draw();
    const mine = ++run;
    if (g.over || t.mine.includes(g.turn)) return;
    const [move] = await Promise.all([choose(g, s.seats[g.turn].bot), new Promise((ok) => setTimeout(ok, 450))]);
    if (table === t && run === mine && t.g === g) t.act('move', move);
  }
  t.start = () => set(s.g);
  return t;
}
function startLocal({ mode, clock, seats }) {
  resumeLocal({ mode, clock, seats, g: E.newGame(mode), past: [], left: [0, 1, 2, 3].map(() => (CLOCKS[clock]?.[0] || 0) * 1000) });
}
function resumeLocal(s) {
  const t = localTable(s), first = t.mine.includes(s.g.turn) ? s.g.turn : t.mine[0] ?? 0;
  open(t, first); t.start();
}

// ---- Online rooms ----
let link = null;
const name = () => $('name').value.trim() || 'Guest';
function leaveRoom() { link?.close(); link = null; clearTimeout(timer); history.replaceState(null, '', location.pathname); }

async function enter(code, creating) {
  leaveRoom();
  if (!crypto.subtle) { toast('Online play needs a secure (https) page'); return; }
  const me = await identity(localStorage);
  const cacheKey = `bots-${code}`, room = new Room(choose, saved.get(cacheKey, {}));
  let chain = Promise.resolve(), waiting = 0, offset = -Infinity, asked = 0, live = false;
  history.replaceState(null, '', `#${code}`);
  show('lobby'); $('roomCode').textContent = code; $('roomInfo').textContent = 'Connecting…';
  $('hostSetup').hidden = $('startRoom').hidden = true; $('roomSeats').replaceChildren();
  const send = async (m) => mine.send(await seal(me, code, m));
  const now = () => Date.now() + (offset === -Infinity ? 0 : offset);

  const t = {
    kind: 'online', mine: [], seats: [],
    get g() { return room.state.g; },
    get busy() { return waiting > 0; },
    get drawAsked() { const r = room.state; return Object.entries(r.votes).some(([p, ply]) => p !== me.id && r.g.ply - ply <= 4); },
    clock(o) {
      const r = room.state;
      if (!r.left) return null;
      return o === r.g.turn && !r.g.over ? Math.min(r.left[o], timeLeft(r, now())) : r.left[o];
    },
    absent: () => { const r = room.state; return !r.left && !botTurn(r) && t.mine.length && timeLeft(r, now()) < -1500; },
    tick() { // any seated player reports a clock that has run out
      const r = room.state;
      if (r.left && !botTurn(r) && t.mine.length && timeLeft(r, now()) < -1500 - 1000 * t.mine[0] && Date.now() - asked > 5000) t.act('flag');
    },
    act(kind, data) {
      const r = room.state, base = { g: r.game };
      if (kind === 'move') {
        waiting++; draw();
        send({ k: 'mv', ...base, i: r.g.ply, m: data }).finally(() => setTimeout(() => { waiting--; draw(); }, 600));
      } else if (kind === 'flag') { asked = Date.now(); send({ k: 'flag', ...base, i: r.g.ply }); }
      else { send({ k: kind, ...base }); if (kind === 'draw') toast('Draw offered to everyone still playing'); }
    },
  };
  const refresh = () => {
    const r = room.state;
    t.mine = mySeats(r, me.id);
    t.seats = r.seats.map((s, o) => ({ name: s?.name || `${E.NAMES[o]} bot` }));
    if (!r.g) { if (table === t || $('lobby').hidden) { $('dialog').close(); show('lobby'); } drawLobby(r); }
    else if (table !== t) open(t, t.mine[0] ?? 0);
    else draw();
    clearTimeout(timer);
    if (botTurn(r)) timer = setTimeout(() => work(() => room.bot()), 650);
  };
  let queued = 0;
  // One thing at a time, in order; draw once the backlog is done.
  const work = (job) => {
    queued++;
    chain = chain.then(job).catch(console.error).then(() => { if (--queued === 0 && link === mine) { saved.set(cacheKey, room.cache); refresh(); } });
  };
  function drawLobby(r) {
    const host = r.host === me.id;
    $('roomSeats').replaceChildren(...r.seats.map((s, o) => {
      const d = el('div', `seat c${o}`), b = el('b', '', s?.name || (s?.bot ? `${LEVELS[s.bot].name} bot` : 'Empty'));
      if (s?.p === me.id) b.append(' ', el('small', '', '(you)'));
      d.append(b);
      const button = (text, m) => { const x = el('button', '', text); x.onclick = () => send(m); d.append(x); };
      if (!s?.p) {
        if (r.host) button('Sit', { k: 'sit', s: o, name: name() });
        if (host) button(!s ? 'Add bot' : s.bot === 'easy' ? 'Medium' : 'Easy', { k: 'bot', s: o, level: s?.bot === 'medium' ? 'easy' : 'medium' });
      }
      if (s && (host || s.p === me.id) && !(host && s.p === me.id)) button(s.p === me.id ? 'Stand' : 'Clear', { k: 'free', s: o });
      return d;
    }));
    $('hostSetup').hidden = $('startRoom').hidden = !host;
    pills($('roomModes'), r.mode, (mode) => send({ k: 'setup', mode, clock: r.clock }));
    $('roomClock').value = r.clock; $('roomClock').onchange = (e) => send({ k: 'setup', mode: r.mode, clock: e.target.value });
    $('startRoom').disabled = !r.seats.some((s) => s?.p);
    $('roomInfo').textContent = !r.host ? 'No game found here yet. Check the code with your host.'
      : host ? 'Empty seats become medium bots.' : `${E.MODES[r.mode].name}, ${CLOCK_NAMES[r.clock].toLowerCase()}. Waiting for the host to start.`;
  }
  const mine = connect(code, {
    onStatus(s) {
      if (link !== mine) return;
      if (s === 'open' && !live) { live = true; setTimeout(() => work(() => {}), 1200); }
      if (s === 'lost') {
        toast('Connection lost. Reconnecting…');
        if (!live) $('roomInfo').textContent = 'Cannot reach the game server. Still trying. You can play here offline meanwhile.';
      }
    },
    onEvent(e) {
      offset = Math.max(offset, e.time - Date.now());
      work(async () => { const x = await unseal(code, e.text); if (x) { await room.add({ ...x, time: e.time }); } });
    },
  });
  link = mine;
  if (creating) send({ k: 'open', v: 1, mode: saved.get('mode', 'ffa'), clock: '10', name: name() });
  $('startRoom').onclick = () => send({ k: 'start' });
  $('share').onclick = async () => {
    const url = `${location.origin}${location.pathname}#${code}`;
    try { if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: 'Fourchess', url }); else { await navigator.clipboard.writeText(url); toast('Link copied'); } } catch { /* cancelled */ }
  };
}

// ---- Home screen ----
function pills(box, value, onPick) {
  box.replaceChildren(...Object.entries(E.MODES).map(([k, m]) => {
    const b = el('button', '', m.name);
    b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', k === value); b.onclick = () => onPick(k);
    return b;
  }));
}
function setMode(mode) { saved.set('mode', mode); pills($('modes'), mode, setMode); $('modeHint').textContent = E.MODES[mode].hint; }
for (const id of ['localClock', 'roomClock']) $(id).append(...['none', '5', '10', '20'].map((k) => new Option(CLOCK_NAMES[k], k)));
const chosen = saved.get('seats', ['you', 'medium', 'medium', 'medium']);
$('localSeats').append(...E.NAMES.map((n, o) => {
  const d = el('label', `seat c${o}`), s = el('select');
  s.append(new Option('Person', 'you'), ...Object.entries(LEVELS).map(([k, l]) => new Option(`${l.name} bot`, k)));
  s.value = chosen[o]; s.onchange = () => { chosen[o] = s.value; saved.set('seats', chosen); };
  d.append(el('b', '', n), s);
  return d;
}));
setMode(saved.get('mode', 'ffa'));
$('name').value = saved.get('name', ''); $('name').onchange = () => saved.set('name', $('name').value.trim());
$('playLocal').onclick = () => startLocal({
  mode: saved.get('mode', 'ffa'), clock: $('localClock').value,
  seats: chosen.map((x, o) => ({ name: E.NAMES[o], bot: x === 'you' ? null : x })),
});
$('resume').onclick = () => { const s = saved.get('local'); if (s) resumeLocal(s); };
$('create').onclick = () => enter([...crypto.getRandomValues(new Uint8Array(10))].map((n) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[n % 32]).join(''), true);
$('joinForm').onsubmit = (e) => {
  e.preventDefault();
  const c = $('code').value.trim().toUpperCase();
  if (/^[A-Z0-9]{10}$/.test(c)) enter(c); else toast('Room codes have 10 letters or numbers');
};
const goHome = () => { leaveRoom(); show('home'); };
document.querySelectorAll('[data-home]').forEach((b) => { b.onclick = goHome; });
$('undo').onclick = () => table.act('undo');
$('rotate').onclick = () => { view = (view + 1) % 4; layout(); };
$('draw').onclick = () => dialog('End as a draw?', table.kind === 'online' ? 'Everyone still playing has to agree.' : 'The game ends now. In free for all, points decide.', [['Cancel'], ['Draw', () => table.act('draw'), 'primary']]);
$('resign').onclick = () => dialog('Resign?', 'Your pieces stay on the board as obstacles.', [['Keep playing'], ['Resign', () => table.act('resign'), 'primary']]);
$('claim').onclick = () => table.act('claim');
$('absent').onclick = () => table.act('flag');
const setSound = (on) => { sound.on = on; saved.set('sound', on); $('mute').textContent = on ? 'Sound on' : 'Sound off'; $('mute').setAttribute('aria-pressed', !on); };
$('mute').onclick = () => setSound(!sound.on);
setSound(saved.get('sound', true));
const fromHash = () => { const c = location.hash.slice(1).toUpperCase(); if (/^[A-Z0-9]{10}$/.test(c)) enter(c); else show('home'); };
addEventListener('hashchange', fromHash);
fromHash();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
