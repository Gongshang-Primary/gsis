import { rosterSocket,refreshCellLocks,releaseSocket } from './roster-cell-locks.mjs';
import { rejectVenueMail, venueMailRequest } from './venue-mail.mjs';
import { rejectRosterMail, rosterMailRequest } from './roster-mail.mjs';
import { externalAsset, rejectExternal, externalApi } from './roster-external.mjs';
import { eveningAlarm, eveningSweep } from './lord-evening.mjs';
import { assetPaths, reliefAsset, rejectInvalid, reliefApi } from './lord-entry.mjs';
import { nextLordAlarm, dispatchLord, notifyEvening } from './lord-dispatch.mjs';
import { lordRelayRequest } from './lord-relay.mjs';
import { relay } from './lord-outbox.mjs';
import { webhook } from './wa-inbox.mjs';
import { nextDraftAlarm, scheduledWake } from './suite-roster-scheduler.mjs';
import { nextDispatch, dispatch, inboxAlert, rosterInbox, changeNotices } from './wa.mjs';
import { reviewVenueTemplates } from './wa-venue-review.mjs';
import { prepareWorkspace, saveEarlierPlans } from './uat.mjs';
import { extra } from './recovery.mjs';
import { Suite, isApp, suiteFetch, suiteRequest } from './suite.mjs';
import { listKeys, placementRoles } from '../public/program-lists.js';
import { teacherFields } from '../public/teacher-policy.js';
import { exclusionFields } from '../public/exclusions.js';
import { offloadFields } from '../public/offloads.js';
import { specificFields } from '../public/specific-policy.js';
import { splitFields } from '../public/split-policy.js';
import { venueFields } from '../public/venue-fields.js';
import { Members, mayEnter } from './members.mjs';
import { DurableObject } from 'cloudflare:workers';
import { authenticate, loginAction, signIn, schoolStore, moduleName } from './auth.mjs';
import { Problem, fields, groupFields, uuid } from './classes.mjs';
import { manualFetch } from './manual.mjs';
import { Contacts, contactsFetch } from './contacts.mjs';
import { reportingChoices } from './span-contacts.mjs';
import { Store, operations } from './store.mjs';

const json = (body, status = 200) =>
  Response.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
const fail = (error, status) => json({ error }, status);
const prefix = '/deploy/api/';
const workspaceAssets = new Map([
  ['/', '/home'],
  ['/v2/', '/home'],
  ['/v2/home.js', '/home.js'],
  ['/v2/roster-classic.css', '/roster-classic.css'],
  ['/v2/roster-logo.png', '/roster-logo.png'],
  ['/v2/gsps-calendar-logo.png', '/gsps-calendar-logo.png'],
]);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (['/v2/roster/external','/v2/roster/roster-external.js'].includes(url.pathname))
      return externalAsset(env,request);
    if (url.pathname === '/v2/roster/api/external')
      return rejectExternal(request) || schoolStore(env).fetch(request);
    if (url.pathname === '/v2/lord/api/adhoc')
      return rejectInvalid(request) || schoolStore(env).fetch(request);
    const reliefPath = assetPaths.get(url.pathname);
    if (reliefPath && ['GET','HEAD'].includes(request.method)) return reliefAsset(env,request,reliefPath);
    if (url.pathname === '/v2/venue-mail')
      return rejectVenueMail(request,env) || schoolStore(env).fetch(request);
    if (url.pathname === '/v2/roster-mail')
      return rejectRosterMail(request,env) || schoolStore(env).fetch(request);
    if (url.pathname === '/v2/lord-relay') return lordRelayRequest(request, env, relay);
    if (url.pathname === '/v2/roster/api/whatsapp/webhook') return schoolStore(env).fetch(request);
    if (url.pathname === '/v2') return Response.redirect(url.origin + '/v2/', 302);
    if (url.pathname === '/v2/api/login' || url.pathname === '/v2/api/logout')
      return loginAction(request, env, url.pathname.split('/').at(-1), 'home');
    if (url.pathname === '/v2/manual' || url.pathname.startsWith('/v2/manual/'))
      return manualFetch(request, env);
    // Deploy uses top-level files only. Never forward a folder, an encoded
    // alias or the manual's own directory to the Deploy asset binding.
    if (url.pathname.startsWith('/deploy/') && !url.pathname.startsWith(prefix) &&
        !/^\/deploy\/(?!manual$)[\w.-]*$/i.test(url.pathname))
      return fail('Not found.', 404);
    const workspaceAsset = workspaceAssets.get(url.pathname);
    if (workspaceAsset || url.pathname === '/v2/signin' || url.pathname === '/v2/api/session') {
      if (!['GET', 'HEAD'].includes(request.method)) return fail('Method not allowed.', 405);
      if (!workspaceAsset) {
        const module = url.searchParams.get('module');
        if (url.pathname === '/v2/api/session' && module) {
          if (module !== 'contacts' && module !== 'deploy' && !isApp(module))
            return fail('Unknown module.', 404);
          const scope = module === 'contacts' ? true : module === 'deploy' ? false : module;
          const current = await authenticate(request, env, scope);
          return json({
            enabled: !!env.GOOGLE_CLIENT_ID,
            email: current?.user.email || '',
            role: current?.user.role || '',
          });
        }
        const identity = await authenticate(request, env, 'home');
        if (url.pathname === '/v2/api/session')
          return json({ enabled: !!env.GOOGLE_CLIENT_ID, email: identity?.user.email || '' });
        return identity || !env.GOOGLE_CLIENT_ID
          ? Response.redirect(url.origin + '/v2/', 302)
          : signIn(env, 'home');
      }
      const asset = await env.ASSETS.fetch(new URL(workspaceAsset, url));
      const response = new Response(asset.body, asset);
      response.headers.set('Cache-Control', 'no-cache');
      response.headers.set('X-Content-Type-Options', 'nosniff');
      response.headers.set(
        'Content-Security-Policy',
        "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
      );
      return response;
    }
    if (
      /^\/v2\/(contacts|deploy)\/?$/.test(url.pathname) &&
      ['GET', 'HEAD'].includes(request.method)
    )
      return Response.redirect(
        url.origin + '/' + url.pathname.split('/')[2] + '/' + url.search,
        302,
      );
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
    if (url.pathname !== '/deploy' && !url.pathname.startsWith('/deploy/'))
      return fail('Not found.', 404);
    if (url.pathname === prefix + 'login' || url.pathname === prefix + 'logout')
      return loginAction(request, env, url.pathname.slice(prefix.length));
    const identity = await authenticate(request, env);
    if (
      !identity &&
      env.GOOGLE_CLIENT_ID &&
      ['/deploy', '/deploy/'].includes(url.pathname) &&
      ['GET', 'HEAD'].includes(request.method)
    )
      return signIn(env, false, request);
    if (!identity) return fail('Sign in with an authorised account.', 401);
    if (url.pathname.startsWith(prefix)) {
      const origin = request.headers.get('Origin');
      if (
        (origin ||
          (env.GOOGLE_CLIENT_ID &&
            (request.method === 'POST' || request.headers.has('Upgrade')))) &&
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

const isSchoolSession = (id) => /^school-v2:[a-f0-9]{64}$/.test(id);
const lockDuration = 15_000;
const same = (a, b) => a.planId === b.planId && a.rowId === b.rowId && a.field === b.field;

export class School extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS school_sessions_v2 (id TEXT PRIMARY KEY, email TEXT NOT NULL, challenge TEXT UNIQUE NOT NULL, exp INTEGER NOT NULL, accessRevision INTEGER NOT NULL)',
    );
    this.members = ctx.storage.transactionSync(() => new Members(this.sql, 'deploy', env));
    this.suite = ctx.storage.transactionSync(() => new Suite(this.sql, env));
    this.store = new Store(this.sql, (next,prior,actor,revision,now) =>
      changeNotices(this.sql,'venues',next,prior,actor,revision,now,this.env));
    this.contacts = ctx.storage.transactionSync(() => new Contacts(this.sql, this.store, env));
    this.v2Workspace = ctx.id.equals(env.SCHOOL.idFromName('school-v2-uat'));
    this.uat = !!(env.GOOGLE_CLIENT_ID || env.UAT_TEST === 'true') && this.v2Workspace;
    if (this.uat) ctx.storage.transactionSync(() => prepareWorkspace(this.store));
    // Existing V2 workspaces also need a first wake after the upgrade. Preserve
    // an earlier alarm for editing locks or the dispatch queue.
    if (this.v2Workspace)
      ctx.blockConcurrencyWhile(async () => {
        const next = Math.min(nextDraftAlarm(this.sql), nextLordAlarm(this), eveningAlarm(this));
        if (Number.isFinite(next) && next < ((await ctx.storage.getAlarm()) ?? Infinity))
          await ctx.storage.setAlarm(next);
      });
  }

  // Internal binding RPC only. Never exposed by the HTTP router.
  priorDrafts() {
    if (!this.ctx.id.equals(this.env.SCHOOL.idFromName('school')))
      throw Error('Invalid migration source.');
    return [...this.sql.exec('SELECT data FROM plans ORDER BY rowid')].map((r) =>
      JSON.parse(r.data),
    );
  }

  async archiveOldWorkspace() {
    if (this.sql.exec("SELECT step FROM workspace_setup WHERE step='prior plans'").toArray().length)
      return;
    const plans = await this.env.SCHOOL.getByName('school').priorDrafts();
    this.ctx.storage.transactionSync(() => saveEarlierPlans(this.sql, plans));
  }

  entryRole(email, contacts = false) {
    if (contacts === 'home') return /^[^@\s]+@gsps\.edu\.sg$/.test(email) ? 'user' : null;
    if (typeof contacts === 'string') return this.suite.role(contacts, email);
    if (contacts) return this.contacts.role(email);
    const role = this.members.role(email);
    return mayEnter(role) ? role : null;
  }
  state(user, data = this.store.read(user)) {
    return {
      ...data,
      access: this.members.read(),
      ...(user.role === 'admin' && { googleClientId: this.env.GOOGLE_CLIENT_ID }),
    };
  }
  createSession(id, email, challenge, exp, module = false, previousId = null) {
    if (!isSchoolSession(id) || !this.entryRole(email, module)) return false;
    this.sql.exec('DELETE FROM school_sessions_v2 WHERE exp <= ?', Math.floor(Date.now() / 1000));
    const [issued] = this.sql.exec(
      'INSERT OR IGNORE INTO school_sessions_v2 VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(rowid),0) FROM membership_history)) RETURNING id',
      id,
      email,
      challenge,
      exp,
    );
    if (issued && previousId) this.endSession(previousId);
    return !!issued;
  }
  lookupSession(id, module = false) {
    if (!isSchoolSession(id)) return null;
    // Role changes require fresh authentication in that module alone. Checking
    // the append-only membership revision also catches remove followed by re-add.
    const [row] = this.sql.exec(
      `SELECT s.email,s.exp FROM school_sessions_v2 s WHERE s.id=? AND s.exp>? AND s.email<>''
       AND NOT EXISTS (SELECT 1 FROM membership_history h WHERE h.rowid>s.accessRevision AND h.email=s.email AND h.module=?)`,
      id,
      Math.floor(Date.now() / 1000),
      moduleName(module),
    );
    const role = row && this.entryRole(row.email, module);
    return role ? { ...row, role } : null;
  }
  endSession(id) {
    // Retain the consumed challenge until expiry, including after sign out.
    this.sql.exec("UPDATE school_sessions_v2 SET email='' WHERE id=?", id);
    this.closeSessions((session) => session.sessionId === id, 'Signed out');
  }
  closeSessions(matches, reason) {
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN || !matches(ws.deserializeAttachment())) continue;
      // The close handshake may be delayed by a proxy. Clear the old account's UI immediately.
      try {
        ws.send(JSON.stringify({ type: 'signedOut' }));
      } catch {
        /* Already disconnected. */
      }
      ws.close(4001, reason);
    }
    this.sendLocks();
  }
  rosterInbox(email) {
    return rosterInbox(this.sql, this.suite.role('roster', email), email);
  }
  inboxAlert(event) {
    return inboxAlert(this, event);
  }
  async fetch(request) {
    if (new URL(request.url).pathname === '/v2/venue-mail') return venueMailRequest(this,request);
    if (new URL(request.url).pathname === '/v2/roster-mail') return rosterMailRequest(this,request);
    if (new URL(request.url).pathname === '/v2/roster/api/external') return externalApi(this,request);
    if (new URL(request.url).pathname === '/v2/lord/api/adhoc') return reliefApi(this,request);
    if (new URL(request.url).pathname === '/v2/roster/api/whatsapp/webhook') {
      const response = await webhook(this, request);
      if (request.method === 'POST' && response.ok) await this.scheduleExpiry();
      return response;
    }
    const { user, exp, sessionId } = JSON.parse(request.headers.get('X-Verified-User'));
    const url = new URL(request.url);
    const [, app, api, op] = url.pathname.split('/');
    if (['calendar','roster'].includes(app) && api === 'api' && op === 'live') {
      if (
        request.method !== 'GET' ||
        request.headers.get('Upgrade')?.toLowerCase() !== 'websocket' ||
        request.headers.get('Origin') !== url.origin
      )
        return fail('Invalid live connection.', 403);
      if (
        this.entryRole(user.email, app) !== user.role ||
        (sessionId && this.lookupSession(sessionId, app)?.email !== user.email)
      )
        return fail('Session expired.', 401);
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server, [app]);
      server.serializeAttachment({
        module: app,
        role:user.role,
        sessionId,
        email: user.email,
        expires: exp * 1000,
      });
      const [row] = this.sql.exec("SELECT revision FROM suite_documents WHERE module=?",app);
      server.send(JSON.stringify({ type: app, revision: row?.revision || 0 }));
      return new Response(null, { status: 101, webSocket: client });
    }
    if (isApp(app) && api === 'api')
      return suiteRequest(this, request, { user, sessionId }, app, op);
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
    if (
      this.entryRole(user.email) !== user.role ||
      (sessionId && this.lookupSession(sessionId)?.email !== user.email)
    )
      return fail('Session expired.', 401);
    if (user.role === 'user' && !(action === 'state' && request.method === 'GET') &&
        !(request.method==='POST' && ['pal','pal-cells','older','details','editions','points'].includes(action)))
      return fail('Deploy is read only for Users.', 403);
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
        if (
          this.entryRole(user.email) !== 'admin' ||
          (sessionId && this.lookupSession(sessionId)?.email !== user.email)
        )
          return fail('Session expired.', 401);
      }
      const response = json(this.state(user));
      if (sessionId)
        response.headers.set('X-Session-Seconds', String(exp - Math.floor(Date.now() / 1000)));
      return response;
    }
    const lookup = ['older', 'details', 'points', 'backup', 'editions', 'refresh-contacts', 'span-contacts'].includes(action);
    if (!lookup && action !== 'users' && !operations.includes(action))
      return fail('Not found.', 404);
    if (request.method !== 'POST') return fail('Use POST.', 405);
    if (!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')))
      return fail('JSON required.', 415);
    if (Number(request.headers.get('Content-Length')) > 2_000_000)
      return fail('Request too large.', 413);
    let body;
    try {
      const raw = await request.text();
      if (raw.length > 2_000_000) return fail('Request too large.', 413);
      body = JSON.parse(raw);
    } catch {
      return fail('Invalid JSON.', 400);
    }
    try {
      if (
        this.entryRole(user.email) !== user.role ||
        (sessionId && this.lookupSession(sessionId)?.email !== user.email)
      )
        return fail('Session expired.', 401);
      if (action === 'users') {
        const changed = this.ctx.storage.transactionSync(() =>
          this.members.apply(user.email, body),
        );
        this.closeSessions(
          (session) => !session.module && changed.includes(session.email),
          'Access changed',
        );
        this.send({ type: 'changed' });
        if (changed.includes(user.email)) return json({ signedOut: true });
        return json(this.state(user));
      }
      if (action === 'span-contacts')
        return json(this.ctx.storage.transactionSync(() => reportingChoices(this.store, user, body)));
      if (action === 'refresh-contacts')
        return json(this.ctx.storage.transactionSync(() => this.contacts.refreshTeachers(user, body)));
      if (lookup)
        return json(this.ctx.storage.transactionSync(() => extra(this.sql, user, action, body)));
      const locks = this.locks();
      const state = this.ctx.storage.transactionSync(() =>
        this.store.apply(user, action, body, locks),
      );
      if (action === 'publication-review' || action === 'contact-pull-review') return json(state);
      if (!state.publicationReplay && !state.pullReplay) this.send({ type: 'changed' });
      if (state.publicationReceipt?.cancellations) await this.scheduleExpiry();
      return json(this.state(user, state));
    } catch (error) {
      if (error instanceof Problem) return fail(error.message, error.status);
      throw error;
    }
  }

  // A hibernated socket can outlive the Worker version that created it.
  activeSocket(session) {
    return (
      session?.expires > Date.now() &&
      (!this.env.GOOGLE_CLIENT_ID || isSchoolSession(session.sessionId))
    );
  }
  // Socket attachments survive hibernation and contain no draft values.
  locks() {
    const active = [];
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const session = ws.deserializeAttachment();
      if (this.activeSocket(session) && session.until > Date.now() && session.lock) {
        active.push({
          ...session.lock,
          email: session.email,
          clientId: session.clientId,
        });
      }
    }
    return active;
  }

  // One short burst produces one fanout even when every report has
  // a separate receipt. Reconnecting clients read the committed revision.
  rosterChanged(revision, audience) {
    const pending = this.rosterRevision;
    if (pending === undefined || !audience) this.rosterAudience = audience;
    else if (this.rosterAudience) for (const email of audience) this.rosterAudience.add(email);
    this.rosterRevision = Math.max(revision, pending ?? 0);
    if (pending !== undefined) return;
    this.ctx.waitUntil(new Promise(resolve => setTimeout(resolve,250)).then(() => {
      const latest = this.rosterRevision;
      this.rosterRevision = undefined;
      const targets=this.rosterAudience;
      this.rosterAudience=undefined;
      this.suiteChanged('roster',latest,targets);
    }));
  }
  // Calendar and Roster receive revision numbers only. The normal authenticated
  // state request applies each reader's publication and role restrictions.
  calendarChanged(revision) { this.suiteChanged('calendar', revision); }
  suiteChanged(app, revision, audience) {
    for (const ws of this.ctx.getWebSockets(app)) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      try {
        const session = ws.deserializeAttachment();
        const current = session.sessionId ? this.lookupSession(session.sessionId,app) : session;
        if (!this.activeSocket(session) || current?.email !== session.email)
          ws.close(1008, 'Session expired');
        else if (audience && !audience.has(session.email) &&
          !['admin','power'].includes(current.role || this.entryRole(session.email,app))) continue;
        else ws.send(JSON.stringify({ type: app, revision }));
      } catch {
        ws.close(1011, 'Connection lost');
      }
    }
  }

  send(message) {
    const data = JSON.stringify(message);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      try {
        if (['calendar','roster'].includes(ws.deserializeAttachment()?.module)) continue;
        if (!this.activeSocket(ws.deserializeAttachment())) ws.close(1008, 'Session expired');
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
    if (ws.deserializeAttachment()?.module==='roster') return rosterSocket(this,ws,raw);
    if (ws.deserializeAttachment()?.module==='calendar') return ws.close(1008,'Read only');
    const session = ws.deserializeAttachment();
    if (
      !this.activeSocket(session) ||
      (session.sessionId && this.lookupSession(session.sessionId)?.email !== session.email)
    )
      return ws.close(1008, 'Session expired');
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
          (Object.hasOwn(splitFields, field) ||
            field === 'name' ||
            field === 'venueId' ||
            uuid(field))) ||
        (uuid(rowId) &&
          (field === 'venueId' ||
            fields.includes(field) ||
            groupFields.includes(field) ||
            Object.hasOwn(offloadFields, field) ||
            Object.hasOwn(exclusionFields, field) ||
            Object.hasOwn(teacherFields, field) ||
            listKeys.some((kind) => Object.hasOwn(placementRoles(kind), field)) ||
            (typeof field === 'string' && /^safety(?:Edit|[0-4])$/.test(field)) ||
            field === 'imp' ||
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
      return s?.lock && s.until > Date.now() && this.activeSocket(s) && same(s.lock, message);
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
    if (this.v2Workspace) next = Math.min(next, nextDraftAlarm(this.sql), nextLordAlarm(this), eveningAlarm(this));
    for (const ws of this.ctx.getWebSockets()) {
      const s = ws.deserializeAttachment();
      if (s?.cells?.lock?.until>Date.now()) next=Math.min(next,s.cells.lock.until);
      if (s?.lock && s.until > Date.now()) next = Math.min(next, s.until);
    }
    if (Number.isFinite(next)) await this.ctx.storage.setAlarm(next);
  }

  async alarm() {
    this.sendLocks();
    refreshCellLocks(this);
    try {
      if (this.v2Workspace && scheduledWake(this.ctx.storage)) {
        const [row] = this.sql.exec("SELECT revision FROM suite_documents WHERE module='roster'");
        this.suiteChanged('roster', row.revision);
      }
      await dispatch(this);
      if (this.v2Workspace) {
        await dispatchLord(this);
        const closed = await eveningSweep(this);
        if (closed) await notifyEvening(this, closed);
        await reviewVenueTemplates(this);
      }
    } finally {
      await this.scheduleExpiry();
    }
  }

  webSocketClose(ws, code, reason) {
    releaseSocket(this,ws);
    const locked = ws.deserializeAttachment()?.lock;
    if (ws.readyState === WebSocket.OPEN) ws.close(code, reason);
    if (locked) this.sendLocks();
  }

  webSocketError(ws) {
    this.webSocketClose(ws, 1011, 'Connection lost');
  }
}
