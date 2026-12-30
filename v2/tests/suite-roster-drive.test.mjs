import assert from 'node:assert/strict';
import test from 'node:test';
import {
  connectDrive,
  hasDrive,
  disconnectDrive,
  uploadPrivate,
  setupRosterFolder,
  uploadRosterReport,
} from '../public/suite-drive.js';
import { validate } from '../server/suite-roster.mjs';
const email = 'synthetic@gsps.edu.sg';
const user = { email, role: 'admin' };
const record = { id: 'roster.example', name: 'Evidence.txt', text: 'Examples only. 1P · P1 · 李\n' };
const scope = 'https://www.googleapis.com/auth/drive.file';
function fake(t) {
  const state = {
    account: email,
    scope,
    posts: 0,
    ids: 0,
    files: [],
    saved: new Map(),
    storage: new Map(),
  };
  const response = (data, code = 200) => new Response(JSON.stringify(data), { status: code });
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
    disconnectDrive();
    delete globalThis.google;
    delete globalThis.sessionStorage;
  });
  globalThis.google = {
    accounts: {
      oauth2: {
        initTokenClient: (opts) => ({
          requestAccessToken: () => {
            assert.equal(opts.scope, scope);
            assert.equal(opts.include_granted_scopes, false);
            opts.callback({ access_token: 'synthetic-test-value', scope: state.scope, expires_in: 3600 });
          },
        }),
      },
    },
  };
  globalThis.sessionStorage = {
    getItem: (k) => state.storage.get(k),
    setItem: (k, v) => state.storage.set(k, v),
    removeItem: (k) => state.storage.delete(k),
  };
  globalThis.fetch = async (url, options) => {
    const { origin, pathname, searchParams } = new URL(url);
    assert.equal(origin, 'https://www.googleapis.com');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.headers.Authorization, 'Bearer synthetic-test-value');
    if (state.failure) return response({}, state.failure);
    if (pathname === '/drive/v3/about') return response({ user: { emailAddress: state.account } });
    if (pathname === '/drive/v3/files' && options.method === 'POST') {
      const attrs = JSON.parse(options.body);
      assert.equal(attrs.mimeType, 'application/vnd.google-apps.folder');
      assert.ok(!state.folder);
      state.folder = {
        ...attrs,
        capabilities: { canAddChildren: true },
        permissions: [{ type: 'user', emailAddress: email, role: 'owner' }],
      };
      return response(state.folder);
    }
    if (pathname === '/drive/v3/files' && searchParams.get('q').includes('gsisRosterPublished'))
      return response({ files: state.folder ? [state.folder] : [] });
    if (state.folder && pathname === '/drive/v3/files/' + state.folder.id + '/permissions') {
      const attrs = JSON.parse(options.body);
      assert.equal(searchParams.get('sendNotificationEmail'), 'false');
      assert.ok(
        attrs.type === 'domain'
          ? attrs.allowFileDiscovery === false && attrs.role === 'reader' && attrs.domain === 'gsps.edu.sg'
          : attrs.type === 'user' && attrs.role === 'writer',
      );
      state.folder.permissions.push(attrs);
      return response({ id: 'test_permission' });
    }
    if (state.folder && pathname === '/drive/v3/files/' + state.folder.id) return response(state.folder);
    if (pathname === '/drive/v3/files')
      return response({ files: state.files, incompleteSearch: state.partial || false });
    if (pathname === '/drive/v3/files/generateIds')
      return response({ ids: ['reservation_' + ++state.ids] });
    if (pathname === '/upload/drive/v3/files') {
      state.posts++;
      assert.equal(options.method, 'POST');
      assert.equal(searchParams.get('uploadType'), 'multipart');
      const body = await options.body.text();
      const metadata = JSON.parse(body.split('\r\n')[3]);
      if (state.folder) assert.deepEqual(metadata.parents, [state.folder.id]);
      else assert.deepEqual(Object.keys(metadata), ['id', 'name', 'mimeType', 'appProperties']);
      const id = metadata.id;
      if (state.saved.has(id)) return response({}, 409);
      const text = body.split('\r\n\r\n')[2].split('\r\n--')[0];
      const data = new TextEncoder().encode(text);
      const sha256Checksum = Buffer.from(await crypto.subtle.digest('SHA-256', data)).toString('hex');
      state.uploaded = text;
      const result = {
        id,
        shared: !!state.folder,
        parents: metadata.parents,
        trashed: false,
        sha256Checksum,
        size: String(data.length),
      };
      state.saved.set(id, result);
      if (state.interrupt) {
        state.interrupt = false;
        throw Error('Interrupted after create');
      }
      state.files.push(result);
      return response(result);
    }
    return response(state.saved.get(pathname.split('/').pop()));
  };
  return state;
}
test('Only a matching verified Drive account with explicit file access can upload', async (t) => {
  const f = fake(t);
  f.account = 'other@gsps.edu.sg';
  await assert.rejects(connectDrive('client', email), /same Google/);
  assert.equal(hasDrive(email), false);
  f.account = email;
  f.scope = 'profile';
  await assert.rejects(connectDrive('client', email), /access was not granted/);
  assert.equal(f.posts, 0);
});
test('Verifies byte count and digest for private Unicode files, deduplicates and clears expired sessions', async (t) => {
  const f = fake(t);
  await connectDrive('client', email);
  const [a, b] = await Promise.all([uploadPrivate(record), uploadPrivate(record)]);
  assert.deepEqual(a, b);
  assert.equal(f.posts, 1);
  assert.equal(f.storage.size, 0);
  assert.deepEqual(await uploadPrivate(record), a);
  assert.equal(f.posts, 1);
  await assert.rejects(uploadPrivate({ ...record, text: 'changed' }), /verify/);
  f.files[0].shared = true;
  await assert.rejects(uploadPrivate(record), /verify/);
  f.failure = 401;
  await assert.rejects(uploadPrivate(record), /Reconnect/);
  assert.equal(hasDrive(email), false);
});
test('A lost upload acknowledgement reuses the reserved Drive ID even if search is stale', async (t) => {
  const f = fake(t);
  f.interrupt = true;
  await connectDrive('client', email);
  await assert.rejects(uploadPrivate(record), /Interrupted/);
  assert.equal(f.storage.size, 1);
  assert.ok(!JSON.stringify([...f.storage]).includes('synthetic-test-value'));
  await uploadPrivate(record);
  assert.equal(f.saved.size, 1);
  assert.equal(f.ids, 1);
});
test('Plan JSON backups and incomplete searches', async (t) => {
  const f = fake(t);
  await connectDrive('client', email);
  const backup = {
    id: 'deploy.2027.2',
    mimeType: 'application/json',
    name: 'Backup.json',
    text: '{"id":1}',
  };
  f.partial = true;
  await assert.rejects(uploadPrivate(backup), /uncertain/);
  f.partial = false;
  await uploadPrivate(backup);
  assert.equal(f.posts, 1);
});
test('Roster receipts require a prior run and actor, and cannot be overwritten', () => {
  const data = { days: {}, published: {}, runs: [{ id: 'r', text: 'Example' }] };
  const receipt = { by: email, file: 'file_1', at: '2027-01-04T01:00:00.000Z' };
  const next = { ...data, drive: { r: receipt } };
  validate(next, data, user);
  assert.throws(() => validate(next, data, { ...user, role: 'power' }));
  assert.throws(() => validate(data, next, user));
  assert.throws(() => validate(next, data, { ...user, email: 'other@gsps.edu.sg' }));
  assert.throws(() => validate({ ...data, drive: { missing: receipt } }, data, user));
});
test('School folder grants domain read, admin write, hides notes, rejects unrelated permissions', async (t) => {
  const f = fake(t);
  await connectDrive('client', email);
  await assert.rejects(setupRosterFolder(['foreign@test.org']), /administrators/);
  const editors = [email, 'exampleadmin@gsps.edu.sg'];
  const [a, b] = await Promise.all([setupRosterFolder(editors), setupRosterFolder(editors)]);
  assert.equal(a, b);
  assert.equal(a, await setupRosterFolder(editors));
  assert.equal(f.folder.permissions.length, 3);
  const record = {
    id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    date: '2027-01-04',
    rows: [
      {
        period: 1,
        absent: 'Private absent',
        note: 'Private note',
        className: '1P',
        subject: 'EL',
        cover: 'Example B',
        venue: 'Classroom',
      },
    ],
  };
  await uploadRosterReport({ record, folderId: a });
  assert.match(f.uploaded, /Example B/);
  assert.doesNotMatch(f.uploaded, /Private/);
  f.folder.permissions.push({ type: 'anyone', role: 'reader' });
  await assert.rejects(uploadRosterReport({ record, folderId: a }), /Unexpected/);
  assert.equal(f.posts, 1);
});
