// Fourchess room server (Cloudflare Worker + Durable Object).
// It only orders, timestamps and stores messages; browsers check signatures and rules.
import { DurableObject } from 'cloudflare:workers';

const MAX_SIZE = 2000, MAX_LOG = 3000, KEEP = 30 * 24 * 3600e3;
const ORIGIN = /^https:\/\/sasly2048\.github\.io$|^http:\/\/localhost(:\d+)?$/;

export default {
  async fetch(req, env) {
    const code = new URL(req.url).pathname.slice(1);
    if (!/^\d+-[A-Z0-9]{10}$/.test(code)) return new Response('Fourchess room server');
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    if (!ORIGIN.test(req.headers.get('Origin') || '')) return new Response('Forbidden', { status: 403 });
    return env.ROOM.get(env.ROOM.idFromName(code)).fetch(req);
  },
};

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS log (id INTEGER PRIMARY KEY AUTOINCREMENT, time INTEGER, text TEXT)');
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }
  async fetch(req) {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    const after = Number(new URL(req.url).searchParams.get('after')) || 0;
    for (const row of this.sql.exec('SELECT * FROM log WHERE id > ? ORDER BY id', after)) server.send(JSON.stringify(row));
    return new Response(null, { status: 101, webSocket: client });
  }
  async webSocketMessage(ws, text) {
    if (typeof text !== 'string' || text.length > MAX_SIZE) return;
    if (this.sql.exec('SELECT COUNT(*) AS n FROM log').one().n >= MAX_LOG) return;
    const row = this.sql.exec('INSERT INTO log (time, text) VALUES (?, ?) RETURNING *', Date.now(), text).one();
    for (const s of this.ctx.getWebSockets()) s.send(JSON.stringify(row));
    await this.ctx.storage.setAlarm(Date.now() + KEEP); // idle rooms delete themselves
  }
  webSocketClose(ws) { ws.close(); }
  async alarm() { await this.ctx.storage.deleteAll(); }
}
