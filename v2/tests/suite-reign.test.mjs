import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { archiveFiles } from '../public/suite-reign-files.js';
const folder = 'REIGN_Folder';
const email = 'demo@gsps.edu.sg';
const booking = {
  id: '11111111-a000-4000-9000-000000000000',
  owner: email,
  date: '2026-08-01',
  name: 'Cart A',
  status: 'Returned',
  from: '08:30',
  to: '09:30',
  className: '3A',
  subject: 'Math',
  requested: 5,
  notes: 'Private notes',
  collectedAt: '2026-08-01T00:36:00Z',
  returnedAt: '2026-08-01T01:27:00Z',
  items: [{ id: 'one', name: 'Trolley A', capacity: 12, out: 5, returned: 5 }],
};
const future = {
  ...booking,
  id: '11111111-b000-4000-9000-000000000000',
  name: 'Future cart',
  date: '2099-02-02',
};
const events = [booking, future].map((b) => ({
  id: b.id + 'evt',
  at: b.collectedAt,
  actor: email,
  action: 'collect',
  detail: b.name + ' · ' + b.id,
}));
test('REIGN keeps the old three filenames, dates, four transaction sheets and escapes HTML', () => {
  const docs = archiveFiles({
    bookings: [{ ...booking, name: '<script>alert(1)</script>' }, future],
    events,
    email,
    revision: 25,
    start: '2026-07-27',
    now: new Date('2026-10-08T16:30:00Z'),
  });
  assert.deepEqual(
    docs.files.map((f) => f.name),
    [
      'LORD_Statistics_2026-07-27_to_2026-10-09.md',
      'LORD_Wrapped_2026-07-27_to_2026-10-09.html',
      'LORD_Archive_2026-07-27_to_2026-10-09.json',
    ],
  );
  assert(!docs.files[1].text.includes('<script>'));
  const archive = JSON.parse(docs.files[2].text);
  assert.deepEqual(archive.provenance.rowCounts, {
    Bookings: 1,
    Sessions: 1,
    'Session Trolleys': 1,
    'Event Log': 1,
  });
  assert.equal(archive.provenance.statistics.totalDevicesReturned, 5);
  assert(!docs.files.some((f) => f.text.includes('Future cart')));
  assert.throws(() => archiveFiles({ bookings: [], events: [], start: '2026-01-01', end: '2099-01-01' }));
});

async function fixture(t, setup) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  page.setDefaultTimeout(5000);
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://archive.test') {
      errors.push('Unexpected live call to ' + url.hostname);
      return route.abort();
    }
    if (url.pathname === '/')
      return route.fulfill({ contentType: 'text/html', body: '<main id="content"></main>' });
    return route.fulfill({
      contentType: url.pathname.endsWith('js') ? 'text/javascript' : 'text/css',
      body: await readFile(new URL('../public' + url.pathname, import.meta.url)),
    });
  });
  await page.goto('https://archive.test/');
  await page.evaluate(
    async ({ setup, folder, email, booking, future, events }) => {
      const { records } = await import('./suite-overlord.js');
      const ctx = {
        module: 'overlord',
        user: { email, role: 'admin' },
        revision: 5,
        reignFolderId: folder,
        googleClientId: '123456-abc.apps.googleusercontent.com',
        data: { bookings: [booking, future], items: [], events },
        directory: 'never export this',
      };
      window.openRecords = (role) => {
        const main = document.querySelector('main');
        main.replaceChildren();
        records(main, { ...ctx, user: { ...ctx.user, role } });
      };
      window.trace = { uploads: [], picked: 0, files: {}, blocked: [] };
      let permission = !setup.noPermission,
        count = 0;
      window.google = {
        accounts: {
          oauth2: {
            initTokenClient(options) {
              trace.scope = options.scope;
              return {
                requestAccessToken() {
                  options.callback({
                    access_token: 'test-browser-only',
                    scope: options.scope,
                    expires_in: 3500,
                  });
                },
              };
            },
          },
        },
        picker: {
          Action: { PICKED: 'picked', CANCEL: 'cancel' },
          ViewId: { FOLDERS: 'folders' },
          Feature: { SUPPORT_DRIVES: 'drives' },
          DocsView: class {
            setIncludeFolders() {
              return this;
            }
            setSelectFolderEnabled() {
              return this;
            }
          },
          PickerBuilder: class {
            setTitle() {
              return this;
            }
            setAppId(id) {
              trace.appId = id;
              return this;
            }
            setOAuthToken() {
              return this;
            }
            addView() {
              return this;
            }
            enableFeature() {
              return this;
            }
            setCallback(fn) {
              this.callback = fn;
              return this;
            }
            build() {
              return this;
            }
            setVisible() {
              trace.picked++;
              permission = true;
              this.callback({ action: 'picked', docs: [{ id: setup.wrong ? 'wrong_folder' : folder }] });
            }
          },
        },
      };
      window.fetch = async (url, init) => {
        if (url === './api/state') return Response.json({ ...ctx, revision: setup.stale ? 6 : 5 });
        const parsed = new URL(url);
        if (
          parsed.origin !== 'https://www.googleapis.com' ||
          init.headers.Authorization !== 'Bearer test-browser-only'
        )
          throw Error('Incorrect request');
        const path = parsed.pathname;
        if (path === '/drive/v3/about')
          return Response.json({ user: { emailAddress: setup.wrongEmail ? 'other@gsps.edu.sg' : email } });
        if (path === '/drive/v3/files/generateIds') return Response.json({ ids: ['archive_' + ++count] });
        if (parsed.searchParams.get('supportsAllDrives') !== 'true') throw Error('Shared drive flag missing');
        if (path === '/drive/v3/files/' + folder) {
          if (!permission) return Response.json({}, { status: 404 });
          return Response.json({
            id: folder,
            name: 'REIGN Archives',
            mimeType: 'application/vnd.google-apps.folder',
            trashed: false,
            capabilities: { canAddChildren: !setup.readOnly },
          });
        }
        if (path === '/upload/drive/v3/files') {
          const raw = await init.body.text();
          const boundary = raw.slice(0, raw.indexOf('\r\n'));
          const sections = raw.split(boundary);
          const metadata = JSON.parse(sections[1].split('\r\n\r\n')[1]);
          const text = sections[2].split('\r\n\r\n')[1].slice(0, -2);
          const bytes = new TextEncoder().encode(text);
          const sha256Checksum = Array.from(
            new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
            (v) => v.toString(16).padStart(2, '0'),
          ).join('');
          trace.uploads.push({ metadata, text });
          const file = { ...metadata, size: bytes.length, sha256Checksum, trashed: false };
          trace.files[metadata.id] = file;
          if (setup.brokenReceipt && count === 2) return Response.json({ ...file, sha256Checksum: 'wrong' });
          return Response.json(file);
        }
        return Response.json(trace.files[path.split('/').at(-1)] || {});
      };
      openRecords('admin');
    },
    { setup, folder, email, booking, future, events },
  );
  const btn = (name) => page.getByRole('button', { name, exact: true });
  return { page, btn, trace: () => page.evaluate(() => window.trace) };
}
test('REIGN verifies each file and reuses the same ID on retry after a damaged receipt', async (t) => {
  const { page, btn, trace } = await fixture(t, { brokenReceipt: true });
  await btn('Connect Google Drive').click();
  await btn('Export to Google Drive').click();
  assert.equal((await trace()).uploads.length, 0);
  await btn('Export records').click();
  await page.getByText(/Archive verification failed/).waitFor();
  assert.equal((await trace()).uploads.length, 2);
  await btn('Export records').click();
  await page.getByText(/All three files verified/).waitFor();
  const result = await trace();
  assert.equal(result.scope, 'https://www.googleapis.com/auth/drive.file');
  assert.equal(result.picked, 0);
  assert.equal(result.uploads.length, 3);
  for (const { metadata, text } of result.uploads) {
    assert.deepEqual(metadata.parents, [folder]);
    assert(!text.includes('Future cart'));
    assert(!text.includes('never export this'));
  }
  assert.equal(await btn('Export to Google Drive').isDisabled(), true);
});
test('REIGN requests only the pinned folder through Picker without a developer key', async (t) => {
  const { page, btn, trace } = await fixture(t, { noPermission: true });
  await btn('Connect Google Drive').click();
  await page.getByText(/Connected as/).waitFor();
  assert.equal((await trace()).appId, '123456');
  assert.equal((await trace()).picked, 1);
  await page.evaluate(() => openRecords('power'));
  assert.equal(await btn('Export to Google Drive').count(), 0);
});
for (const [mode, pattern] of [
  ['wrong', /Select only the configured/],
  ['wrongEmail', /same school account/],
  ['readOnly', /read only/],
]) {
  test('REIGN fails closed on ' + mode, async (t) => {
    const { page, btn, trace } = await fixture(t, { noPermission: mode === 'wrong', [mode]: true });
    await btn('Connect Google Drive').click();
    await page.getByText(pattern).waitFor();
    assert.equal(await btn('Export to Google Drive').isDisabled(), true);
    assert.equal((await trace()).uploads.length, 0);
  });
}

test('REIGN rechecks access, folder and revision before writing', async (t) => {
  const { page, btn, trace } = await fixture(t, { stale: true });
  await btn('Connect Google Drive').click();
  await btn('Export to Google Drive').click();
  await btn('Export records').click();
  await page.getByText(/Records, folder or access changed/).waitFor();
  assert.equal((await trace()).uploads.length, 0);
});

test('REIGN projects only in-period references for mixed date batches and counts recorded collectors',()=>{
  const batch={id:'mixed-event',at:'2026-08-01T00:15:00Z',action:'book',actor:email,
    bookingIds:[future.id,booking.id],detail:future.name+' · '+future.id+'\n'+booking.name+' · '+booking.id};
  const source=[batch,{...batch,id:'future-event',bookingIds:[future.id],detail:'Future cart'}];
  const records=archiveFiles({bookings:[{...booking,collectedBy:email},future],events:source,
    revision:1,email,start:booking.date,end:booking.date,now:new Date('2026-10-09T00:15:00Z')});
  const archive=JSON.parse(records.files.find(f=>f.mimeType==='application/json').text);
  const rows=archive.sheets['Event Log'].rows;
  assert.equal(rows.length,1);
  assert.equal(rows[0][0],batch.id);
  assert.equal(rows[0][4],booking.id);
  assert.equal(archive.provenance.statistics.uniqueCollectors,1);
  assert.ok(!records.files.some(f=>f.text.includes(future.id)||f.text.includes(future.name)));
  assert.ok(batch.detail.includes(future.id));
});
