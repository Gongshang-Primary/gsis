import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Problem } from '../server/classes.mjs';
import { helperReview, helperSend, exchangeHelper } from '../server/calendar-google.mjs';

const id = 'test@group.calendar.google.com';
const origin = 'https://calendar.example.test';
const google = 'https://www.googleapis.com';
const tokenURL = 'https://oauth2.googleapis.com/token';
const scope = 'openid ' + google + '/auth/userinfo.email ' + google + '/auth/calendar.events';
const token = { scope, expires_in: 3600, access_token: 'synthetic-access', refresh_token: 'synthetic-refresh' };
const user = { email: 'helper@example.test', email_verified: true };
const env = () => ({
  CALENDAR_CLIENT_ID: 'test-client',
  CALENDAR_CLIENT_SECRET: 'test-secret',
  CALENDAR_REFRESH_TOKEN: token.refresh_token,
  CALENDAR_HELPER_EMAIL: user.email,
});
const publication = {
  events: [{ id: 'ab-cd', title: 'Test', start: '2027-01-01', end: '2027-01-01' }],
};
const preview = (config) => helperReview(config, publication, 'school', '2027', id);
const page = { accessRole: 'writer', summary: 'Staff', items: [] };
function mock(t, replies) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, ...options });
    const next = replies.shift();
    if (next instanceof Error) throw next;
    if (next instanceof Response) return next;
    return Response.json(next);
  });
  return calls;
}

test('popup exchanges its code for an offline grant only after verifying the Helper', async t => {
  const requests = mock(t, [token, user, { ...token, refresh_token: undefined }, user]);
  assert.equal(await exchangeHelper(env(), 'code', origin), token.refresh_token);
  assert.equal(requests[0].url, tokenURL);
  assert.equal(requests[0].method, 'POST');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(requests[0].body)), {
    grant_type: 'authorization_code', code: 'code', client_id: 'test-client',
    client_secret: 'test-secret', redirect_uri: origin,
  });
  assert.equal(requests[1].url, google + '/oauth2/v3/userinfo');
  assert.equal(requests[1].headers.Authorization, 'Bearer ' + token.access_token);
  await assert.rejects(exchangeHelper(env(), 'code', origin), /offline access/);
  await assert.rejects(exchangeHelper(env(), 'code', 'http://example.test'), /school site/);
  assert.equal(requests.length, 4);
});

test('wrong identity, unverified email and missing or excessive scopes cannot reach Calendar', async t => {
  const calls = mock(t, [
    token, { ...user, email: 'other@example.test' }, token, { ...user, email_verified: false },
    { ...token, scope: 'openid email' }, { ...token, scope: scope + ' profile' },
  ]);
  await assert.rejects(exchangeHelper(env(), 'code', origin), /verified Helper/);
  await assert.rejects(preview(env()), /verified Helper/);
  await assert.rejects(preview(env()), /Reconnect/);
  await assert.rejects(preview(env()), /Reconnect/);
  await assert.rejects(preview({ ...env(), CALENDAR_REFRESH_TOKEN: '' }), /Reconnect/);
  assert.equal(calls.length, 6);
  assert.ok(calls.every(c => c.url === tokenURL || c.url.endsWith('/userinfo')));
});

test('preview paginates in Singapore time and sends only reviewed changes without notifications', async t => {
  const config = env();
  const eventId = 'gsis2s2027abcd';
  const calls = mock(t, [
    token, user, { ...page, nextPageToken: 'next' }, page,
    { id: eventId }, { id: eventId }, new Response(null, { status: 204 }),
  ]);
  const { name, rows } = await preview(config);
  assert.equal(name, 'Staff');
  assert.deepEqual(rows.map(r => r.action), ['Create']);
  assert.equal(new URLSearchParams(calls[0].body).get('grant_type'), 'refresh_token');
  assert.equal(new URL(calls[2].url).searchParams.get('timeMin'), '2027-01-01T00:00:00+08:00');
  assert.equal(new URL(calls[3].url).searchParams.get('pageToken'), 'next');
  const event = rows[0].event;
  const before = { ...event, summary: 'Previous', etag: '"etag"' };
  await helperSend(config, id, rows[0]);
  await helperSend(config, id, { action: 'Update', before, event });
  await helperSend(config, id, { action: 'Remove', before, event: before });
  assert.deepEqual(calls.slice(4).map(c => c.method), ['POST', 'PATCH', 'DELETE']);
  assert.ok(calls.slice(4).every(c => c.url.endsWith('?sendUpdates=none')));
  assert.ok(calls.slice(5).every(c => c.headers['If-Match'] === before.etag));
  assert.ok(calls.every(c => c.redirect === 'manual' && c.credentials === 'omit'));
  assert.equal(JSON.parse(calls[4].body).id, eventId);
  assert.equal(JSON.parse(calls[5].body).extendedProperties, undefined);
  for (const extra of [{ locked: true }, { attendees: [{}] }, { etag: '' }, { extendedProperties: {} }]) {
    await assert.rejects(helperSend(config, id, { action: 'Remove', before: { ...before, ...extra }, event }), /protected/);
  }
  assert.equal(calls.length, 7);
});

test('Helper rejects redirects before processing OAuth or Calendar response bodies', async t => {
  const redirect = () => Response.redirect('https://private.invalid/endpoint', 307);
  const calls = mock(t, [redirect(), token, redirect(), token, user, redirect()]);
  const denied = e => e instanceof Problem && e.status === 502 && !e.message.includes('private');
  await assert.rejects(exchangeHelper(env(), 'code', origin), denied);
  await assert.rejects(exchangeHelper(env(), 'code', origin), denied);
  await assert.rejects(preview(env()), denied);
  assert.equal(calls.length, 6);
  assert.ok(calls.every(c => c.redirect === 'manual' && c.credentials === 'omit'));
});

test('invalid previews and provider failures stop safely without exposing response data', async t => {
  const config = env();
  const calls = mock(t, [
    token, user, { ...page, accessRole: 'reader' }, { ...page, items: [{ id: 'x' }] },
    new Response('private', { status: 412 }), token, user, new Error('private'),
  ]);
  await assert.rejects(preview(config), /write access/);
  await assert.rejects(preview(config), /incomplete/);
  await assert.rejects(preview(config), e => e instanceof Problem && e.status === 409 && !e.message.includes('private'));
  await assert.rejects(preview(config), e => e instanceof Problem && e.status === 502 && !e.message.includes('private'));
  assert.equal(calls.filter(c => c.url === tokenURL).length, 2);
});

test('token cache is isolated per grant and invalidated when the configured account changes', async t => {
  const config = env();
  const calls = mock(t, [token, user, page, token, user, page, token, user]);
  await preview(config);
  await preview({ ...config });
  config.CALENDAR_HELPER_EMAIL = 'changed@example.test';
  await assert.rejects(preview(config), /verified Helper/);
  assert.equal(calls.filter(c => c.url === tokenURL).length, 3);
});
