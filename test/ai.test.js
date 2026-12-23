import test from 'node:test';
import assert from 'node:assert/strict';
import { newGame, play, sq, N } from '../js/engine.js';
import { chooseMove, LEVELS } from '../js/ai.js';

const at = (n) => sq(N - Number(n.slice(1)), n.charCodeAt(0) - 97);
function setup(pieces, mode = 'ffa') {
  const g = newGame(mode);
  g.board.fill(null);
  for (const [k, v] of Object.entries(pieces)) g.board[at(k)] = { t: v[0], o: +v[1] };
  g.moved = Object.fromEntries(g.board.map((_, s) => [s, true]));
  return g;
}

test('takes a free queen and mates in one', () => {
  for (const level of ['medium', 'hard']) {
    const free = setup({ h1: 'K0', a8: 'K1', g14: 'K2', n8: 'K3', e5: 'Q1', d4: 'B0' });
    assert.deepEqual(chooseMove(free, level).slice(0, 2), [at('d4'), at('e5')], level);
    const mate = setup({ h1: 'K0', a4: 'K1', g14: 'K2', n7: 'K3', b9: 'R0', c8: 'R0' }, 'teams');
    assert.deepEqual(play(mate, ...chooseMove(mate, level)).over?.winners, [0, 2], level);
  }
});

test('hard does not take a defended pawn with its queen', () => {
  const g = setup({ h1: 'K0', a7: 'K1', g14: 'K2', n8: 'K3', e4: 'Q0', e9: 'P2', e13: 'R2' });
  assert.notDeepEqual(chooseMove(g, 'hard').slice(0, 2), [at('e4'), at('e9')]);
});

test('same position, same answer; search leaves the game untouched', () => {
  const g = newGame(), before = JSON.stringify(g);
  for (const level of Object.keys(LEVELS)) assert.deepEqual(chooseMove(g, level), chooseMove(g, level));
  assert.equal(JSON.stringify(g), before);
});

test('stronger bots beat easy ones', () => {
  let points = 0;
  for (const seat of [0, 1]) {
    let g = newGame('ffa');
    while (!g.over && g.ply < 160) g = play(g, ...chooseMove(g, g.turn === seat ? 'medium' : 'easy'));
    points += g.score[seat] - g.score.reduce((a, b, o) => a + (o === seat ? 0 : b), 0) / 3;
  }
  assert.ok(points > 10, `margin ${points}`);
});
