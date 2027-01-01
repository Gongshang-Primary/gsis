import { createHmac } from 'node:crypto';
import { webhook } from '../server/wa-inbox.mjs';
import { account, sender } from '../server/wa-provider.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { setupDispatch, inboxAlert, dispatch, verifiedUrgentSender } from '../server/wa.mjs';
import { writeRoster } from '../server/suite-roster-storage.mjs';
import { preferences, savePreferences } from '../server/wa-settings.mjs';
const guest = '6580001234',
  day = new Date(Date.now() + 28800000).toISOString().slice(0, 10);
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = { exec: (q, ...args) => db.prepare(q).all(...args) };
  setupDispatch(sql);
  db.exec(
    'CREATE TABLE publications(data TEXT);CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT);UPDATE wa_settings SET enabled=1',
  );
  const settings = preferences(sql);
  settings.menu.enabled = true;
  settings.menu.links[3].url = '+6567000000';
  savePreferences(sql, settings);
  const school = {
    sql,
    ctx: { storage: { transactionSync: (fn) => fn() } },
    env: { WHATSAPP_ACCESS_TOKEN: 'test-only' },
  };
  sql.exec("INSERT INTO wa_threads(phone,name,inboundAt,lastId) VALUES(?,'',?,0)", guest, Date.now());
  const received = [];
  const flush = async () =>
    dispatch(school, async (_url, opt) => {
      received.push(JSON.parse(opt.body));
      return Response.json({ messages: [{ id: crypto.randomUUID() }] });
    });
  const input = (text, selection, type = 'text') =>
    inboxAlert(school, {
      from: guest,
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      text,
      selection,
      type,
    });
  const staff = (id, email, mobile = guest) =>
    sql.exec(
      'INSERT OR REPLACE INTO contact_profiles VALUES(?,?)',
      id,
      JSON.stringify({ email, directoryName: 'Example ' + id, mobile }),
    );
  return { sql, input, flush, received, staff, school };
}
test('Public five option list, correct IDs and telephone contact, no private lookup', async (t) => {
  const { sql, input, flush, received } = fixture(t);
  sql.exec('DROP TABLE contact_profiles');
  input('Hello');
  for (const id of ['gsis_report_absence', 'gsis_layout', 'gsis_devices', 'gsis_office'])
    input('Ignored title', id, 'interactive');
  await flush();
  const list = received.find((r) => r.type === 'interactive').interactive;
  assert.equal(
    list.body.text,
    '*This number is no longer actively manned by staff member*\n\nGongshang Primary WhatsApp Notifier. Please select an action:',
  );
  assert.deepEqual(
    list.action.sections[0].rows.map((r) => r.title),
    [
      '1. Report Absence',
      '2. Urgent Message',
      '3. School Layout',
      '4. Collect / Return ICT',
      '5. Call General Office',
    ],
  );
  assert.equal(list.action.sections[0].rows[1].id, 'gsis_urgent');
  assert.equal(received.filter((r) => r.type === 'text').length, 3);
  assert.deepEqual(received.find((r) => r.type === 'contacts').contacts[0].phones, [
    { phone: '+6567000000', type: 'WORK' },
  ]);
});
test('Exact current day ad hoc ID required. Changed, duplicate or stale identities cannot forward.', async (t) => {
  const { input, sql, staff, flush, received } = fixture(t);
  staff('S', 'duty@gsps.edu.sg', '6581111111');
  staff('A', '');
  const data = {
    onDuty: { [day]: ['duty@gsps.edu.sg'] },
    days: { [day]: { staff: [{ id: 'A', name: 'Example A', group: 'Daily ad hoc', available: '2-3' }] } },
  };
  writeRoster(sql, data);
  assert.equal(verifiedUrgentSender(sql, guest, day).id, 'A');
  assert.equal(verifiedUrgentSender(sql, guest, '2026-01-05'), null);
  input('2. Urgent Message', 'gsis_urgent', 'interactive');
  staff('B', '');
  input('Private body');
  assert.equal(verifiedUrgentSender(sql, guest, day), null);
  sql.exec("DELETE FROM contact_profiles WHERE staff='B'");
  input('2');
  input('3. School Layout', 'gsis_layout', 'interactive');
  input('2');
  input('Please call me.');
  await flush();
  const forwarded = received.filter((r) => r.type === 'template');
  assert.equal(forwarded.length, 1);
  assert.match(JSON.stringify(forwarded), /Please call me/);
  assert.doesNotMatch(JSON.stringify(forwarded), /Private body|School Layout/);
});
test('Signed list reply uses the provider ID, ignores the visible title and does not replay', async (t) => {
  const { school, flush, received } = fixture(t);
  school.env.WHATSAPP_APP_SECRET = 'synthetic-secret';
  school.env.WHATSAPP_VERIFY_TOKEN = 'synthetic-verify';
  school.inboxAlert = (e) => inboxAlert(school, e);
  const message = {
    id: 'wamid.test',
    from: guest,
    timestamp: String(Math.floor(Date.now() / 1000)),
    type: 'interactive',
    interactive: { list_reply: { id: 'gsis_layout', title: '2. Urgent Message' } },
  };
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: account,
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { phone_number_id: sender },
              messages: [message],
            },
          },
        ],
      },
    ],
  });
  const signature = createHmac('sha256', school.env.WHATSAPP_APP_SECRET).update(body).digest('hex');
  for (let i = 0; i < 2; i++) {
    const response = await webhook(
      school,
      new Request('https://example.test/webhook', {
        method: 'POST',
        body,
        headers: { 'X-Hub-Signature-256': 'sha256=' + signature },
      }),
    );
    assert.equal(response.status, 200);
  }
  await flush();
  assert.equal(received.length, 1);
  assert.match(received[0].text.body, /School Layout/);
});

test('Changing the school clock cannot leave an active report type without a period',t=>{
  const {sql}=fixture(t);
  const previous=preferences(sql);
  const timing=structuredClone(previous.timing);
  const time=timing.periodStarts[16];
  const minutes=Number(time.slice(0,2))*60+Number(time.slice(3));
  const earlier=minutes-1;
  timing.periodStarts[16]=String(Math.floor(earlier/60)).padStart(2,'0')+':'+String(earlier%60).padStart(2,'0');
  const rule={id:'late',label:'Late duty',minStartMinutes:minutes,allowedPeriods:[16],
    afterMinutes:null,todayOnly:false,allowSelectAll:false};
  writeRoster(sql,{absenceTypes:[rule]});
  assert.throws(()=>savePreferences(sql,{...previous,timing}),/Late duty/);
  assert.deepEqual(preferences(sql),previous);
  writeRoster(sql,{absenceTypes:[{...rule,active:false}]});
  savePreferences(sql,{...previous,timing});
  assert.deepEqual(preferences(sql).timing,timing);
});
