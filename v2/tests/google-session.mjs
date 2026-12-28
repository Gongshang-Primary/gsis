import { convertV4MiniflareOptions, Miniflare, Response } from 'miniflare';
import { SignJWT, generateKeyPair, exportJWK } from 'jose';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const { privateKey, publicKey } = await generateKeyPair('RS256');
const jwk = await exportJWK(publicKey);
const origin = 'https://gsis.example.invalid',
  email = 'test@gsps.edu.sg';
const mf = new Miniflare(
  convertV4MiniflareOptions({
    modules: true,
    script: readFileSync('.wrangler/build/index.js', 'utf8'),
    compatibilityDate: '2026-06-01',
    bindings: { GOOGLE_CLIENT_ID: 'local-test', ADMIN_EMAILS: email + ',second@gsps.edu.sg' },
    durableObjects: { SCHOOL: { className: 'School', useSQLite: true } },
    outboundService: (request) => {
      assert.equal(request.url, 'https://www.googleapis.com/oauth2/v3/certs');
      return Response.json({ keys: [{ ...jwk, kid: 'test' }] });
    },
  }),
);
try {
  const get = (path, cookie = '') => mf.dispatchFetch(origin + '/deploy' + path, { headers: { cookie } });
  const post = (action, cookie, credential) =>
    mf.dispatchFetch(origin + '/deploy/api/' + action, {
      method: 'POST',
      headers: { cookie, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ credential }),
    });
  for (const route of [
    '/landmark',
    '/campus-model.js',
    '/classroom.svg',
    '/layout-excel-template.json',
    '/api/state',
  ]) {
    assert.equal((await get(route)).status, 401, route);
  }
  const page = await get('/');
  const cookie = page.headers.get('set-cookie').split(';')[0];
  const nonce = (await page.text()).match(/nonce:'([a-f0-9]+)'/)[1];
  const jwt = await new SignJWT({
    iss: 'https://accounts.google.com',
    sub: 'user',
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
  const login = await post('login', cookie, jwt);
  assert.equal(login.status, 200, await login.text());
  const auth = login.headers.get('set-cookie').split(';')[0];
  assert.equal((await post('login', cookie, jwt)).status, 403);
  assert.equal((await (await get('/api/state', auth)).json()).user.email, email);
  const change = async (operation, role, emails) => {
    const revision = (await (await get('/api/state', auth)).json()).access.revision;
    const result = await mf.dispatchFetch(origin + '/deploy/api/users', {
      method: 'POST',
      headers: { cookie: auth, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ expectedActor: email, operation, role, emails, revision }),
    });
    assert.equal(result.status, 200, await result.text());
  };
  const address = 'sample.person@gsps.edu.sg';
  async function signAs(contacts = false) {
    const doc = contacts ? await mf.dispatchFetch(origin + '/contacts/') : await get('/');
    const challenge = doc.headers.get('set-cookie').split(';')[0];
    const nonce = (await doc.text()).match(/nonce:'([a-f0-9]+)'/)[1];
    const token = await new SignJWT({
      iss: 'https://accounts.google.com',
      sub: 'sample',
      aud: 'local-test',
      email: address,
      email_verified: true,
      hd: 'gsps.edu.sg',
      nonce,
    })
      .setIssuedAt()
      .setExpirationTime('5m')
      .setProtectedHeader({ alg: 'RS256', kid: 'test' })
      .sign(privateKey);
    if (contacts)
      return mf.dispatchFetch(origin + '/contacts/api/login', {
        method: 'POST',
        headers: { cookie: challenge, origin, 'content-type': 'application/json' },
        body: JSON.stringify({ credential: token }),
      });
    return post('login', challenge, token);
  }
  const loginContacts = await signAs(true);
  assert.equal(loginContacts.status, 200);
  const contactCookie = loginContacts.headers.get('set-cookie').split(';')[0];
  const contacts = () =>
    mf.dispatchFetch(origin + '/contacts/api/bootstrap', { headers: { cookie: contactCookie } });
  const directory = await (await contacts()).json();
  assert.equal(directory.user.role, 'user');
  assert.equal(directory.access, undefined);
  assert.equal(directory.plans, undefined);
  assert.equal((await get('/api/state', contactCookie)).status, 401);
  assert.equal(
    (await mf.dispatchFetch(origin + '/contacts/api/bootstrap', { headers: { cookie: auth } })).status,
    401,
  );
  assert.equal((await signAs()).status, 403);
  await change('add', 'user', address);
  assert.equal((await signAs()).status, 403);
  await change('change', 'power', address);
  const loginPower = await signAs();
  assert.equal(loginPower.status, 200);
  const powerCookie = loginPower.headers.get('set-cookie').split(';')[0];
  const powerState = await (await get('/api/state', powerCookie)).json();
  assert.equal(powerState.user.role, 'power');
  assert.equal(powerState.access, undefined);
  await change('remove', 'power', address);
  assert.equal((await get('/api/state', powerCookie)).status, 401);
  assert.equal((await signAs()).status, 403);
  assert.equal((await contacts()).status, 200);
  const logout = await mf.dispatchFetch(origin + '/contacts/api/logout', {
    method: 'POST',
    headers: { cookie: contactCookie, origin, 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(logout.status, 200);
  assert.equal((await contacts()).status, 401);
  assert.equal((await post('logout', auth)).status, 200);
  assert.equal((await post('login', cookie, jwt)).status, 403);
  assert.equal((await get('/api/state', auth)).status, 401);
  console.log('PASS Worker Google test token, SQLite session, replay and logout');
} finally {
  await mf.dispose();
}
