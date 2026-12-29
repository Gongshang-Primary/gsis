import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { authenticate, loginAction, signIn } from './auth.mjs';

test('Google login, private session, replay rejection, origin and logout', async (t) => {
  const sessions = new Map(),
    used = new Set();
  const env = {
    GOOGLE_CLIENT_ID: 'school.apps.googleusercontent.com',
    ADMIN_EMAILS: 'admin@gsps.edu.sg',
    KP_EMAILS: 'kp@gsps.edu.sg',
    SCHOOL: {
      getByName: () => ({
        entryRole: (email) => (email === 'admin@gsps.edu.sg' ? 'admin' : null),
        createSession(id, email, challenge, exp) {
          if (used.has(challenge)) return false;
          used.add(challenge);
          sessions.set(id, { email, exp, role: 'admin' });
          return true;
        },
        lookupSession: (id) => sessions.get(id),
        endSession: (id) => sessions.delete(id),
      }),
    },
  };
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.equal(String(url), 'https://www.googleapis.com/oauth2/v3/certs');
    return Response.json({ keys: [{ ...jwk, kid: 'school' }] });
  });
  const doc = await signIn(env);
  const cookie = doc.headers.get('set-cookie').split(';')[0];
  const nonce = (await doc.text()).match(/nonce:'([a-f0-9]+)'/)[1];
  const origin = 'https://gsis.gsps.edu.sg';
  const request = (cookie, credential, source = origin) =>
    new Request(origin + '/deploy/api/login', {
      method: 'POST',
      headers: { Origin: source, Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential }),
    });
  async function login(claims = {}, key = privateKey, source = origin) {
    const token = await new SignJWT({
      iss: 'https://accounts.google.com',
      aud: env.GOOGLE_CLIENT_ID,
      exp: Math.floor(Date.now() / 1000) + 600,
      sub: '123',
      email: env.ADMIN_EMAILS,
      email_verified: true,
      hd: 'gsps.edu.sg',
      nonce,
      ...claims,
    })
      .setIssuedAt()
      .setProtectedHeader({ alg: 'RS256', kid: 'school' })
      .sign(key);
    return loginAction(request(cookie, token, source), env, 'login');
  }
  for (const claims of [
    { email: 'other@gsps.edu.sg' },
    { aud: 'wrong' },
    { iss: 'other' },
    { exp: 1 },
    { email_verified: false },
    { hd: 'other' },
    { nonce: 'wrong' },
  ])
    assert.equal((await login(claims)).status, 403);
  const other = await generateKeyPair('RS256');
  assert.equal((await login({}, other.privateKey)).status, 403);
  assert.equal((await login({}, privateKey, 'https://other.test')).status, 403);
  assert.equal(sessions.size, 0);
  const response = await login();
  assert.equal(response.status, 200);
  assert.equal((await login()).status, 403);
  const set = response.headers.getSetCookie()[0];
  assert.match(set, /Secure; HttpOnly; SameSite=Lax/);
  const req = request(set.split(';')[0]);
  const identity = await authenticate(req, env);
  assert.equal(identity.user.role, 'admin');
  const active = sessions.get(identity.sessionId);
  sessions.set(identity.sessionId, { ...active, exp: Math.floor(Date.now() / 1000) });
  assert.equal(await authenticate(req, env), null);
  sessions.set(identity.sessionId, { ...active, role: null });
  assert.equal(await authenticate(req, env), null);
  sessions.set(identity.sessionId, active);
  assert.equal((await loginAction(req, env, 'logout')).status, 200);
  assert.equal(await authenticate(req, env), null);
});
