import assert from 'node:assert/strict';
import test from 'node:test';
import { school, booking, admin, officer, id } from './fixtures/publication.mjs';
import { changeNotices, dispatch, setupDispatch } from '../server/wa.mjs';
import { venueCancellationTemplate } from '../server/wa-catalog.mjs';
function fixture(t) {
  t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected network request'));
  const f = school(t, { pending: true });
  const sql = f.sql;
  setupDispatch(sql);
  const env = {
    WHATSAPP_ACCESS_TOKEN: 'synthetic-only',
    VENUE_MAIL_EMAIL: admin.email,
    VENUE_MAIL_ENABLED: 'true',
    VENUE_MAIL_AUDIENCE: 'fixture.apps.googleusercontent.com',
  };
  sql.exec(
    'UPDATE wa_settings SET enabled=1,catalog=? WHERE id=1',
    JSON.stringify([{ ...venueCancellationTemplate, status: 'APPROVED' }]),
  );
  const holder = booking(f.a).owner;
  for (const [i, email] of [holder, officer.email].entries()) {
    sql.exec(
      'INSERT INTO contact_profiles VALUES(?,?)',
      id(),
      JSON.stringify({ email, directoryName: 'Test ' + i, mobile: '8000000' + i }),
    );
  }
  const emitted = [];
  const drain = async () =>
    dispatch({ sql, env, lastNoticeTick: Math.floor(Date.now() / 60000) }, async (_, options) => {
      emitted.push(JSON.parse(options.body));
      return Response.json({ messages: [{ id: 'mock' }] });
    });
  f.store.notify = (next, prior, actor, revision, now) =>
    changeNotices(sql, 'venues', next, prior, actor, revision, now, env);
  const jobs = () => sql.exec('SELECT name,status,payload,detail FROM wa_jobs ORDER BY rowid');
  const mail = () => sql.exec('SELECT booking,recipient,status,snapshot FROM venue_mail ORDER BY rowid');
  return { ...f, env, emitted, drain, jobs, mail, holder };
}
for (const status of ['Confirmed', 'Pending'])
  for (const trigger of ['inventory', 'baseline', 'suspended']) {
    test(
      'Simulated dispatch ' +
        status +
        ' ' +
        trigger +
        ' preserves cancellation after replay and omits purpose',
      async (t) => {
        const f = fixture(t),
          room = status === 'Confirmed' ? f.a : f.b;
        const reservation = booking(room, { status });
        f.book(reservation);
        if (trigger === 'inventory') f.venue([room]);
        else {
          f.timetable('NewAlias', trigger === 'suspended');
          f.rename(room, { short: 'NewAlias' });
        }
        const request = f.request(1);
        assert.doesNotMatch(JSON.stringify(request), /PRIVATE|@gsps/);
        const r = f.commit(request);
        assert.equal(f.commit(request).publicationReplay, true);
        assert.equal(r.publicationReceipt.cancellations, 1);
        const mail = f.mail();
        assert.equal(mail.length, 1);
        assert.equal(mail[0].recipient, f.holder);
        assert.doesNotMatch(mail[0].snapshot, /PRIVATE/);
        assert.match(mail[0].snapshot, new RegExp(trigger));
        const jobs = f.jobs();
        const c = jobs.filter((x) => x.name === 'venue_cancellation');
        assert.equal(c.length, 1);
        assert.equal(c[0].status, 'queued');
        assert.doesNotMatch(JSON.stringify(JSON.parse(c[0].payload).fields), /PRIVATE/);
        await f.drain();
        await f.drain();
        assert.equal(f.emitted.length, 1, JSON.stringify(f.jobs().map((r) => [r.name, r.status, r.detail])));
        assert.equal(f.emitted[0].template.name, 'gsis_venue_cancellation_v1');
        assert.equal(f.emitted[0].to, '6580000000');
        assert.doesNotMatch(JSON.stringify(f.emitted), /PRIVATE/);
      },
    );
  }
for (const republish of [false, true])
  test(
    'Final trigger rollback covers real queue, mail, register, review, receipt and retries ' + republish,
    (t) => {
      const f = fixture(t);
      f.book(booking(f.a));
      if (!republish) f.venue([f.a]);
      const request = f.request(1, republish);
      const snap = () =>
        JSON.stringify(
          f.sql
            .exec(
              "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
            )
            .map((r) => [r.name, f.sql.exec('SELECT * FROM ' + r.name)]),
        );
      const before = snap();
      f.db.exec(
        'CREATE TRIGGER fail_late AFTER INSERT ON ' +
          (republish ? 'audit' : 'deploy_publication_receipts') +
          " BEGIN SELECT RAISE(ABORT,'rollback'); END",
      );
      assert.throws(() => f.commit(request), /rollback/);
      assert.equal(snap(), before);
      f.db.exec('DROP TRIGGER fail_late');
      f.commit(request);
      const after = snap();
      assert.equal(f.commit(request).publicationReplay, true);
      assert.equal(snap(), after);
      assert.equal(f.mail().length, 1);
      assert.equal(f.jobs().filter((x) => x.name === 'venue_cancellation').length, 1);
    },
  );
