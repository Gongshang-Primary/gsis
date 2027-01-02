import test from 'node:test';
import assert from 'node:assert/strict';
import { connectDrive, disconnectDrive, pickAllocationFolder, uploadAllocationLog } from '../public/suite-drive.js';

const email = 'admin@gsps.edu.sg';
const group = 'staff@gsps.edu.sg';
const folderId = 'staffFolder';
const driveId = 'schoolDrive';
const id = crypto.randomUUID();
const date = '2099-01-05';
const log = { id, date, text: 'GSiS Roster | ' + date + ' | Publication ' + id + '\nP2 李\n' };
const context = { user: { email,role:'admin' }, googleClientId: '12345-client.apps.googleusercontent.com', googlePickerApiKey: 'key',
  rosterStaffGroup:group,allocationFolderId:folderId,allocationLogs:[log] };
let data;
const upload = (rosterStaffGroup=group,rosterManagerGroup,record=log) =>
  uploadAllocationLog({...context,rosterStaffGroup,rosterManagerGroup,allocationLogs:[record],data,
    async save({dailyLogExport:change}){
      const {action,file,through}=change;
      data.allocationDaily={[date]:['reserve','begin'].includes(action) ? {file,pending:{through,ticket:'ticket',phase:action==='begin'?'writing':'reserved'}} : {file,through}};
    }},date);

async function fixture(t) {
  data={};
  const original = globalThis.fetch;
  t.after(() => {
    disconnectDrive();
    globalThis.fetch = original;
    delete globalThis.google;
    delete globalThis.sessionStorage;
  });
  const stats = {
    posts: 0, files: [], verified: [], driveId,
    permissions: [{ type: 'group', emailAddress:group, role: 'reader' }],
  };
  const storage = new Map();
  globalThis.sessionStorage = {
    getItem: (k) => storage.get(k), setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k),
  };
  globalThis.google = {
    accounts: {
      oauth2: {
        initTokenClient: ({ callback, scope }) => ({
          requestAccessToken() {
            assert.equal(scope, 'https://www.googleapis.com/auth/drive.file');
            callback({ access_token: 'token', scope });
          },
        }),
      },
    },
    picker: {
      ViewId: { FOLDERS: 'folders' }, Action: { PICKED: 'picked', CANCEL: 'cancel' },
      DocsView: class {
        constructor(view) { assert.equal(view, 'folders'); }
        setEnableDrives(v) { assert.equal(v, true); return this; }
        setIncludeFolders(v) { assert.equal(v, true); return this; }
        setSelectFolderEnabled(v) { assert.equal(v, true); return this; }
        setMimeTypes(type) { assert.equal(type, 'application/vnd.google-apps.folder'); return this; }
      },
      PickerBuilder: class {
        setAppId(value) { assert.equal(value, '12345'); return this; }
        setDeveloperKey(value) { assert.equal(value, 'key'); return this; }
        setOAuthToken(value) { assert.equal(value, 'token'); return this; }
        addView(view) { assert.ok(view); return this; }
        setCallback(callback) { this.callback = callback; return this; }
        build() { return this; }
        setVisible() { this.callback({ action: 'picked', docs: [{ id: folderId }] }); }
      },
    },
  };
  globalThis.fetch = async (url, options) => {
    const { pathname, searchParams } = new URL(url);
    assert.equal(options.headers.Authorization, 'Bearer token');
    if (pathname === '/drive/v3/about') return Response.json({ user: { emailAddress: email } });
    if (pathname.endsWith('/generateIds')) return Response.json({ ids: ['testFile'] });
    assert.equal(searchParams.get('supportsAllDrives'), 'true');
    if (pathname.endsWith('/' + folderId))
      return Response.json({
        id: folderId, driveId: stats.driveId, mimeType: 'application/vnd.google-apps.folder',
        capabilities: { canAddChildren: true },
      });
    if (pathname.endsWith('/permissions')) {
      assert.equal(options.method, undefined);
      stats.verified.push(pathname.split('/').at(-2));
      if (searchParams.has('pageToken')) return Response.json({ permissions: stats.more });
      return Response.json({ permissions: stats.permissions, ...(stats.more ? { nextPageToken: 'next' } : {}) });
    }
    if (pathname === '/drive/v3/files') {
      assert.equal(searchParams.get('corpora'), 'drive');
      assert.equal(searchParams.get('driveId'), driveId);
      assert.equal(searchParams.get('includeItemsFromAllDrives'), 'true');
      return Response.json({ files: stats.files });
    }
    if (pathname === '/drive/v3/files/testFile') return Response.json(stats.files[0]);
    assert.equal(pathname, '/upload/drive/v3/files');
    const body = await options.body.text();
    const metadata = JSON.parse(body.split('\r\n')[3]);
    assert.deepEqual(metadata.parents, [folderId]);
    assert.equal(metadata.appProperties.gsisExport, 'allocation.day.' + date);
    assert.ok(body.includes(log.text));
    const bytes = new TextEncoder().encode(body.split('\r\n\r\n').at(-1).split('\r\n--')[0]);
    stats.posts++;
    const file = {
      ...metadata, driveId, size: bytes.length,
      sha256Checksum: Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex'),
    };
    stats.files.push(file);
    return Response.json(file);
  };
  await connectDrive(context.googleClientId, email);
  return stats;
}

test('Picker and upload check staff access and verify content in the same Shared Drive', async (t) => {
  const s = await fixture(t);
  assert.equal(await pickAllocationFolder(context), folderId);
  const receipt = await upload();
  assert.equal(receipt.id, 'testFile');
  assert.deepEqual(await upload(), receipt);
  assert.equal(s.posts, 1);
  assert.deepEqual(s.verified, [folderId, folderId, 'testFile', folderId, 'testFile']);
  s.files[0].driveId = 'otherDrive';
  await assert.rejects(upload(), /verify/);
  assert.equal(s.posts, 1);
});

test('Reject My Drive, unknown groups, public links on later pages and raw runs before upload', async (t) => {
  const s = await fixture(t);
  s.driveId = undefined;
  await assert.rejects(pickAllocationFolder(context), /Shared Drive/);
  await assert.rejects(upload(), /Shared Drive/);
  s.driveId = driveId;
  s.permissions = [{type:'domain',domain:'gsps.edu.sg',role:'reader'}];
  await assert.rejects(upload(group), /Unexpected/);
  s.permissions = [{ type: 'group', emailAddress: group, role: 'reader' }];
  await assert.rejects(upload(''), /staff reader/);
  await assert.rejects(upload('other@gsps.edu.sg'), /Unexpected/);
  s.more = [{ type: 'anyone', role: 'reader' }];
  await assert.rejects(upload(group), /Unexpected/);
  await assert.rejects(upload(group,undefined,{ ...log, text: 'private run' }), /published/);
  assert.equal(s.posts, 0);
  s.more = undefined;
  assert.equal((await upload(group)).id, 'testFile');
});

test('Only the configured school manager group may organise the Shared Drive. Staff readership is still required', async (t) => {
  const s = await fixture(t);
  const managerGroup = 'management@gsps.edu.sg';
  const organise = { type: 'group', emailAddress: managerGroup, role: 'organizer' };
  const reader = { type: 'group', emailAddress:group, role: 'reader' };
  const send = () => upload(group,managerGroup);
  s.permissions = [organise];
  await assert.rejects(send(), /staff reader/);
  s.permissions = [reader, organise];
  await assert.rejects(upload(), /Unexpected/);
  await assert.rejects(upload(group,'outsider@example.org'), /manager group/);
  await assert.rejects(upload(managerGroup,managerGroup), /manager group/);
  for (const change of [{ role: 'writer' }, { role: 'fileOrganizer' }, { emailAddress: 'other@gsps.edu.sg' }]) {
    s.permissions = [reader, { ...organise, ...change }];
    await assert.rejects(send(), /Unexpected/);
  }
  assert.equal(s.posts, 0);
  s.permissions = [reader, organise, { type: 'user', emailAddress: email, role: 'organizer' }];
  assert.equal(await pickAllocationFolder({ ...context, rosterManagerGroup: managerGroup }), folderId);
  assert.equal((await send()).id, 'testFile');
  assert.equal(s.posts, 1);
});
