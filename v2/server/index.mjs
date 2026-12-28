import { DurableObject } from 'cloudflare:workers';
import { authenticate } from './auth.mjs';
import { Problem, fields, uuid } from './classes.mjs';
import { Store, operations } from './store.mjs';

const json = (body, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const fail = (error, status) => json({ error }, status);
const prefix = '/deploy/api/';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/deploy' && !url.pathname.startsWith('/deploy/')) return fail('Not found.', 404);
    const identity = await authenticate(request, env);
    if (!identity) return fail('Sign in with an authorised account.', 403);
    if (url.pathname.startsWith(prefix)) {
      const origin = request.headers.get('Origin');
      if (origin && origin !== url.origin) return fail('Origin rejected.', 403);
      const headers = new Headers(request.headers);
      headers.set('X-Verified-User', JSON.stringify(identity));
      return env.SCHOOL.getByName('school').fetch(new Request(request, { headers }));
    }
    if (!['GET', 'HEAD'].includes(request.method)) return fail('Method not allowed.', 405);
    url.pathname = url.pathname.slice('/deploy'.length) || '/';
    const asset = await env.ASSETS.fetch(new Request(url, request));
    const response = new Response(asset.body, asset);
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('X-Content-Type-Options', 'nosniff');
    response.headers.set(
      'Content-Security-Policy',
      "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
    );
    return response;
  },
};

const lockDuration = 15_000;
const same = (a, b) => a.planId === b.planId && a.rowId === b.rowId && a.field === b.field;

export class School extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.store = new Store(ctx.storage.sql, env.VENUES_JSON);
  }

  async fetch(request) {
    const { user, exp } = JSON.parse(request.headers.get('X-Verified-User'));
    const url = new URL(request.url);
    const action = url.pathname.slice(prefix.length);
    if (action === 'live' && request.method === 'GET') {
      const clientId = url.searchParams.get('clientId');
      if (!uuid(clientId) || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return fail('Expected a WebSocket and a client ID.', 400);
      }
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ email: user.email, clientId, expires: exp * 1000 });
      this.sendLocks();
      return new Response(null, { status: 101, webSocket: client });
    }
    if (action === 'state' && request.method === 'GET') return json(this.store.read(user));
    if (!operations.includes(action)) return fail('Not found.', 404);
    if (request.method !== 'POST') return fail('Use POST.', 405);
    if (!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')))
      return fail('JSON required.', 415);
    if (Number(request.headers.get('Content-Length')) > 2_000_000) return fail('Request too large.', 413);
    let body;
    try {
      const raw = await request.text();
      if (raw.length > 2_000_000) return fail('Request too large.', 413);
      body = JSON.parse(raw);
    } catch {
      return fail('Invalid JSON.', 400);
    }
    try {
      const locks = this.locks();
      const state = this.ctx.storage.transactionSync(() => this.store.apply(user, action, body, locks));
      this.send({ type: 'changed' });
      return json(state);
    } catch (error) {
      if (error instanceof Problem) return fail(error.message, error.status);
      throw error;
    }
  }

  // Socket attachments survive hibernation and contain no draft values.
  locks() {
    const active = [];
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const session = ws.deserializeAttachment();
      if (session?.expires > Date.now() && session.until > Date.now() && session.lock) {
        active.push({ ...session.lock, email: session.email, clientId: session.clientId });
      }
    }
    return active;
  }

  send(message) {
    const data = JSON.stringify(message);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      try {
        if (ws.deserializeAttachment()?.expires <= Date.now()) ws.close(1008, 'Session expired');
        else ws.send(data);
      } catch {
        // A disconnected viewer cannot turn a committed save into a failed response.
        ws.close(1011, 'Connection lost');
      }
    }
  }

  sendLocks() {
    this.send({ type: 'locks', locks: this.locks() });
  }

  async webSocketMessage(ws, raw) {
    const session = ws.deserializeAttachment();
    if (!session || session.expires <= Date.now()) return ws.close(1008, 'Session expired');
    if (typeof raw !== 'string' || raw.length > 1024) return ws.close(1008, 'Invalid message');
    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (!message) return;
    const { type, planId, rowId, field } = message;
    if (type === 'unlock') {
      if (session.lock && same(session.lock, message)) {
        delete session.lock;
        ws.serializeAttachment(session);
        this.sendLocks();
      }
      return;
    }
    if (
      type !== 'lock' ||
      !uuid(planId) ||
      !uuid(rowId) ||
      !(fields.includes(field) || (field === 'note' && rowId === planId))
    )
      return;
    const conflict = this.ctx.getWebSockets().some((other) => {
      if (other === ws || other.readyState !== WebSocket.OPEN) return false;
      const s = other.deserializeAttachment();
      return s?.lock && s.until > Date.now() && s.expires > Date.now() && same(s.lock, message);
    });
    if (!conflict) {
      session.lock = { planId, rowId, field };
      session.until = Math.min(Date.now() + lockDuration, session.expires);
      ws.serializeAttachment(session);
      await this.scheduleExpiry();
    }
    this.sendLocks();
  }

  async scheduleExpiry() {
    let next = Infinity;
    for (const ws of this.ctx.getWebSockets()) {
      const s = ws.deserializeAttachment();
      if (s?.lock && s.until > Date.now()) next = Math.min(next, s.until);
    }
    if (Number.isFinite(next)) await this.ctx.storage.setAlarm(next);
  }

  async alarm() {
    this.sendLocks();
    await this.scheduleExpiry();
  }

  webSocketClose(ws, code, reason) {
    if (ws.readyState === WebSocket.OPEN) ws.close(code, reason);
    this.sendLocks();
  }

  webSocketError(ws) {
    this.webSocketClose(ws, 1011, 'Connection lost');
  }
}
