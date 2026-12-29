import { nextDispatch, dispatch } from './wa.mjs';
import { prepareWorkspace, saveEarlierPlans } from './uat.mjs';
import { extra } from './recovery.mjs';
import { Suite, isApp, suiteFetch, suiteRequest } from './suite.mjs';
import { teacherFields } from '../public/teacher-policy.js';
import { exclusionFields } from '../public/exclusions.js';
import { offloadFields } from '../public/offloads.js';
import { specificFields } from '../public/specific-policy.js';
import { splitFields } from '../public/split-policy.js';
import { venueFields } from '../public/venue-fields.js';
import { Members, mayEnter } from './members.mjs';
import { DurableObject } from 'cloudflare:workers';
import { authenticate, loginAction, signIn, schoolStore } from './auth.mjs';
import { Problem, fields, groupFields, uuid } from './classes.mjs';
import { Contacts, contactsFetch } from './contacts.mjs';
import { Store, operations } from './store.mjs';

const json = (body, status = 200) =>
  Response.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
const fail = (error, status) => json({ error }, status);
const prefix = '/deploy/api/';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/v2') return Response.redirect(url.origin + '/v2/', 302);
    if (url.pathname === '/v2/' || url.pathname === '/') return env.ASSETS.fetch(new URL('/home', url));
    if (url.pathname.startsWith('/v2/')) {
      url.pathname = url.pathname.slice(3);
      const name = url.pathname.split('/')[1];
      if (!isApp(name)) return fail('Unknown module.', 404);
      return suiteFetch(new Request(url, request), env, name);
    }
    const app = url.pathname.split('/')[1];
    if (isApp(app)) return suiteFetch(request, env, app);
    if (url.pathname === '/contacts' || url.pathname.startsWith('/contacts/'))
      return contactsFetch(request, env);
    if (url.pathname !== '/deploy' && !url.pathname.startsWith('/deploy/')) return fail('Not found.', 404);
    if (url.pathname === prefix + 'login' || url.pathname === prefix + 'logout')
      return loginAction(request, env, url.pathname.slice(prefix.length));
    const identity = await authenticate(request, env);
    if (
      !identity &&
      env.GOOGLE_CLIENT_ID &&
      ['/deploy', '/deploy/'].includes(url.pathname) &&
      ['GET', 'HEAD'].includes(request.method)
    )
      return signIn(env);
    if (!identity) return fail('Sign in with an authorised account.', 401);
    if (url.pathname.startsWith(prefix)) {
      const origin = request.headers.get('Origin');
      if (
        (origin || (env.GOOGLE_CLIENT_ID && (request.method === 'POST' || request.headers.has('Upgrade')))) &&
        origin !== url.origin
      )
        return fail('Origin rejected.', 403);
      const headers = new Headers(request.headers);
      headers.set('X-Verified-User', JSON.stringify(identity));
      return schoolStore(env).fetch(new Request(request, { headers }));
    }
    if (!['GET', 'HEAD'].includes(request.method)) return fail('Method not allowed.', 405);
    url.pathname = url.pathname.slice('/deploy'.length) || '/';
    const asset = await env.ASSETS.fetch(new Request(url, request));
    const response = new Response(asset.body, asset);
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('X-Content-Type-Options', 'nosniff');
    response.headers.set(
      'Content-Security-Policy',
      url.pathname === '/landmark'
        ? "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data: blob:; connect-src 'none'; frame-ancestors 'self'; object-src 'none'; base-uri 'none'"
        : "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
    );
    return response;
  },
};

const matchesSession = (id, module) =>
  module ? id.startsWith((module === true ? 'contacts' : module) + ':') : !id.includes(':');
const lockDuration = 15_000;
const same = (a, b) => a.planId === b.planId && a.rowId === b.rowId && a.field === b.field;

export class School extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS auth_sessions (id TEXT PRIMARY KEY, email TEXT NOT NULL, challenge TEXT UNIQUE NOT NULL, exp INTEGER NOT NULL)',
    );
    this.members = ctx.storage.transactionSync(() => new Members(this.sql, 'deploy', env));
    this.suite = ctx.storage.transactionSync(() => new Suite(this.sql, env));
    this.store = new Store(ctx.storage.sql);
    this.contacts = ctx.storage.transactionSync(() => new Contacts(this.sql, this.store, env));
    this.uat =
      !!(env.GOOGLE_CLIENT_ID || env.UAT_TEST === 'true') &&
      ctx.id.equals(env.SCHOOL.idFromName('school-v2-uat'));
    if (this.uat) ctx.storage.transactionSync(() => prepareWorkspace(this.store));
  }

  // Internal binding RPC only. Never exposed by the HTTP router.
  priorDrafts() {
    if (!this.ctx.id.equals(this.env.SCHOOL.idFromName('school'))) throw Error('Invalid migration source.');
    return [...this.sql.exec('SELECT data FROM plans ORDER BY rowid')].map((r) => JSON.parse(r.data));
  }

  async archiveOldWorkspace() {
    if (this.sql.exec("SELECT step FROM workspace_setup WHERE step='prior plans'").toArray().length) return;
    const plans = await this.env.SCHOOL.getByName('school').priorDrafts();
    this.ctx.storage.transactionSync(() => saveEarlierPlans(this.sql, plans));
  }

  entryRole(email, contacts = false) {
    if (typeof contacts === 'string') return this.suite.role(contacts, email);
    if (contacts) return this.contacts.role(email);
    const role = this.members.role(email);
    return mayEnter(role) ? role : null;
  }
  state(user, data = this.store.read(user)) {
    return user.role === 'admin'
      ? {
          ...data,
          googleClientId: this.env.GOOGLE_CLIENT_ID,
          access: this.members.read(),
        }
      : data;
  }
  createSession(id, email, challenge, exp, contacts = false) {
    if (!matchesSession(id, contacts) || !this.entryRole(email, contacts)) return false;
    this.sql.exec('DELETE FROM auth_sessions WHERE exp <= ?', Math.floor(Date.now() / 1000));
    return (
      this.sql
        .exec(
          'INSERT OR IGNORE INTO auth_sessions VALUES (?, ?, ?, ?) RETURNING id',
          id,
          email,
          challenge,
          exp,
        )
        .toArray().length === 1
    );
  }
  lookupSession(id, contacts = false) {
    if (!matchesSession(id, contacts)) return null;
    const row =
      this.sql
        .exec(
          "SELECT email,exp FROM auth_sessions WHERE id=? AND exp>? AND email<>''",
          id,
          Math.floor(Date.now() / 1000),
        )
        .toArray()[0] ?? null;
    const role = row && this.entryRole(row.email, contacts);
    return role ? { ...row, role } : null;
  }
  endSession(id) {
    // Retain the consumed challenge until expiry, including after sign out.
    this.sql.exec("UPDATE auth_sessions SET email='' WHERE id=?", id);
    for (const ws of this.ctx.getWebSockets())
      if (ws.deserializeAttachment()?.sessionId === id) ws.close(4001, 'Signed out');
    this.sendLocks();
  }
  async fetch(request) {
    const { user, exp, sessionId } = JSON.parse(request.headers.get('X-Verified-User'));
    const url = new URL(request.url);
    const [, app, api, op] = url.pathname.split('/');
    if (isApp(app) && api === 'api') return suiteRequest(this, request, { user, sessionId }, app, op);
    if (url.pathname.startsWith('/contacts/api/')) {
      const action = url.pathname.slice('/contacts/api/'.length);
      try {
        const body = request.method === 'POST' ? await request.json() : null;
        if (
          this.entryRole(user.email, true) !== user.role ||
          (sessionId && this.lookupSession(sessionId, true)?.email !== user.email)
        )
          return fail('Session expired.', 401);
        return json(this.ctx.storage.transactionSync(() => this.contacts.run(user, action, body)));
      } catch (error) {
        if (error instanceof SyntaxError) return fail('Invalid request.', 400);
        return error instanceof Problem
          ? fail(error.message, error.status)
          : fail('Contacts unavailable. Try again.', 500);
      }
    }
    const action = url.pathname.slice(prefix.length);
    if (this.entryRole(user.email) !== user.role || (sessionId && !this.lookupSession(sessionId)))
      return fail('Session expired.', 401);
    if (action === 'live' && request.method === 'GET') {
      const clientId = url.searchParams.get('clientId');
      if (!uuid(clientId) || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return fail('Expected a WebSocket and a client ID.', 400);
      }
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({
        sessionId,
        email: user.email,
        clientId,
        expires: exp * 1000,
      });
      this.sendLocks();
      return new Response(null, { status: 101, webSocket: client });
    }
    if (action === 'state' && request.method === 'GET') {
      if (this.uat && user.role === 'admin') {
        try {
          await this.archiveOldWorkspace();
        } catch {
          return fail('Could not load earlier V2 plans into recovery. Refresh to retry.', 503);
        }
        if (this.entryRole(user.email) !== 'admin' || (sessionId && !this.lookupSession(sessionId)))
          return fail('Session expired.', 401);
      }
      const response = json(this.state(user));
      if (sessionId) response.headers.set('X-Session-Seconds', String(exp - Math.floor(Date.now() / 1000)));
      return response;
    }
    const lookup = ['older', 'details', 'points', 'backup', 'editions'].includes(action);
    if (!lookup && action !== 'users' && !operations.includes(action)) return fail('Not found.', 404);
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
      if (this.entryRole(user.email) !== user.role || (sessionId && !this.lookupSession(sessionId)))
        return fail('Session expired.', 401);
      if (action === 'users') {
        const changed = this.ctx.storage.transactionSync(() => {
          const emails = this.members.apply(user.email, body);
          for (const email of emails)
            this.sql.exec("UPDATE auth_sessions SET email='' WHERE email=? AND instr(id, ':')=0", email);
          return emails;
        });
        for (const ws of this.ctx.getWebSockets()) {
          if (changed.includes(ws.deserializeAttachment()?.email)) ws.close(4001, 'Access changed');
        }
        this.send({ type: 'changed' });
        if (changed.includes(user.email)) return json({ signedOut: true });
        return json(this.state(user));
      }
      if (lookup) return json(this.ctx.storage.transactionSync(() => extra(this.sql, user, action, body)));
      const locks = this.locks();
      const state = this.ctx.storage.transactionSync(() => this.store.apply(user, action, body, locks));
      this.send({ type: 'changed' });
      return json(this.state(user, state));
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
        active.push({
          ...session.lock,
          email: session.email,
          clientId: session.clientId,
        });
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
      !(
        (typeof rowId === 'string' &&
          /^P[1-6]:/.test(rowId) &&
          uuid(rowId.slice(3)) &&
          (Object.hasOwn(splitFields, field) || field === 'name' || field === 'venueId' || uuid(field))) ||
        (uuid(rowId) &&
          (field === 'venueId' ||
            fields.includes(field) ||
            groupFields.includes(field) ||
            Object.hasOwn(offloadFields, field) ||
            Object.hasOwn(exclusionFields, field) ||
            Object.hasOwn(teacherFields, field) ||
            ['hod', 'sh', 'oic', 'second', 'members'].includes(field) ||
            (typeof field === 'string' && /^safety(?:Edit|[0-4])$/.test(field)) ||
            field === 'mode' ||
            Object.hasOwn(specificFields, field) ||
            venueFields.includes(field) ||
            uuid(field) ||
            (field === 'note' && rowId === planId)))
      )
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
    let next = nextDispatch(this.sql, this.env);
    for (const ws of this.ctx.getWebSockets()) {
      const s = ws.deserializeAttachment();
      if (s?.lock && s.until > Date.now()) next = Math.min(next, s.until);
    }
    if (Number.isFinite(next)) await this.ctx.storage.setAlarm(next);
  }

  async alarm() {
    this.sendLocks();
    try {
      await dispatch(this);
    } finally {
      await this.scheduleExpiry();
    }
  }

  webSocketClose(ws, code, reason) {
    if (ws.readyState === WebSocket.OPEN) ws.close(code, reason);
    this.sendLocks();
  }

  webSocketError(ws) {
    this.webSocketClose(ws, 1011, 'Connection lost');
  }
}
