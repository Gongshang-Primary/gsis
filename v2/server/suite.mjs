import { readRoster, writeRoster } from './suite-roster-storage.mjs';
import { Members } from './members.mjs';
import { Problem } from './classes.mjs';
import { authenticate, loginAction, signIn, schoolStore } from './auth.mjs';
import * as calendar from './suite-calendar.mjs';
import * as venues from './suite-venues.mjs';
import * as roster from './suite-roster.mjs';
import * as equipment from './suite-equipment.mjs';

const apps = {
  calendar,
  venues,
  roster,
  layout: {},
  lord: equipment,
  starlord: equipment,
  overlord: equipment,
};
const openApps = new Set(['layout', 'starlord']);
const schoolApps = new Set(['calendar', 'venues', 'roster', 'lord']);
const guest = { email: '', role: 'user' };
export const isApp = (app) => Object.hasOwn(apps, app);
const json = (body, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const fail = (error, status = 403) => json({ error }, status);
export async function suiteFetch(request, env, app) {
  const url = new URL(request.url),
    prefix = '/' + app + '/',
    file = url.pathname.slice(prefix.length);
  if (url.pathname === '/' + app) return Response.redirect(url.origin + '/v2' + prefix, 302);
  if (file === 'api/login' || file === 'api/logout') return loginAction(request, env, file.slice(4), app);
  const publicView = openApps.has(app);
  if (publicView && file === 'signin' && env.GOOGLE_CLIENT_ID) return signIn(env, app);
  const identity =
    (await authenticate(request, env, app)) ||
    (publicView && ['GET', 'HEAD'].includes(request.method) ? { user: guest } : null);
  if (!identity) {
    if (!file && env.GOOGLE_CLIENT_ID) return signIn(env, app);
    return fail('Sign in with an authorised account.', 401);
  }
  if (file.startsWith('api/')) {
    if (
      request.method === 'POST' &&
      (request.headers.get('Origin') !== url.origin ||
        !request.headers.get('Content-Type')?.startsWith('application/json'))
    )
      return fail('Origin rejected.');
    const headers = new Headers(request.headers);
    headers.set('X-Verified-User', JSON.stringify(identity));
    return schoolStore(env).fetch(new Request(request, { headers }));
  }
  if (!['GET', 'HEAD'].includes(request.method) || !/^([a-z0-9.-]+\.(js|css|svg|json)|landmark)?$/.test(file))
    return fail('Not found', 404);
  url.pathname = '/' + (file || 'suite');
  const asset = await env.ASSETS.fetch(new Request(url, request));
  const response = new Response(asset.body, asset);
  response.headers.set('Cache-Control', 'private, no-store');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set(
    'Content-Security-Policy',
    "default-src 'self'; frame-ancestors 'self'; script-src 'self' https://accounts.google.com/gsi/client; frame-src 'self' https://accounts.google.com; connect-src 'self' https://accounts.google.com https://www.googleapis.com; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; img-src 'self' blob: data:; object-src 'none'; base-uri 'self'",
  );
  return response;
}

export class Suite {
  role(app, email) {
    if (!email) return openApps.has(app) ? 'user' : null;
    return (
      this.members.get(app)?.role(email) ||
      (schoolApps.has(app) && /^[^@\s]+@gsps\.edu\.sg$/.test(email) ? 'user' : null)
    );
  }
  constructor(sql, env) {
    this.sql = sql;
    this.client = env.GOOGLE_CLIENT_ID;
    this.members = new Map(Object.keys(apps).map((app) => [app, new Members(sql, app, env)]));
    sql.exec(
      'CREATE TABLE IF NOT EXISTS suite_documents(module TEXT PRIMARY KEY,revision INTEGER,data TEXT)',
    );
    sql.exec(
      'CREATE TABLE IF NOT EXISTS suite_history(module TEXT,revision INTEGER,actor TEXT,at INTEGER,action TEXT)',
    );
  }
  run(app, action, user, body) {
    const directory = this.members.get(app),
      { role, email } = user;
    if (!directory || this.role(app, email) !== role) throw new Problem('Access changed.', 403);
    if (body && body.expectedActor !== email) throw new Problem('Account changed.', 403);
    if (action === 'members' && body) {
      for (const target of directory.apply(email, body)) {
        this.sql.exec("UPDATE auth_sessions SET email='' WHERE email=? AND instr(id,?)=1", target, app + ':');
      }
      return directory.read();
    }
    const handler = apps[app],
      key = handler === equipment ? 'equipment' : app;
    const [doc] = this.sql.exec('SELECT revision,data FROM suite_documents WHERE module=?', key);
    const revision = doc?.revision || 0,
      previous = app === 'roster' ? readRoster(this.sql) : doc ? JSON.parse(doc.data) : {};
    if (action === 'save' && body) {
      if (
        (!handler.validate && !handler.apply) ||
        (role === 'user' && !['venues', 'lord', 'roster', 'calendar'].includes(app)) ||
        app === 'starlord'
      )
        throw new Problem('Editing is restricted.', 403);
      if (body.revision !== revision)
        throw new Problem('Another user saved changes. Refresh before retrying.', 409);
      let data = body.data;
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Problem('Invalid data.');
      try {
        if (handler.apply) data = handler.apply(data, previous, user, app);
        else handler.validate(data, previous, user, app);
      } catch (err) {
        throw new Problem(err.message);
      }
      if (app === 'roster') writeRoster(this.sql, data);
      const raw = app === 'roster' ? '{}' : JSON.stringify(data);
      if (new TextEncoder().encode(raw).length > 1800000)
        throw new Problem('Module data exceeds storage capacity. Contact an administrator.');
      this.sql.exec('INSERT OR REPLACE INTO suite_documents VALUES (?,?,?)', key, revision + 1, raw);
      this.sql.exec(
        'INSERT INTO suite_history VALUES (?,?,?,?,?)',
        app,
        revision + 1,
        email,
        Date.now(),
        'save',
      );
      return { revision: revision + 1, data: handler.view ? handler.view(data, user, app) : data };
    }
    if (action !== 'state' || body) throw new Problem('Unknown operation.', 404);
    const result = {
      googleClientId: this.client,
      user,
      revision,
      data: handler.view ? handler.view(previous, user, app) : role === 'user' ? {} : previous,
    };
    if (role === 'admin') {
      result.access = directory.read();
      if (app === 'roster' && (role === 'admin' || Object.keys(result.data.onDuty || {}).length))
        result.adminEmails = result.access.members.filter((m) => m.role === 'admin').map((m) => m.email);
      result.history = this.sql
        .exec('SELECT * FROM suite_history WHERE module=? ORDER BY rowid DESC LIMIT 100', app)
        .toArray();
    }
    if (['layout', 'venues', 'calendar'].includes(app) || (app === 'roster' && role !== 'user')) {
      const [snapshot] = this.sql.exec('SELECT data FROM publications ORDER BY rowid DESC LIMIT 1');
      if (snapshot) {
        const p = JSON.parse(snapshot.data);
        if (app === 'roster' && (role === 'admin' || Object.keys(result.data.onDuty || {}).length))
          result.staff = p.teachers
            .filter((t) => t.status === 'Deploy')
            .map((t) => ({ id: t.staffId || t.id, ttbName: t.ttbName }));
        if (['venues', 'layout', 'calendar'].includes(app))
          result.venues = p.venues.map(({ id, unit, name, short }) => ({ id, unit, name, short }));
        if (app === 'layout') {
          const venues = {};
          for (const { id } of result.venues) {
            const entry = p.ip?.venues?.[id];
            if (entry) venues[id] = { form: entry.form, groups: entry.groups, level: entry.level };
          }
          result.plan = { name: p.name, revision: p.revision, venues: result.venues, ip: { venues } };
        }
      }
    }
    return result;
  }
}
export async function suiteRequest(school, request, identity, app, action) {
  const { user, sessionId } = identity;
  try {
    if (request.method !== 'GET' && request.method !== 'POST') return fail('Method not allowed', 405);
    const body = request.method === 'POST' ? await request.json() : null;
    if (
      (request.method === 'POST' && !body) ||
      (sessionId && school.lookupSession(sessionId, app)?.email !== user.email)
    )
      return fail('Session expired.', 401);
    return json(school.ctx.storage.transactionSync(() => school.suite.run(app, action, user, body)));
  } catch (e) {
    return e instanceof Problem ? fail(e.message, e.status) : fail('Unable to process request.', 400);
  }
}
