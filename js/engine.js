// Rules of four-player chess. Pure and deterministic: the same moves always give
// the same state, which is what keeps online players and bots in agreement.

export const N = 14;
export const NAMES = ['Red', 'Blue', 'Yellow', 'Green'];
export const VALUE = { P: 1, N: 3, B: 5, R: 5, Q: 9, K: 20 };
export const MODES = {
  ffa: { name: 'Free for all', hint: 'Score points for captures and checkmates. Most points wins.' },
  teams: { name: 'Teams', hint: 'Red and Yellow against Blue and Green. Mate either opponent to win.' },
  last: { name: 'Last king', hint: 'No points. The last king standing wins.' },
};

export const onBoard = (r, c) =>
  r >= 0 && c >= 0 && r < N && c < N && !((r < 3 || r > 10) && (c < 3 || c > 10));
export const sq = (r, c) => r * N + c;
export const rc = (s) => [Math.floor(s / N), s % N];

// Turn a square from Red's point of view (moving up the board) to player k's, and back.
export function toBoard(r, c, k) { for (; k > 0; k--) [r, c] = [c, 13 - r]; return [r, c]; }
export function toLocal(r, c, k) { for (; k > 0; k--) [r, c] = [13 - c, r]; return [r, c]; }

// Precomputed geometry.
const DIRS = [[-1, 0], [0, 1], [1, 0], [0, -1], [-1, 1], [1, 1], [1, -1], [-1, -1]]; // 0-3 straight, 4-7 diagonal
const RAYS = [], JUMPS = [], PUSH = [[], [], [], []], TAKES = [[], [], [], []], RANK = [[], [], [], []];
for (let s = 0; s < N * N; s++) {
  const [r, c] = rc(s);
  RAYS[s] = DIRS.map(([a, b]) => {
    const ray = [];
    for (let y = r + a, x = c + b; onBoard(r, c) && onBoard(y, x); y += a, x += b) ray.push(sq(y, x));
    return ray;
  });
  JUMPS[s] = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]]
    .filter(([a, b]) => onBoard(r, c) && onBoard(r + a, c + b)).map(([a, b]) => sq(r + a, c + b));
  for (let k = 0; k < 4; k++) {
    const [f, g] = DIRS[k];
    const at = (y, x) => (onBoard(r, c) && onBoard(y, x) ? sq(y, x) : -1);
    PUSH[k][s] = at(r + f, c + g);
    TAKES[k][s] = [at(r + f - g, c + g + f), at(r + f + g, c + g - f)].filter((t) => t >= 0);
    RANK[k][s] = N - toLocal(r, c, k)[0]; // 1 = own back rank
  }
}
export const rank = (s, k) => RANK[k][s];
const HOMES = new Set([0, 1, 2, 3].flatMap((k) => [3, 7, 10].map((c) => sq(...toBoard(13, c, k)))));
const SLIDES = { R: [0, 1, 2, 3], B: [4, 5, 6, 7], Q: [0, 1, 2, 3, 4, 5, 6, 7], K: [0, 1, 2, 3, 4, 5, 6, 7] };

export function newGame(mode = 'ffa') {
  const board = Array(N * N).fill(null);
  for (let o = 0; o < 4; o++) for (let i = 0; i < 8; i++) {
    board[sq(...toBoard(13, 3 + i, o))] = { t: 'RNBQKBNR'[i], o };
    board[sq(...toBoard(12, 3 + i, o))] = { t: 'P', o };
  }
  const g = {
    mode, board, turn: 0, alive: [true, true, true, true], score: [0, 0, 0, 0],
    moved: {},                      // king/rook home squares that have changed
    ep: [null, null, null, null],   // per player: { at: passed square, pawn: pawn square }
    quiet: 0, seen: {}, ply: 0, last: null, over: null, log: [], events: [],
    taken: [[], [], [], []],        // what each player has captured
  };
  g.seen[positionKey(g)] = 1;
  return g;
}

export const copy = (g) => ({
  ...g, board: g.board.slice(), alive: g.alive.slice(), score: g.score.slice(), moved: { ...g.moved },
  ep: g.ep.slice(), seen: { ...g.seen }, log: g.log.slice(), events: [], taken: g.taken.slice(),
});

export const friends = (g, a, b) => a === b || (g.mode === 'teams' && (a + b) % 2 === 0);
export const promotionRank = (g) => (g.mode === 'ffa' ? 8 : 11);
export const kingSquare = (g, o) => g.board.findIndex((p) => p && p.t === 'K' && p.o === o);

// Living enemies of player o that attack square s.
export function attackers(g, s, o) {
  const hits = new Set(), b = g.board;
  const enemy = (p) => p && g.alive[p.o] && !friends(g, p.o, o);
  for (const j of JUMPS[s]) if (enemy(b[j]) && b[j].t === 'N') hits.add(j);
  for (let d = 0; d < 8; d++) {
    const ray = RAYS[s][d];
    for (let i = 0; i < ray.length; i++) {
      const p = b[ray[i]];
      if (!p) continue;
      if (enemy(p) && (p.t === 'Q' || p.t === (d < 4 ? 'R' : 'B') || (p.t === 'K' && i === 0) ||
        (p.t === 'P' && i === 0 && TAKES[p.o][ray[i]].includes(s)))) hits.add(ray[i]);
      break;
    }
  }
  return [...hits];
}
export const inCheck = (g, o) => { const k = kingSquare(g, o); return k >= 0 && attackers(g, k, o).length > 0; };

// Squares a piece can reach, before asking whether its own king is left in check.
export function reach(g, from) {
  const b = g.board, p = b[from], out = [];
  const free = (t) => !b[t] || !friends(g, b[t].o, p.o);
  if (p.t === 'P') {
    const one = PUSH[p.o][from];
    if (one >= 0 && !b[one]) {
      out.push(one);
      const two = PUSH[p.o][one];
      if (RANK[p.o][from] === 2 && two >= 0 && !b[two]) out.push(two);
    }
    for (const t of TAKES[p.o][from]) {
      if (b[t] ? free(t) : g.ep.some((e, k) => e && e.at === t && !friends(g, k, p.o))) out.push(t);
    }
    return out;
  }
  if (p.t === 'N') return JUMPS[from].filter(free);
  for (const d of SLIDES[p.t]) for (const t of RAYS[from][d]) {
    if (free(t)) out.push(t);
    if (b[t] || p.t === 'K') break;
  }
  if (p.t === 'K') out.push(...castles(g, from, p.o));
  return out;
}

function castles(g, from, o) {
  if (g.noCastling) return []; // set by the bots' search
  const at = (c) => sq(...toBoard(13, c, o));
  if (from !== at(7) || g.moved[from] || attackers(g, from, o).length) return [];
  const out = [];
  for (const [rook, between, path] of [[10, [8, 9], [8, 9]], [3, [4, 5, 6], [6, 5]]]) {
    const p = g.board[at(rook)];
    if (p && p.t === 'R' && p.o === o && !g.moved[at(rook)] && between.every((c) => !g.board[at(c)]) &&
      path.every((c) => !attackers(g, at(c), o).length)) out.push(at(path[1]));
  }
  return out;
}

// Change the board only. Returns what was captured: [{ piece, at }].
function place(g, from, to, promo) {
  const b = g.board, p = b[from], taken = [];
  if (b[to]) taken.push(b[to]);
  if (p.t === 'P' && to !== PUSH[p.o][from] && TAKES[p.o][from].includes(to)) {
    g.ep.forEach((e, k) => {
      if (e && e.at === to && !friends(g, k, p.o) && b[e.pawn]) { taken.push(b[e.pawn]); b[e.pawn] = null; }
    });
  }
  b[from] = null;
  b[to] = promo ? { t: promo, o: p.o, promoted: true } : p;
  if (p.t === 'K' && !g.moved[from]) {
    const col = toLocal(...rc(to), p.o)[1], home = toLocal(...rc(from), p.o);
    if (home[0] === 13 && home[1] === 7 && Math.abs(col - 7) === 2) {
      const [a, z] = (col === 9 ? [10, 8] : [3, 6]).map((c) => sq(...toBoard(13, c, p.o)));
      b[z] = b[a]; b[a] = null; g.moved[a] = true;
    }
  }
  return taken;
}

const safe = (g, from, to) => {
  const o = g.board[from].o, t = { ...g, board: g.board.slice(), moved: { ...g.moved } };
  place(t, from, to);
  return !inCheck(t, o);
};
export function movesFrom(g, from) {
  const p = g.board[from];
  if (g.over || !p || p.o !== g.turn) return [];
  return reach(g, from).filter((to) => safe(g, from, to));
}
export const canMove = (g, o) => g.board.some((p, s) => p && p.o === o && reach(g, s).some((to) => safe(g, s, to)));
export const promotes = (g, from, to) => g.board[from]?.t === 'P' && RANK[g.board[from].o][to] === promotionRank(g);
export function allMoves(g) {
  const out = [];
  g.board.forEach((p, s) => { if (p && p.o === g.turn) for (const to of movesFrom(g, s)) out.push([s, to]); });
  return out;
}

function positionKey(g) {
  let k = g.turn + g.alive.map(Number).join('') + '|';
  for (const p of g.board) k += p ? p.t + p.o : '.';
  return k + g.ep.map((e) => (e ? e.at : '')).join(',') + Object.keys(g.moved).sort().join(',');
}

const COLS = 'abcdefghijklmn';
export const squareName = (s) => { const [r, c] = rc(s); return COLS[c] + (N - r); };

const gain = (g, o, n) => { if (g.mode === 'ffa') g.score[o] += n; };

// Play a move, returning the new state, or null when it is not legal.
export function play(g0, from, to, promo = 'Q') {
  if (g0.over || !movesFrom(g0, from).includes(to)) return null;
  const promoting = promotes(g0, from, to);
  if (promoting && !['Q', 'R', 'B', 'N'].includes(promo)) return null;
  const g = copy(g0), me = g.turn, piece = g.board[from];
  g.ep[me] = null;
  const taken = place(g, from, to, promoting ? promo : null);
  // A double step leaves a square behind that pawns may capture on, until this player's next turn.
  if (piece.t === 'P' && PUSH[me][PUSH[me][from]] === to) g.ep[me] = { at: PUSH[me][from], pawn: to };
  g.ep = g.ep.map((e, k) => (e && !g.board[e.at] && g.board[e.pawn]?.t === 'P' && g.board[e.pawn].o === k ? e : null));
  for (const s of [from, to]) if (HOMES.has(s)) g.moved[s] = true;

  let text = (piece.t === 'P' ? '' : piece.t) + squareName(from) + (taken.length ? 'x' : '-') + squareName(to) + (promoting ? '=' + promo : '');
  if (piece.t === 'K' && !taken.length && !JUMPS[from].includes(to) && !SLIDES.K.some((d) => RAYS[from][d][0] === to)) {
    text = toLocal(...rc(to), me)[1] === 9 ? 'O-O' : 'O-O-O';
  }
  g.last = [from, to];
  g.ply++;
  g.quiet = taken.length || piece.t === 'P' ? 0 : g.quiet + 1;
  for (const p of taken) {
    if (!g.alive[p.o]) continue; // pieces of players who are out are worth nothing
    gain(g, me, p.promoted ? 1 : VALUE[p.t]);
    g.taken[me] = [...g.taken[me], p.t + p.o];
    g.events.push({ type: 'capture', by: me, of: p.o, piece: p.t });
    if (p.t === 'K') knockOut(g, p.o, 'king captured', null);
  }
  const checked = [0, 1, 2, 3].filter((o) => g.alive[o] && !friends(g, o, me) && attackersInclude(g, o, me));
  if (checked.length) { text += '+'; g.events.push({ type: 'check', by: me, of: checked }); }
  if (checked.length === 2) gain(g, me, 5);
  if (checked.length === 3) gain(g, me, 20);
  g.log.push({ o: me, text });
  nextTurn(g, me);
  return g;
}
const attackersInclude = (g, victim, by) => attackers(g, kingSquare(g, victim), victim).some((s) => g.board[s].o === by);

function knockOut(g, o, why, by) {
  g.alive[o] = false; g.ep[o] = null;
  g.events.push({ type: 'out', of: o, why, by });
}

// Hand the turn to the next player who can play, removing anyone mated or stalemated on the way.
function nextTurn(g, mover) {
  for (let i = 0; i < 4 && !finished(g); i++) {
    do g.turn = (g.turn + 1) % 4; while (!g.alive[g.turn]);
    const o = g.turn;
    if (canMove(g, o)) break;
    const from = attackers(g, kingSquare(g, o), o);
    if (from.length) {
      // Credit the last mover if they give check, otherwise the most recent player who does.
      const giving = from.map((s) => g.board[s].o);
      const by = giving.includes(mover) ? mover : [3, 2, 1].map((d) => (o + d) % 4).find((k) => giving.includes(k));
      gain(g, by, VALUE.K);
      knockOut(g, o, 'checkmate', by);
    } else if (g.mode === 'teams') {
      end(g, 'stalemate', []);
    } else {
      gain(g, o, VALUE.K);
      knockOut(g, o, 'stalemate', null);
    }
  }
  if (finished(g)) return;
  const key = positionKey(g);
  g.seen[key] = (g.seen[key] || 0) + 1;
  if (g.seen[key] >= 3) end(g, 'repetition');
  else if (g.quiet >= 200) end(g, 'fifty quiet moves each');
  else if (!g.board.some((p) => p && g.alive[p.o] && p.t !== 'K')) end(g, 'only kings left');
}

function finished(g) {
  if (g.over) return true;
  const left = [0, 1, 2, 3].filter((o) => g.alive[o]);
  if (g.mode === 'teams') {
    if (left.length < 4) end(g, 'team defeated', left.filter((o) => g.alive[(o + 2) % 4]));
  } else if (left.length < 2) {
    end(g, 'last player standing', g.mode === 'last' ? left : undefined);
  }
  return !!g.over;
}

// winners: list of players; leave out to decide by points, [] is a draw.
function end(g, why, winners) {
  if (!winners) {
    const best = Math.max(...g.score);
    winners = g.mode === 'ffa' && best ? [0, 1, 2, 3].filter((o) => g.score[o] === best) : [];
    // On equal points, players still in the game come first.
    if (winners.some((o) => g.alive[o])) winners = winners.filter((o) => g.alive[o]);
  }
  g.over = { why, winners };
  g.events.push({ type: 'over' });
}

// A player leaves (resigned or ran out of time).
export function leave(g0, o, why) {
  if (g0.over || !g0.alive[o]) return null;
  const g = copy(g0);
  knockOut(g, o, why, null);
  if (!finished(g) && g.turn === o) nextTurn(g, o);
  return g;
}
export function agreeDraw(g0) {
  if (g0.over) return null;
  const g = copy(g0);
  end(g, 'draw agreed');
  return g;
}
// With two players left, a lead bigger than a checkmate is worth cannot be overturned in one blow.
export function canClaim(g, o) {
  const left = [0, 1, 2, 3].filter((k) => g.alive[k]);
  return g.mode === 'ffa' && !g.over && left.length === 2 && g.alive[o] &&
    g.score.every((s, k) => k === o || g.score[o] - s > VALUE.K);
}
export function claim(g0, o) {
  if (!canClaim(g0, o)) return null;
  const g = copy(g0);
  end(g, 'win claimed', [o]);
  return g;
}
