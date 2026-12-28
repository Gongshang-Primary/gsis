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
    bindings: { GOOGLE_CLIENT_ID: 'local-test', ADMIN_EMAILS: email },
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
  assert.equal((await post('logout', auth)).status, 200);
  assert.equal((await post('login', cookie, jwt)).status, 403);
  assert.equal((await get('/api/state', auth)).status, 401);
  console.log('PASS Worker Google test token, SQLite session, replay and logout');
} finally {
  await mf.dispose();
}
