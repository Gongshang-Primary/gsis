import { checkAdHoc } from '../public/roster-adhoc.js';
import { DatabaseSync } from 'node:sqlite';
import { Suite, suiteRequest } from '../server/suite.mjs';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { emptyDay, schedule } from '../public/suite-roster-policy.js';
import { setupContactsSource, contactsVersion } from '../server/contacts-source.mjs';
export const date = '2027-02-01',
  tomorrow = '2027-02-02',
  uuid = () => crypto.randomUUID();
export const alias = (who) => who + '@gsps.edu.sg';
export const sample = () => ({
  requestId: uuid(),
  name: 'Opal Fern',
  mobile: '+65 8911 1137',
  modifier: 'SRE',
  confirmDistinct: false,
});
export function setup(t) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(date + 'T05:15:00+08:00') });
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {
    exec(q, ...args) {
      const rows = db.prepare(q).all(...args);
      rows.toArray = () => rows.slice();
      return rows;
    },
  };
  const suite = new Suite(sql, { ADMIN_EMAILS: alias('admin') + ',' + alias('backup') });
  db.exec(
    'CREATE TABLE publications(data TEXT); CREATE TABLE contact_receipts(id TEXT PRIMARY KEY, actor TEXT, action TEXT, at INTEGER, affected TEXT)',
  );
  setupContactsSource(sql);
  for (const id of ['duty', 'manager'])
    sql.exec("INSERT INTO module_members VALUES('roster',?,'power')", alias(id));
  const actor = (who) => ({ email: alias(who), role: suite.role('roster', alias(who)) });
  function add(name, modifier, mobile, patch = {}) {
    const id = uuid();
    sql.exec(
      'INSERT INTO contact_profiles VALUES(?,?)',
      id,
      JSON.stringify({
        directoryName: name,
        directoryBasicName: name.split(' (')[0],
        directoryEmployment: modifier,
        mobile,
        directoryStatus: 'Inactive',
        email: '',
        directoryId: uuid(),
        ...patch,
      }),
    );
    return { name, id };
  }
  const day = emptyDay(date);
  const absent = add('Saffron', 'EO', '89111134', { directoryStatus: 'Active', email: alias('saffron') });
  day.staff = [{ ...absent, group: 'EO', quota: '4', available: '0-16' }];
  day.lessons = [
    { id: 'astro', periods: '2,3', subject: 'Science', className: '4A', venue: 'Lab', teachers: [absent.id] },
  ];
  day.absences = [{ id: 'away', staff: absent.id, periods: '2,3' }];
  writeRoster(sql, {
    days: { [date]: day, [tomorrow]: { ...day, date: tomorrow } },
    archive: [],
    published: {},
    runs: [],
    onDuty: { [date]: [alias('duty'), alias('teacher')], [tomorrow]: [alias('manager')] },
  });
  const state = (who = 'duty') => suite.run('roster', 'state', actor(who));
  const read = () => readRoster(sql);
  const rev = () => state('admin').revision;
  function run(who, action, body) {
    db.exec('BEGIN');
    try {
      const result = suite.run('roster', action, actor(who), {
        expectedActor: alias(who),
        expectedRole: actor(who).role,
        revision: rev(),
        ...body,
      });
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  const call = (body, who = 'duty') => run(who, 'adhoc-contact', { date, ...body });
  const choices = (who = 'duty', day = date) => call({ operation: 'choices', date: day }, who);
  const payload = (ctx, provisional = sample()) => ({
    operation: 'create',
    source: ctx.source,
    edition: ctx.edition,
    provisional,
  });
  const save = (ctx, who = 'duty', adHocReview) =>
    run(who, 'save', { revision: ctx.revision, data: ctx.data, ...(adHocReview ? { adHocReview } : {}) });
  const review = (selection, { source, edition }, day = date) => ({
    date: day,
    id: selection.id,
    source,
    edition,
  });
  const row = ({ id, name }, available = '2') => ({
    id,
    name,
    group: 'Daily ad hoc',
    baseline: false,
    available,
    quota: '',
    annual: '',
  });
  const insert = (person, available = '2', ctx = state()) => {
    const d = ctx.data.days[date],
      p = row(person, available);
    checkAdHoc(ctx, d, null, p, ctx.revision);
    d.staff.push(p);
    return save(ctx);
  };
  const assign = (person, p = 2) => {
    const demandId = schedule(read().days[date]).demands.find((d) => d.period === p).id;
    return run('duty', 'save', {
      data: { manualCell: { id: uuid(), date, demandId, action: 'assign', staffId: person.id } },
    });
  };
  const profile = (id) => JSON.parse(sql.exec('SELECT data FROM contact_profiles WHERE staff=?', id)[0].data);
  const change = (id, patch) =>
    sql.exec(
      'UPDATE contact_profiles SET data=? WHERE staff=?',
      JSON.stringify({ ...profile(id), ...patch }),
      id,
    );
  const receipt = () => sql.exec('SELECT * FROM contact_receipts').map((r) => ({ ...r }));
  const localRequest = (who, body) => {
    const school = {
      suite,
      sql,
      ctx: {
        storage: {
          transactionSync: (fn) => {
            db.exec('BEGIN');
            try {
              const result = fn();
              db.exec('COMMIT');
              return result;
            } catch (e) {
              db.exec('ROLLBACK');
              throw e;
            }
          },
        },
      },
    };
    const req = new Request('http://local.invalid/v2/roster/api/adhoc-contact', {
      method: 'POST',
      body: JSON.stringify({ expectedActor: alias(who), revision: rev(), date, ...body }),
    });
    return suiteRequest(school, req, { user: actor(who) }, 'roster', 'adhoc-contact');
  };
  return {
    absent,
    sql,
    state,
    rev,
    run,
    localRequest,
    choices,
    payload,
    call,
    read,
    profile,
    change,
    save,
    row,
    add,
    insert,
    assign,
    receipt,
    review,
    source: () => contactsVersion(sql),
  };
}
