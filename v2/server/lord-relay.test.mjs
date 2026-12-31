import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, SignJWT } from 'jose';
import { lordRelayRequest } from './lord-relay.mjs';

test('LORD only accepts the designated Apps Script and verified school mailbox', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const env = {
    LORD_SCRIPT_AUDIENCE: 'relay',
    LORD_SCRIPT_EMAIL: 'fixture@gsps.edu.sg',
    EQUIPMENT: {},
    GOOGLE_CLIENT_ID: 'web',
  };
  const sign = (claims = {}) =>
    new SignJWT({
      email: env.LORD_SCRIPT_EMAIL,
      email_verified: true,
      sub: 'fixture',
      aud: 'relay',
      iss: 'https://accounts.google.com',
      ...claims,
    })
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(privateKey);
  let calls = 0;
  const invoke = async (token, body = '{"op":"claim"}', config = env) =>
    lordRelayRequest(
      new Request('https://example.invalid', {
        method: 'POST',
        body,
        headers: { Authorization: 'Bearer ' + token },
      }),
      config,
      async (db, arg) => {
        calls++;
        assert.equal(db, env.EQUIPMENT);
        assert.equal(arg.op, 'claim');
        return { job: null };
      },
      publicKey,
    );
  const valid = await sign();
  assert.equal((await invoke(valid, undefined, {})).status, 404);
  for (const key of ['GOOGLE_CLIENT_ID','CALENDAR_CLIENT_ID','ROSTER_MAIL_AUDIENCE'])
    assert.equal((await invoke(valid, undefined, { ...env, [key]: 'relay' })).status, 404);
  assert.equal((await invoke('invalid')).status, 401);
  assert.equal((await invoke(await sign({ aud: 'web' }))).status, 401);
  assert.equal((await invoke(await sign({ email_verified: false }))).status, 403);
  assert.equal((await invoke(await sign({ email: 'other@gsps.edu.sg' }))).status, 403);
  assert.equal((await invoke(valid, '{}')).status, 400);
  assert.equal(calls, 0);
  const result = await invoke(valid);
  assert.equal(result.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(await result.json(), { job: null });
  assert.equal(calls, 1);
});
