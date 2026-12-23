import test from 'node:test';
import assert from 'node:assert/strict';
import { Room, timeLeft } from '../js/room.js';
import { chooseMove } from '../js/ai.js';
import { allMoves } from '../js/engine.js';
import { identity, seal, unseal } from '../js/net.js';

const choose = async (g, level) => chooseMove(g, level);
let n = 0;
const msg = (p, m, time) => ({ m, p, sig: `s${n++}`, time });
async function room(...msgs) { const r = new Room(choose); for (const x of msgs) await r.add(x); return r; }
const lobby = (clock = '5') => [
  msg('ann', { k: 'open', v: 1, mode: 'ffa', clock, name: 'Ann' }, 0),
  msg('bob', { k: 'sit', s: 1, name: '  Bob ' }, 0),
  msg('ann', { k: 'bot', s: 2, level: 'easy' }, 0),
];
const start = msg('ann', { k: 'start' }, 1000);
const mv = (r, p, time, m = allMoves(r.state.g)[0]) => msg(p, { k: 'mv', g: r.state.game, i: r.state.g.ply, m }, time);

test('seats: only free ones, one each, host manages bots', async () => {
  const r = await room(...lobby(), msg('cat', { k: 'sit', s: 1, name: 'Cat' }, 0), msg('cat', { k: 'bot', s: 3, level: 'easy' }, 0), msg('bob', { k: 'start' }, 0));
  assert.deepEqual(r.state.seats, [{ p: 'ann', name: 'Ann' }, { p: 'bob', name: 'Bob' }, { bot: 'easy' }, null]);
  assert.equal(r.state.g, null);
  await r.add(msg('bob', { k: 'sit', s: 2, name: 'Bob' }, 0));
  assert.deepEqual([r.state.seats[1], r.state.seats[2].p], [null, 'bob']);
});

test('nobody can move for someone else, out of turn, twice, or restart a running game', async () => {
  const r = await room(...lobby(), start);
  const before = r.state;
  await r.add(mv(r, 'bob', 2000));
  await r.add(mv(r, 'eve', 2000));
  await r.add(msg('eve', { k: 'again', g: 1 }, 2000));
  await r.add(msg('ann', { k: 'start' }, 2000));
  assert.equal(r.state, before);
  const move = mv(r, 'ann', 2000);
  await r.add(move);
  await r.add(move);
  await r.add({ ...move, sig: 'copy' });
  assert.equal(r.state.g.ply, 1);
});

test('clock counts server time and removes players who run out', async () => {
  const r = await room(...lobby(), start);
  await r.add(mv(r, 'ann', 13_000)); // 12 s used, 2 s grace, 5 s increment
  assert.equal(r.state.left[0], 295_000);
  await r.add(msg('ann', { k: 'flag', g: 1, i: 1 }, 100_000));
  assert.equal(r.state.g.alive[1], true, 'too early');
  await r.add(mv(r, 'bob', 400_000));
  assert.equal(r.state.g.alive[1], false, 'late move does not count');
});

test('without a clock an absent player can still be removed', async () => {
  const r = await room(...lobby('none'), start);
  assert.ok(timeLeft(r.state, 100_000) > 0);
  await r.add(msg('bob', { k: 'flag', g: 1, i: 0 }, 190_000));
  assert.deepEqual([r.state.g.alive[0], r.state.g.turn], [false, 1]);
});

test('draw needs every living human; resign and play again', async () => {
  const r = await room(...lobby(), start, msg('ann', { k: 'draw', g: 1 }, 2000));
  assert.equal(r.state.g.over, null);
  await r.add(msg('bob', { k: 'draw', g: 1 }, 2000));
  assert.equal(r.state.g.over.why, 'draw agreed');
  await r.add(msg('bob', { k: 'again', g: 1 }, 3000));
  await r.add(msg('ann', { k: 'start' }, 4000));
  await r.add(msg('ann', { k: 'resign', g: 2 }, 5000));
  assert.deepEqual([r.state.game, r.state.g.alive[0], r.state.g.turn], [2, false, 1]);
});

test('two devices replaying one log agree, bots included', async () => {
  const log = [...lobby(), start], live = await room(...log);
  for (let t = 5000; t < 90_000 && !live.state.g.over; t += 4000) {
    while (await live.bot());
    const who = live.state.seats[live.state.g.turn].p, moves = allMoves(live.state.g);
    const x = mv(live, who, t, moves[t % moves.length]);
    log.push(x);
    await live.add(x);
  }
  const other = await room(...log);
  assert.ok(live.state.g.ply > 20);
  assert.deepEqual(other.state, live.state);
});

test('signatures: forged, altered and cross-room messages are dropped', async () => {
  const box = () => { const s = {}; return { getItem: (k) => s[k] ?? null, setItem: (k, v) => { s[k] = v; } }; };
  const mine = box(), a = await identity(mine), b = await identity(box());
  assert.equal((await identity(mine)).id, a.id, 'identity persists');
  const text = await seal(a, 'ROOM', { k: 'mv' });
  assert.equal((await unseal('ROOM', text)).p, a.id);
  assert.equal(await unseal('OTHER', text), null);
  const d = JSON.parse(text);
  assert.equal(await unseal('ROOM', JSON.stringify({ ...d, p: b.id })), null);
  assert.equal(await unseal('ROOM', JSON.stringify({ ...d, b: d.b.replace('mv', 'xx') })), null);
  assert.equal(await unseal('ROOM', 'junk'), null);
});
