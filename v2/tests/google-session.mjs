import { convertV4MiniflareOptions, Miniflare, Response } from 'miniflare';
import { SignJWT, generateKeyPair, exportJWK } from 'jose';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { privateKey, publicKey } = await generateKeyPair('RS256');
const jwk = await exportJWK(publicKey);
const origin = 'https://gsis.example.invalid',
  admin = 'test@gsps.edu.sg',
  staff = 'sample.person@gsps.edu.sg';
// Use workerd's real fetch with a local transport. Node mocks alone cannot validate Worker options.
const graphRequests = [];
let helperExchanges = 0;
const templates = JSON.parse(readFileSync(new URL('../server/wa-templates.json', import.meta.url)));
const mf = new Miniflare(
  convertV4MiniflareOptions({
    modules: true,
    script: readFileSync(process.env.TEST_WORKER || '.wrangler/build/index.js', 'utf8'),
    compatibilityDate: '2026-06-01',
    bindings: {
      GOOGLE_CLIENT_ID: 'local-test',
      CALENDAR_CLIENT_ID: 'helper-only',
      CALENDAR_CLIENT_SECRET: 'synthetic-helper-secret',
      CALENDAR_HELPER_EMAIL: staff,
      ADMIN_EMAILS: admin + ',second@gsps.edu.sg',
      WHATSAPP_ACCESS_TOKEN: 'synthetic-token',
    },
    durableObjects: { SCHOOL: { className: 'School', useSQLite: true } },
    d1Databases: ['EQUIPMENT'],
    serviceBindings: { ASSETS: (request) => new Response(new URL(request.url).pathname) },
    outboundService: (request) => {
      if (request.url === 'https://oauth2.googleapis.com/token') {
        helperExchanges++;
        if (helperExchanges === 1) return Response.redirect('https://unexpected.invalid/', 307);
        return Response.json({
          access_token: 'synthetic-access', refresh_token: 'synthetic-refresh',
          scope: 'openid email https://www.googleapis.com/auth/calendar.events',
        });
      }
      if (request.url === 'https://www.googleapis.com/oauth2/v3/userinfo')
        return Response.json({ email: staff, email_verified: true });
      if (request.url !== 'https://www.googleapis.com/oauth2/v3/certs') {
        const url = new URL(request.url);
        graphRequests.push([request.method, url.origin, url.pathname.split('/').pop()]);
        assert.equal(url.origin, 'https://graph.facebook.com');
        assert.equal(request.headers.get('authorization'), 'Bearer synthetic-token');
        if (url.pathname.endsWith('/1330932803442822')) {
          return Response.json({
            id: '1330932803442822',
            display_phone_number: '+65 9783 6300',
            status: 'CONNECTED',
            code_verification_status: 'VERIFIED',
          });
        }
        if (url.pathname.endsWith('/message_templates')) return Response.json({ data: templates });
        if (url.pathname.endsWith('/messages'))
          return Response.redirect('https://unexpected.invalid/', 307);
        assert.fail('Unexpected outbound request');
      }
      return Response.json({ keys: [{ ...jwk, kid: 'test' }] });
    },
  }),
);

const get = (path, cookie = '') =>
  mf.dispatchFetch(origin + path, { headers: { cookie }, redirect: 'manual' });
const post = (path, cookie, data = {}, source = origin) =>
  mf.dispatchFetch(origin + path, {
    method: 'POST',
    headers: { cookie, origin: source, 'content-type': 'application/json' },
    body: JSON.stringify(data),
  });
const cookieOf = (r) => r.headers.get('set-cookie').split(';')[0];
const state = async (path, cookie, expected = 200) => {
  const r = await get(path, cookie);
  const text = await r.text();
  assert.equal(r.status, expected, path + ' ' + text.slice(0, 100));
  return JSON.parse(text);
};
const deploy = '/deploy/api/state',
  contacts = '/contacts/api/bootstrap',
  home = '/v2/api/session';
const apps = ['roster', 'calendar', 'venues', 'lord', 'overlord', 'starlord', 'layout'];
const route = (app) => '/v2/' + app + '/api/state' + (app === 'starlord' ? '?manage=1' : '');
const all = [deploy, contacts, ...apps.map(route)];
async function challenge(path, email) {
  const page = await get(path);
  const cookie = cookieOf(page);
  const html = await page.text();
  const nonce = html.match(/nonce:'([a-f0-9]+)'/)[1];
  const endpoint = html.match(/fetch\('([^']+api\/login)'/)[1];
  const credential = await new SignJWT({
    iss: 'https://accounts.google.com',
    sub: 'sample',
    aud: 'local-test',
    email,
    email_verified: true,
    hd: 'gsps.edu.sg',
    nonce,
  })
    .setIssuedAt()
    .setExpirationTime('5m')
    .setProtectedHeader({ alg: 'RS256', kid: 'test' })
    .sign(privateKey);
  return { cookie, html, credential, endpoint };
}
async function signIn(path, email, previous = '', status = 200) {
  const { cookie, credential, endpoint } = await challenge(path, email);
  const result = await post(endpoint, [cookie, previous].filter(Boolean).join('; '), { credential });
  assert.equal(result.status, status, await result.text());
  if (status === 200) {
    assert.match(
      result.headers.get('set-cookie'),
      /^__Host-gsis_school_v2=.*; Path=\/; Max-Age=28800; Secure; HttpOnly; SameSite=Lax/,
    );
    return cookieOf(result);
  }
}
async function change(userCookie, module, operation, role) {
  const path = module === 'deploy' ? deploy : module === 'contacts' ? contacts : route(module);
  const revision = (await state(path, userCookie)).access.revision;
  const endpoint =
    module === 'deploy'
      ? '/deploy/api/users'
      : module === 'contacts'
        ? '/contacts/api/users'
        : '/v2/' + module + '/api/members';
  const result = await post(endpoint, userCookie, {
    revision,
    expectedActor: admin,
    operation,
    emails: staff,
    role,
  });
  assert.equal(result.status, 200, await result.text());
}
async function deploySocket(cookie) {
  const result = await mf.dispatchFetch(origin + '/deploy/api/live?clientId=' + crypto.randomUUID(), {
    headers: { cookie, origin, Upgrade: 'websocket' },
  });
  assert.equal(result.status, 101);
  const socket = result.webSocket;
  socket.accept();
  const revoked = new Promise((resolve) =>
    socket.addEventListener('message', (event) => {
      if (JSON.parse(event.data).type === 'signedOut') resolve();
    }),
  );
  return async () => {
    let timer;
    try {
      await Promise.race([
        revoked,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error('Session socket stayed open')), 3000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      socket.close();
    }
  };
}
try {
  for (const path of [
    '/deploy/landmark',
    '/deploy/campus-model.js',
    '/deploy/classroom.svg',
    '/deploy/layout-excel-template.json',
    ...all.filter((p) => p !== route('layout')),
  ]) {
    assert.equal((await get(path)).status, 401, path);
  }
  assert.equal(await (await get('/')).text(), '/home');
  assert.equal(await (await get('/v2/')).text(), '/home');
  assert.equal(await (await get('/v2/home.js')).text(), '/home.js');
  assert.equal(await (await get('/v2/gsps-calendar-logo.png')).text(), '/gsps-calendar-logo.png');
  assert.deepEqual(await state(home), { enabled: true, email: '' });
  assert.equal((await state(route('layout'))).user.email, '');
  // A sign-in started at LORD still creates the same school-wide V2 session.
  const lordPath = '/v2/lord/';
  const lordLogin = await challenge(lordPath, staff);
  assert.equal(lordLogin.endpoint, lordPath + 'api/login');
  assert.match(lordLogin.html, /Gongshang teachers/);
  assert.doesNotMatch(lordLogin.html, /<a href="\/v2\/">Staff workspace<\/a>/);
  assert.equal(await (await get(lordPath + 'adhoc')).text(), '/lord-adhoc');
  const lordUser = await signIn(lordPath, staff);
  assert.equal(await (await get(lordPath, lordUser)).text(), '/suite');
  assert.equal((await state(home, lordUser)).email, staff);
  assert.equal((await state(contacts, lordUser)).user.email, staff);
  assert.equal((await state(route('lord'), lordUser)).user.role, 'user');
  await state(route('overlord'), lordUser, 401);
  assert.equal((await post('/v2/api/logout', lordUser, {})).status, 200);
  await state(route('lord'), lordUser, 401);
  const manual = '/v2/manual/';
  const guideFiles = ['guide.js', 'guide.css', 'chapters.js', 'image-set.js', 'pictures.js',
    'operations.js', 'school.js', 'images/example.webp'];
  assert.equal((await get('/v2/manual')).headers.get('location'), origin + manual);
  const manualLogin = await challenge(manual, staff);
  assert.equal(manualLogin.endpoint, '/v2/api/login');
  assert.match(manualLogin.html, /location.replace\('\/v2\/manual\/'\+location.hash\)/);
  for (const file of guideFiles) assert.equal((await get(manual + file)).status, 401);
  assert.equal((await post(manual, '')).status, 405);
  const start = await challenge('/v2/signin', admin);
  assert.equal(start.endpoint, '/v2/api/login');
  assert.equal((await post('/deploy/api/login', start.cookie, { credential: start.credential })).status, 403);
  assert.equal(
    (await post(start.endpoint, start.cookie, { credential: start.credential }, 'https://elsewhere.invalid'))
      .status,
    403,
  );
  const login = await post(start.endpoint, start.cookie, { credential: start.credential });
  assert.equal(login.status, 200, await login.text());
  const auth = cookieOf(login);
  const check = await post('/v2/roster/api/whatsapp', auth, {
    expectedActor: admin,
    operation: 'checkConnection',
  });
  assert.equal(check.status, 200);
  const checked = await check.json();
  assert.equal(checked.connection.problem, '');
  assert.ok(checked.updatedAt);
  assert.equal(checked.enabled, false);
  assert.deepEqual(graphRequests, [
    ['GET', 'https://graph.facebook.com', '1330932803442822'],
    ['GET', 'https://graph.facebook.com', 'message_templates'],
  ]);
  const test = await post('/v2/roster/api/whatsapp', auth, {
    expectedActor: admin,
    operation: 'test',
    requestId: crypto.randomUUID(),
    updatedAt: checked.updatedAt,
    mobile: '80000000',
    name: 'hello_world',
    language: 'en_US',
    fields: {},
  });
  assert.equal(test.status, 200);
  assert.equal((await test.json()).status, 'uncertain');
  assert.deepEqual(graphRequests.slice(2), [['POST', 'https://graph.facebook.com', 'messages']]);
  assert.equal((await post(start.endpoint, start.cookie, { credential: start.credential })).status, 403);
  assert.equal((await state(home, auth)).email, admin);
  assert.equal((await get('/v2/signin', auth)).headers.get('location'), origin + '/v2/');
  for (const path of all) {
    const result = await state(path, auth);
    assert.equal(result.user.email, admin, path);
    assert.equal(result.user.role, 'admin', path);
    assert.ok(result.access, path);
  }
  for (const legacyName of ['__Host-gsis_v2', '__Host-gsis_contacts', '__Host-gsis_roster']) {
    await state(deploy, auth.replace('__Host-gsis_school_v2', legacyName), 401);
  }
  for (const module of ['deploy', 'contacts', ...apps]) {
    assert.deepEqual(await state(home + '?module=' + module, auth), {
      enabled: true,
      email: admin,
      role: 'admin',
    });
  }
  await state(home + '?module=unknown', auth, 404);
  const board = '/v2/starlord/';
  assert.equal(await (await get(board, auth)).text(), '/starlord');
  assert.equal(await (await get(board + '?manage=1', auth)).text(), '/suite');
  assert.equal((await get(board + 'signin', auth)).headers.get('location'), origin + board + '?manage=1');
  assert.match(
    (await challenge(board + 'signin', admin)).html,
    /location\.replace\('\/v2\/starlord\/\?manage=1'\)/,
  );
  for (const path of [board + 'api/state', board + 'api/board', board + 'api/board?manage=1']) {
    const result = await state(path, auth);
    assert.equal(result.access, undefined);
    assert.doesNotMatch(JSON.stringify(result), /@gsps|membership_history|admin/);
  }
  assert.equal((await post(board + 'api/members', auth, {})).status, 401);
  assert.equal((await post('/v2/api/logout', auth, {}, 'https://elsewhere.invalid')).status, 403);
  assert.equal((await state(home, auth)).email, admin);
  await signIn('/v2/signin', 'other@example.org', '', 403);
  const ordinary = await signIn('/contacts/', staff);
  // Standard staff read the complete manual even without Deploy or OVERLORD membership.
  for (const file of ['', ...guideFiles]) {
    const guide = await get(manual + file, ordinary);
    assert.equal(guide.status, 200);
    assert.equal(await guide.text(), '/manual/' + file);
    assert.match(guide.headers.get('cache-control'), /private, no-store/);
    assert.match(guide.headers.get('x-robots-tag'), /noindex/);
  }
  for (const alias of ['/manual/', '/deploy/manual', '/deploy/manual/guide.js',
    '/deploy/%6danual/guide.js', '/deploy/manual%2Fguide.js', '/deploy//manual/',
    '/v2/%6danual/guide.js', '/v2/layout/manual/chapters.js', '/v2/layout/manual%2Fguide.js',
    '/v2/starlord/manual/images/example.webp']) {
    assert.equal((await get(alias, auth)).status, 404, alias);
    assert.equal((await get(alias)).status, 404, alias);
  }
  const helperState = await state(route('calendar'), ordinary);
  assert.equal(helperState.googleClientId, 'local-test');
  assert.equal(helperState.helperSetup, true);
  assert.equal(helperState.helperClientId, 'helper-only');
  const connectHelper = () => mf.dispatchFetch(origin + '/v2/calendar/api/helper', {
    method: 'POST',
    headers: { cookie: ordinary, origin, 'content-type': 'application/json', 'x-requested-with': 'XMLHttpRequest' },
    body: JSON.stringify({ expectedActor: staff, operation: 'connect', code: 'synthetic' }),
  });
  const redirected = await connectHelper();
  assert.equal(redirected.status, 502);
  assert.equal(helperExchanges, 1);
  assert.doesNotMatch(await redirected.text(), /unexpected|synthetic/);
  assert.deepEqual(await (await connectHelper()).json(), { connected: true });
  assert.equal(helperExchanges, 2);
  assert.doesNotMatch(JSON.stringify(helperState), /synthetic-helper-secret/);
  assert.equal((await state(route('calendar'), auth)).helperClientId, undefined);
  assert.equal((await state(route('roster'), ordinary)).helperClientId, undefined);
  assert.match(await (await get('/deploy/', ordinary)).text(), /does not have access/);
  for (const path of [contacts, ...['roster', 'calendar', 'venues', 'lord'].map(route)]) {
    const result = await state(path, ordinary);
    assert.equal(result.user.role, 'user');
    assert.equal(result.access, undefined);
    assert.equal(result.plans, undefined);
  }
  for (const path of [deploy, route('overlord'), route('starlord')]) await state(path, ordinary, 401);
  await signIn('/deploy/', staff, '', 403);
  await change(auth, 'deploy', 'add', 'user');
  const reader = await signIn('/deploy/', staff);
  const assigned = await state(deploy, reader);
  assert.equal(assigned.user.role, 'user');
  assert.deepEqual(assigned.access, (await state(deploy, auth)).access);
  assert.equal(assigned.googleClientId, undefined);
  assert.equal((await post('/deploy/api/users', reader, {
    expectedActor: staff, emails: staff, operation: 'change', role: 'admin', revision: assigned.access.revision,
  })).status, 403);
  assert.equal((await post('/deploy/api/create', reader, { expectedActor: staff, name: 'Blocked' })).status, 403);
  const denied = await mf.dispatchFetch(origin + '/deploy/api/live?clientId=' + crypto.randomUUID(), {
    headers: { cookie: reader, origin, Upgrade: 'websocket' },
  });
  assert.equal(denied.status, 403);
  await change(auth, 'deploy', 'change', 'power');
  await state(deploy, reader, 401);
  await state(deploy, ordinary, 401);
  assert.match(await (await get('/deploy/', ordinary)).text(), /access changed/);
  const power = await signIn('/v2/roster/', staff, ordinary);
  await state(contacts, ordinary, 401);
  const p = await state(deploy, power);
  assert.equal(p.user.role, 'power');
  assert.deepEqual(p.access, (await state(deploy, auth)).access);
  assert.equal(p.googleClientId, undefined);
  assert.equal((await post('/deploy/api/users', power, {
    expectedActor: staff, emails: staff, operation: 'change', role: 'admin', revision: p.access.revision,
  })).status, 403);
  assert.equal((await state(contacts, power)).user.role, 'user');
  await change(auth, 'roster', 'add', 'admin');
  await state(route('roster'), power, 401);
  assert.deepEqual(await state(home + '?module=roster', power), { enabled: true, email: '', role: '' });
  assert.deepEqual(await state(home + '?module=calendar', power), {
    enabled: true,
    email: staff,
    role: 'user',
  });
  assert.equal((await state(route('calendar'), power)).user.role, 'user');
  await change(auth, 'roster', 'remove', 'admin');
  await state(route('roster'), power, 401);
  const powerSocket = await deploySocket(power);
  await change(auth, 'deploy', 'change', 'user');
  await powerSocket();
  assert.equal((await post('/deploy/api/create', power, { expectedActor: staff, name: 'Stale' })).status, 401);
  await change(auth, 'deploy', 'remove', 'user');
  await state(deploy, power, 401);
  await signIn('/deploy/', staff, '', 403);
  assert.equal((await state(contacts, power)).user.role, 'user');
  assert.equal((await post('/contacts/api/logout', power)).status, 200);
  await state(contacts, power, 401);
  assert.equal((await get(manual + 'chapters.js', power)).status, 401);
  await state(route('calendar'), power, 401);
  assert.equal((await state(home, power)).email, '');
  const alternate = await signIn('/deploy/', admin);
  assert.equal((await state(contacts, alternate)).user.role, 'admin');
  const logoutSocket = await deploySocket(alternate);
  assert.equal((await post('/v2/venues/api/logout', alternate)).status, 200);
  await logoutSocket();
  await state(deploy, alternate, 401);
  assert.equal((await state(home, auth)).email, admin);
  assert.equal((await post('/v2/api/logout', auth)).status, 200);
  assert.equal((await post(start.endpoint, start.cookie, { credential: start.credential })).status, 403);
  for (const path of all.filter((p) => p !== route('layout'))) await state(path, auth, 401);
  assert.equal((await state(route('layout'), auth)).user.email, '');
  console.log(
    'PASS Shared school sign in, nine independent modules, kiosk privacy, challenge replay, permission changes and logout',
  );
} finally {
  await mf.dispose();
}
