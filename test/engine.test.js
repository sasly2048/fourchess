import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../js/engine.js';

// Square by name, e.g. at('h2').
const at = (n) => E.sq(E.N - Number(n.slice(1)), n.charCodeAt(0) - 97);
const go = (g, ...moves) => moves.reduce((s, m) => {
  const [a, b, promo] = m.split(' ');
  const next = E.play(s, at(a), at(b), promo);
  assert.ok(next, `illegal: ${m}`);
  return next;
}, g);
// Build a position: { h1: 'K0', ... }
function setup(pieces, { mode = 'ffa', turn = 0, alive = [1, 1, 1, 1] } = {}) {
  const g = E.newGame(mode);
  g.board.fill(null);
  for (const [k, v] of Object.entries(pieces)) g.board[at(k)] = { t: v[0], o: +v[1] };
  g.turn = turn; g.alive = alive.map(Boolean); g.seen = {};
  for (const s of [...Object.keys(pieces)].map(at)) if (!['K', 'R'].includes(g.board[s].t)) g.moved[s] = true;
  return g;
}
const KINGS = { h1: 'K0', a7: 'K1', g14: 'K2', n8: 'K3' };

test('starting position', () => {
  const g = E.newGame();
  assert.equal(g.board.filter(Boolean).length, 64);
  for (let o = 0; o < 4; o++) assert.equal(E.allMoves({ ...g, turn: o }).length, 20);
  for (const [s, v] of Object.entries(KINGS)) assert.deepEqual(g.board[at(s)], { t: 'K', o: +v[1] });
});

test('turns pass red, blue, yellow, green and illegal moves are refused', () => {
  let g = E.newGame();
  assert.equal(E.play(g, at('h2'), at('h5')), null);
  assert.equal(E.play(g, at('b7'), at('c7')), null);
  g = go(g, 'h2 h4', 'b7 d7', 'g13 g11', 'm8 k8');
  assert.equal(g.turn, 0);
  assert.equal(g.ply, 4);
});

test('a move may not expose the own king', () => {
  const g = setup({ ...KINGS, h3: 'R0', h10: 'R2' });
  assert.ok(E.movesFrom(g, at('h3')).every((s) => s % 14 === 7));
  assert.ok(E.movesFrom(g, at('h3')).includes(at('h10')));
});

test('pieces of players who are out neither attack nor score', () => {
  const g = setup({ ...KINGS, h10: 'R2', g2: 'P2' }, { alive: [1, 1, 0, 1] });
  assert.equal(E.inCheck(g, 0), false);
  assert.equal(go(g, 'h1 g2').score[0], 0);
});

test('captures score, promoted queens are worth one', () => {
  const g = setup({ ...KINGS, e5: 'Q1', d4: 'B0' });
  assert.equal(go(g, 'd4 e5').score[0], 9);
  g.board[at('e5')].promoted = true;
  assert.equal(go(g, 'd4 e5').score[0], 1);
});

test('castling both sides, for every player', () => {
  for (let o = 0; o < 4; o++) {
    const home = (c) => E.squareName(E.sq(...E.toBoard(13, c, o)));
    const g = setup({ ...KINGS, [home(3)]: `R${o}`, [home(10)]: `R${o}` }, { turn: o });
    const king = at(home(7));
    assert.ok(E.movesFrom(g, king).includes(at(home(9))) && E.movesFrom(g, king).includes(at(home(5))));
    const short = E.play(g, king, at(home(9)));
    assert.deepEqual([short.board[at(home(8))].t, short.board[at(home(10))], short.log[0].text.slice(0, 3)], ['R', null, 'O-O']);
    const long = E.play(g, king, at(home(5)));
    assert.deepEqual([long.board[at(home(6))].t, long.board[at(home(3))]], ['R', null]);
  }
});

test('no castling through check, or after the rook has moved', () => {
  const g = setup({ ...KINGS, k1: 'R0', d1: 'R0', i9: 'R2' });
  assert.deepEqual([at('j1'), at('f1')].map((s) => E.movesFrom(g, at('h1')).includes(s)), [false, true]);
  g.moved[at('d1')] = true;
  assert.equal(E.movesFrom(g, at('h1')).includes(at('f1')), false);
});

test('en passant lasts until the double-stepping player moves again', () => {
  const base = { ...KINGS, e2: 'P0', d3: 'P1', d14: 'R2', n5: 'R3' };
  let g = go(setup(base), 'e2 e4');
  assert.deepEqual(g.ep[0], { at: at('e3'), pawn: at('e4') });
  const taken = go(setup({ ...KINGS, e2: 'P0', d4: 'P1' }), 'e2 e4');
  const hit = E.play(taken, at('d4'), at('e3'));
  assert.ok(hit, 'blue pawn moving right takes e3');
  assert.equal(hit.board[at('e4')], null);
  assert.equal(hit.score[1], 1);
  g = go(taken, 'a7 a8', 'g14 f14', 'n8 n9', 'h1 g1');
  assert.equal(g.ep[0], null);
  assert.equal(E.movesFrom(g, at('d4')).includes(at('e3')), false);
});

test('promotion rank depends on the mode, and any piece can be chosen', () => {
  const g = go(setup({ ...KINGS, e7: 'P0' }), 'e7 e8 N');
  assert.deepEqual(g.board[at('e8')], { t: 'N', o: 0, promoted: true });
  assert.equal(go(setup({ ...KINGS, e7: 'P0' }, { mode: 'teams' }), 'e7 e8').board[at('e8')].t, 'P');
  assert.equal(go(setup({ ...KINGS, e10: 'P0' }, { mode: 'last' }), 'e10 e11').board[at('e11')].t, 'Q');
  assert.equal(E.play(setup({ ...KINGS, e7: 'P0' }), at('e7'), at('e8'), 'K'), null);
});

// Blue king a4 is boxed in on the left arm; red mates along the edge.
const mateBoard = (o) => setup({ h1: 'K0', a4: 'K1', g14: 'K2', n7: 'K3', b9: 'R0', c8: 'R0' }, o);

test('checkmate scores twenty and skips the mated player', () => {
  const g = go(mateBoard(), 'c8 a8');
  assert.deepEqual(g.alive, [true, false, true, true]);
  assert.equal(g.score[0], 20);
  assert.equal(g.turn, 2);
  assert.equal(g.over, null);
});

test('checkmate wins a team game', () => {
  assert.deepEqual(go(mateBoard({ mode: 'teams' }), 'c8 a8').over.winners, [0, 2]);
});

test('stalemated player leaves with twenty points', () => {
  const g = go(setup({ h1: 'K0', a4: 'K1', g14: 'K2', n8: 'K3', c9: 'Q0' }), 'c9 c5');
  assert.deepEqual([g.alive[1], g.score[1], g.score[0], g.turn], [false, 20, 0, 2]);
});

test('teammates cannot capture or check each other', () => {
  const g = setup({ ...KINGS, h5: 'R0', h9: 'P2' }, { mode: 'teams' });
  assert.equal(E.movesFrom(g, at('h5')).includes(at('h9')), false);
  g.board[at('h9')] = null;
  assert.equal(E.inCheck(setup({ ...KINGS, g5: 'R0' }, { mode: 'teams' }), 2), false);
});

test('checking two kings at once earns five points', () => {
  // Red queen attacks along a file and a rank.
  const g = go(setup({ ...KINGS, g3: 'Q0' }), 'g3 g7');
  assert.equal(g.score[0], 5);
});

test('leaving, last player standing and claiming a win', () => {
  let g = E.newGame();
  g = E.leave(g, 0, 'resigned');
  assert.equal(g.turn, 1);
  g = E.leave(g, 2, 'time');
  assert.equal(E.claim(g, 1), null);
  g.score = [0, 30, 0, 5];
  assert.deepEqual(E.claim(g, 1).over.winners, [1]);
  assert.deepEqual(E.leave(E.leave(E.leave(E.newGame('last'), 0, 'x'), 1, 'x'), 2, 'x').over.winners, [3]);
});

test('threefold repetition ends the game', () => {
  let g = E.newGame();
  const out = ['e1 f3', 'a5 c6', 'e14 f12', 'n5 l6'], back = ['f3 e1', 'c6 a5', 'f12 e14', 'l6 n5'];
  g = go(g, ...out, ...back, ...out);
  assert.equal(g.over, null);
  g = go(g, ...back.slice(0, 3));
  g = E.play(g, at('l6'), at('n5'));
  assert.equal(g.over.why, 'repetition');
});

test('random games keep every invariant and replay identically', () => {
  let seed = 7;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (const mode of ['ffa', 'teams', 'last']) for (let i = 0; i < 4; i++) {
    let g = E.newGame(mode);
    const played = [];
    while (!g.over && g.ply < 400) {
      const moves = E.allMoves(g);
      assert.ok(moves.length, 'player to move always has a move');
      const m = moves[rnd(moves.length)], me = g.turn;
      g = E.play(g, ...m);
      played.push(m);
      if (g.alive[me]) assert.equal(E.inCheck(g, me), false);
      for (let o = 0; o < 4; o++) if (g.alive[o]) assert.ok(E.kingSquare(g, o) >= 0);
      assert.ok(g.over || g.alive[g.turn]);
    }
    const again = played.reduce((s, m) => E.play(s, ...m), E.newGame(mode));
    assert.deepEqual({ ...again, events: 0 }, { ...g, events: 0 });
  }
});

test('a draw is decided by points, and a tie favours players still in', () => {
  const g = E.newGame('ffa');
  assert.deepEqual(E.agreeDraw(E.leave(g, 1, 'resigned')).over.winners, []);
  g.score = [9, 9, 3, 0];
  assert.deepEqual(E.agreeDraw(E.leave(g, 1, 'resigned')).over.winners, [0]);
});
