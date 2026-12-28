import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { authenticate } from './auth.mjs';

test('Access verification requires the trusted key, audience, issuer, expiry and an assigned role', async (t) => {
  const env = {
    ACCESS_ISSUER: 'https://example-test.cloudflareaccess.com',
    ACCESS_AUD: 'test-application',
    ADMIN_EMAILS: 'admin@example.test',
    KP_EMAILS: 'kp@example.test',
  };
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.equal(String(url), env.ACCESS_ISSUER + '/cdn-cgi/access/certs');
    return Response.json({ keys: [jwk] });
  });

  async function verify(claims, key = privateKey) {
    const assertion = await new SignJWT({
      iss: env.ACCESS_ISSUER,
      aud: env.ACCESS_AUD,
      exp: Math.floor(Date.now() / 1000) + 600,
      email: env.KP_EMAILS,
      ...claims,
    })
      .setProtectedHeader({ alg: 'RS256' })
      .sign(key);
    const request = new Request('https://example.test/deploy', {
      headers: {
        'Cf-Access-Jwt-Assertion': assertion,
        'Cf-Access-Authenticated-User-Email': env.ADMIN_EMAILS,
      },
    });
    return authenticate(request, env);
  }

  assert.equal((await verify({})).user.role, 'kp');
  assert.equal((await verify({ email: env.ADMIN_EMAILS })).user.role, 'admin');
  for (const invalid of [{ email: 'other@example.test' }, { iss: 'other' }, { aud: 'other' }, { exp: 1 }]) {
    assert.equal(await verify(invalid), null);
  }
  const other = await generateKeyPair('RS256');
  assert.equal(await verify({}, other.privateKey), null);
});
