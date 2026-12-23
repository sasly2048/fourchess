// Moving signed messages between players.
import { VERSION } from './room.js';

// Where server/ is deployed.
const SERVER = globalThis.location?.hostname === 'localhost' ? 'ws://localhost:8788' : 'wss://fourchess.sasly2048.workers.dev';

const enc = new TextEncoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const ALG = { name: 'ECDSA', namedCurve: 'P-256' }, SIGN = { name: 'ECDSA', hash: 'SHA-256' };

// Each browser owns a key pair. The public half is its identity; without the
// private half nobody can move on its behalf.
export async function identity(storage) {
  let jwk = JSON.parse(storage.getItem('key') || 'null');
  if (!jwk) {
    const pair = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
    jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    storage.setItem('key', JSON.stringify(jwk));
  }
  const { d, key_ops, ...pub } = jwk;
  const key = await crypto.subtle.importKey('jwk', jwk, ALG, false, ['sign']);
  const raw = await crypto.subtle.exportKey('raw', await crypto.subtle.importKey('jwk', pub, ALG, true, ['verify']));
  return { key, id: b64(raw) };
}

export async function seal(me, code, m) {
  const body = JSON.stringify({ ...m, r: code, n: b64(crypto.getRandomValues(new Uint8Array(6))) });
  return JSON.stringify({ b: body, p: me.id, s: b64(await crypto.subtle.sign(SIGN, me.key, enc.encode(body))) });
}
const keys = new Map();
export async function unseal(code, text) {
  try {
    const { b, p, s } = JSON.parse(text);
    if (!keys.has(p)) keys.set(p, await crypto.subtle.importKey('raw', unb64(p), ALG, false, ['verify']));
    if (!(await crypto.subtle.verify(SIGN, keys.get(p), unb64(s), enc.encode(b)))) return null;
    const m = JSON.parse(b);
    return m.r === code ? { m, p, sig: m.n + p } : null;
  } catch { return null; }
}

// Calls onEvent({ id, time, text }) for every message in the room's log, in order, then for
// each new one. Reconnects by itself and picks up where it left off.
export function connect(code, { onEvent, onStatus }) {
  let ws, closed = false, last = 0, tries = 0, heard = 0, retry = 0;
  const queue = [];
  const open = () => {
    clearTimeout(retry);
    const mine = ws = new WebSocket(`${SERVER}/${VERSION}-${code}?after=${last}`);
    ws.onopen = () => { tries = 0; heard = Date.now(); onStatus('open'); queue.splice(0).forEach((t) => ws.send(t)); };
    ws.onmessage = (e) => {
      heard = Date.now();
      if (e.data === 'pong') return;
      const d = JSON.parse(e.data);
      if (d.id > last) { last = d.id; onEvent(d); }
    };
    ws.onclose = () => {
      if (closed || ws !== mine) return;
      onStatus('lost');
      retry = setTimeout(open, Math.min(8000, 500 * 2 ** tries++));
    };
  };
  // Phones drop sockets without saying so: ask for a reply, and start again if none comes.
  const check = () => {
    if (closed || ws.readyState !== 1) return;
    if (Date.now() - heard > 25000) { const old = ws; open(); old.close(); } else ws.send('ping');
  };
  const beat = setInterval(check, 10000);
  open();
  return {
    close() { closed = true; clearInterval(beat); clearTimeout(retry); ws.close(); },
    send(text) { if (ws.readyState === 1) ws.send(text); else queue.push(text); },
  };
}
