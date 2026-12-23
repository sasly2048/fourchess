// Computer opponents. Deterministic: no clock and no Math.random, so every
// device in an online room works out the same bot move for itself.
import { N, friends, reach, play, allMoves, promotionRank, promotes, rc, toLocal, rank } from './engine.js';

const WORTH = { P: 100, N: 300, B: 450, R: 500, Q: 950, K: 2000 };
export const LEVELS = {
  easy: { name: 'Easy', depth: 1, nodes: 2000, noise: 160 },
  medium: { name: 'Medium', depth: 2, nodes: 6000, noise: 12 },
  hard: { name: 'Hard', depth: 5, nodes: 120000, noise: 0 },
};

// Small nudges: develop pieces, hold the middle, push pawns, keep the king home.
const PLACE = {};
for (const t of 'PNBRQK') PLACE[t] = [0, 1, 2, 3].map((o) => Array.from({ length: N * N }, (_, s) => {
  const [r, c] = rc(s), centre = 13 - Math.abs(r - 6.5) - Math.abs(c - 6.5), up = rank(s, o);
  if (t === 'P') return up * 4 + (Math.abs(toLocal(r, c, o)[1] - 6.5) < 2 ? up * 2 : 0);
  if (t === 'K') return up === 1 ? 30 : -up * 12;
  if (t === 'Q') return centre;
  return centre * 4 + (up === 1 ? -20 : 0);
}));

let nodes, limit, G, me, val;
const STOP = Symbol('out of nodes');
const worth = (p, s) => (p.promoted && G.mode === 'ffa' ? WORTH.Q : WORTH[p.t]) + PLACE[p.t][p.o][s];

// How good things look for the bot: its own side against the average rival.
function evaluate() {
  let mine = 0, theirs = 0, rivals = 0;
  for (let o = 0; o < 4; o++) {
    if (friends(G, o, me)) mine += val[o];
    else if (G.alive[o]) { theirs += val[o]; rivals++; }
  }
  return mine - (rivals ? theirs / rivals : 0);
}

function captures(o, onlyCaptures) {
  const out = [], b = G.board;
  for (let s = 0; s < b.length; s++) {
    if (!b[s] || b[s].o !== o) continue;
    for (const t of reach(G, s)) {
      const hit = b[t];
      const gain = hit && G.alive[hit.o] ? WORTH[hit.t] * 16 - WORTH[b[s].t] : -Infinity;
      if (!onlyCaptures || gain > -Infinity) out.push([s, t, gain]);
    }
  }
  return out.sort((a, z) => z[2] - a[2] || a[0] - z[0] || a[1] - z[1]);
}

// Paranoid alpha-beta: the bot maximises, every rival is assumed to be against it.
function search(depth, turn, alpha, beta) {
  if (++nodes > limit) throw STOP;
  while (!G.alive[turn]) turn = (turn + 1) % 4;
  const max = friends(G, turn, me), quiet = depth <= 0;
  let best = max ? -Infinity : Infinity;
  if (quiet) {
    best = evaluate();
    if (depth <= -3) return best;
    if (max) { if (best >= beta) return best; alpha = Math.max(alpha, best); }
    else { if (best <= alpha) return best; beta = Math.min(beta, best); }
  }
  const b = G.board;
  for (const [s, t] of captures(turn, quiet)) {
    const p = b[s], hit = b[t], live = hit && G.alive[hit.o];
    const queen = p.t === 'P' && rank(t, p.o) === promotionRank(G);
    const before = val.slice();
    val[turn] -= worth(p, s);
    b[s] = null;
    b[t] = queen ? { t: 'Q', o: p.o, promoted: true } : p;
    val[turn] += worth(b[t], t);
    if (live) {
      val[hit.o] -= worth(hit, t);
      if (G.mode === 'ffa') val[turn] += WORTH[hit.promoted ? 'P' : hit.t] * 0.6;
      if (hit.t === 'K') { G.alive[hit.o] = false; val[hit.o] = friends(G, hit.o, me) ? -20000 : 0; }
    }
    let v;
    try {
      v = live && hit.t === 'K' && (friends(G, hit.o, me) || G.mode === 'teams')
        ? evaluate() + (friends(G, hit.o, me) ? -20000 : 20000) + (max ? depth : -depth)
        : search(depth - 1, (turn + 1) % 4, alpha, beta);
    } finally {
      b[s] = p; b[t] = hit; val = before;
      if (live && hit.t === 'K') G.alive[hit.o] = true;
    }
    if (max) { if (v > best) best = v; if (best > alpha) alpha = best; }
    else { if (v < best) best = v; if (best < beta) beta = best; }
    if (alpha >= beta) break;
  }
  return best === Infinity || best === -Infinity ? evaluate() : best;
}

// Returns [from, to, promotion] for the player to move, or null.
export function chooseMove(g, level = 'medium') {
  const { depth, nodes: budget, noise } = LEVELS[level];
  me = g.turn; nodes = 0; limit = budget;
  let seed = g.ply * 7919 + me * 104729 + 1;
  for (let s = 0; s < g.board.length; s++) if (g.board[s]) seed = (seed * 31 + s * (g.board[s].o + 1)) % 2147483647;
  const jitter = () => ((seed = (seed * 48271) % 2147483647) / 2147483647 - 0.5) * 2 * noise;

  const roots = allMoves(g).map(([from, to]) => {
    const next = play(g, from, to, 'Q');
    // Real results the search cannot see: points for mates and double checks, and the end of the game.
    const points = g.mode === 'ffa' ? (next.score[me] - g.score[me]) * 60 : 0;
    const out = next.alive.reduce((n, a, o) => n + (g.alive[o] && !a && !friends(g, o, me) ? 1500 : 0), 0);
    let bonus = points + out + jitter();
    if (next.over) {
      const w = next.over.winners;
      bonus += w.includes(me) ? 50000 : w.length ? -50000 : -200;
    } else if (next.seen && g.log.length && next.quiet > 8) bonus -= 15; // avoid shuffling
    if (/^O-O/.test(next.log[next.log.length - 1].text)) bonus += 60;
    return { move: [from, to, promotes(g, from, to) ? 'Q' : undefined], next, bonus, score: 0 };
  });
  if (!roots.length) return null;

  const look = (r, d, alpha) => {
    G = { board: r.next.board.slice(), alive: r.next.alive.slice(), mode: g.mode, ep: [], moved: {}, noCastling: true };
    val = [0, 0, 0, 0];
    G.board.forEach((p, s) => { if (p && G.alive[p.o]) val[p.o] += worth(p, s); });
    return r.bonus + (r.next.over ? 0 : search(d - 1, r.next.turn, alpha - r.bonus, Infinity));
  };
  let best = roots[0];
  for (let d = 1; d <= depth; d++) {
    try {
      let top = -Infinity, pick = null;
      for (const r of roots) {
        r.score = look(r, d, top);
        if (r.score > top) { top = r.score; pick = r; }
      }
      best = pick;
      roots.sort((a, z) => z.score - a.score || a.move[0] - z.move[0] || a.move[1] - z.move[1]);
    } catch (e) {
      if (e !== STOP) throw e;
      break; // keep the answer from the last finished depth
    }
  }
  return best.move;
}
