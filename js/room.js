// An online room is an ordered log of signed messages. Every device folds the
// same log with the same rules, so all of them reach the same game.
// Message times come from the server, which makes clocks fair and cheat-proof.
import * as E from './engine.js';

export const VERSION = 1; // raise when rules or bots change: old and new pages must not share a room
export const CLOCKS = { none: null, '5': [300, 5], '10': [600, 10], '20': [1200, 15] };
const ABSENT = 180e3;  // without a clock, a player silent this long can be removed
const GRACE = 2e3;     // network delay allowance per move
const BOT_TIME = 1500; // bots' animated moves do not eat into the next player's clock
const LEVELS = ['easy', 'medium'];

export function newRoom() {
  return { host: null, version: null, mode: 'ffa', clock: '10', seats: [null, null, null, null], game: 0, g: null, left: null, since: 0, votes: {} };
}
const seatOf = (room, p) => room.seats.flatMap((s, i) => (s && s.p === p ? [i] : []));
export const mySeats = seatOf;
const isSeat = (s) => Number.isInteger(s) && s >= 0 && s < 4;
const validSetup = (m) => Object.hasOwn(E.MODES, m.mode) && Object.hasOwn(CLOCKS, m.clock);
const cleanName = (n) => String(n ?? '').replace(/\s+/g, ' ').trim().slice(0, 16) || 'Guest';

// Milliseconds the player to move still has.
export function timeLeft(room, now) {
  if (!room.g || room.g.over) return Infinity;
  const limit = room.left ? room.left[room.g.turn] : ABSENT;
  return limit + GRACE - (now - room.since);
}
export const botTurn = (room) => !!room.g && !room.g.over && !!room.seats[room.g.turn]?.bot;

function advance(room, g, time) {
  const o = room.g.turn;
  if (room.left) {
    const used = Math.max(0, time - room.since - GRACE);
    room.left = room.left.map((ms, i) => (i === o ? ms - used + CLOCKS[room.clock][1] * 1000 : ms));
  }
  room.g = g; room.since = time;
}

// Play one bot move, chosen by the caller with the level given by botLevel().
export function botMove(room0, move) {
  const g = move && E.play(room0.g, ...move);
  return g ? { ...room0, g, since: room0.since + BOT_TIME } : { ...room0, g: E.leave(room0.g, room0.g.turn, 'left') };
}
export const botLevel = (room) => room.seats[room.g.turn].bot;

// m: message, p: verified sender, time: server time in ms. Returns the new room, or the same one if refused.
// Callers must have played all pending bot moves first.
export function step(room0, m, p, time) {
  const room = { ...room0, seats: room0.seats.slice(), votes: { ...room0.votes } };
  const lobby = !room.g, host = p === room.host, mine = seatOf(room, p);
  if (!room.host) {
    if (m.k !== 'open' || !validSetup(m)) return room0;
    return { ...room, host: p, version: m.v, mode: m.mode, clock: m.clock, seats: [{ p, name: cleanName(m.name) }, null, null, null] };
  }
  switch (m.k) {
    case 'setup':
      if (!host || !lobby || !validSetup(m)) return room0;
      return { ...room, mode: m.mode, clock: m.clock };
    case 'sit':
      if (!lobby || !isSeat(m.s) || room.seats[m.s]?.p) return room0;
      for (const s of mine) room.seats[s] = null;
      room.seats[m.s] = { p, name: cleanName(m.name) };
      return room;
    case 'free': // leave your seat, or as host clear anyone's
      if (!lobby || !isSeat(m.s) || !(host || mine.includes(m.s))) return room0;
      room.seats[m.s] = null;
      return room;
    case 'bot':
      if (!host || !lobby || !isSeat(m.s) || room.seats[m.s]?.p || !LEVELS.includes(m.level)) return room0;
      room.seats[m.s] = { bot: m.level };
      return room;
    case 'start': {
      if (!host || !lobby || !room.seats.some((s) => s?.p)) return room0;
      const clock = CLOCKS[room.clock];
      return {
        ...room, seats: room.seats.map((s) => s || { bot: 'medium' }), g: E.newGame(room.mode), game: room.game + 1,
        left: clock && [0, 1, 2, 3].map(() => clock[0] * 1000), since: time, votes: {},
      };
    }
  }
  // Everything below belongs to one particular game.
  if (lobby || m.g !== room.game) return room0;
  if (m.k === 'again') return room.g.over && (host || mine.length) ? { ...room, g: null, left: null, votes: {} } : room0;
  if (room.g.over) return room0;
  const alive = mine.filter((s) => room.g.alive[s]);
  switch (m.k) {
    case 'mv': {
      if (m.i !== room.g.ply || !mine.includes(room.g.turn) || !Array.isArray(m.m)) return room0;
      if (timeLeft(room, time) < 0) { advanceOut(room, time); return room; }
      const g = E.play(room.g, ...m.m);
      if (!g) return room0;
      advance(room, g, time);
      return room;
    }
    case 'flag': // anyone seated may point out that time is up
      if (!mine.length || m.i !== room.g.ply || timeLeft(room, time) >= 0) return room0;
      advanceOut(room, time);
      return room;
    case 'resign': {
      if (!alive.length) return room0;
      const o = alive[0], turn = room.g.turn;
      room.g = E.leave(room.g, o, 'resigned');
      if (room.g.turn !== turn) room.since = time;
      return room;
    }
    case 'draw': { // agreed once every living human has asked within the last round
      if (!alive.length) return room0;
      room.votes[p] = room.g.ply;
      const humans = new Set(room.seats.filter((s, i) => s.p && room.g.alive[i]).map((s) => s.p));
      if ([...humans].every((h) => room.g.ply - room.votes[h] <= 4)) room.g = E.agreeDraw(room.g);
      return room;
    }
    case 'claim': {
      const g = alive.length && E.claim(room.g, alive[0]);
      return g ? { ...room, g } : room0;
    }
  }
  return room0;
}
function advanceOut(room, time) {
  room.g = E.leave(room.g, room.g.turn, room.left ? 'out of time' : 'left');
  room.since = time;
}

// Fold a sorted log. choose(g, level) picks bot moves; cache remembers them by game and ply.
export class Room {
  constructor(choose, cache = {}) { this.choose = choose; this.cache = cache; this.reset(); }
  reset() { this.state = newRoom(); this.used = new Set(); }
  async bot() {
    const r = this.state;
    if (!botTurn(r)) return false;
    const key = `${r.game}.${r.g.ply}`;
    const move = (this.cache[key] ??= await this.choose(r.g, botLevel(r)));
    if (this.state !== r) return false;
    this.state = botMove(r, move);
    return true;
  }
  async add({ m, p, sig, time }) {
    if (this.used.has(sig)) return; // a replayed or re-sent message counts once
    this.used.add(sig);
    if (m.k !== 'open') while (await this.bot());
    this.state = step(this.state, m, p, time);
  }
}
