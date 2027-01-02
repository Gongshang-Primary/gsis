import { publishedContacts } from '../../server/contact-pull.mjs';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../../server/store.mjs';
import { Suite } from '../../server/suite.mjs';
import { venueValues } from '../../public/venue-fields.js';
import { classRows } from '../../public/ip-policy.js';
import { writeRoster } from '../../server/suite-roster-storage.mjs';
import { timetableRows } from '../../public/venue-time.js';

export const id = () => crypto.randomUUID();
export const admin = { role: 'admin', email: 'fixture@gsps.edu.sg' };
export const officer = { role: 'power', email: 'officer@gsps.edu.sg' };
const user = { role: 'user', email: 'fixtureholder@gsps.edu.sg' };
export const date = '2099-01-05';
export const room = (unit, name, short = name) => ({
  id: id(),
  ...venueValues([unit, name, short, 'X', '1', '40']),
});
export const booking = (r, overrides = {}) => ({
  id: id(),
  kind: 'Booking',
  room: r.id,
  owner: user.email,
  date,
  from: '08:00',
  to: '09:00',
  status: 'Confirmed',
  size: 2,
  purpose: 'PRIVATE synthetic booking',
  ...overrides,
});
export function school(t, { pending = false, recipients = false } = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2099-01-04T08:30:00+08:00') });
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {
    exec(q, ...args) {
      const rows = db.prepare(q).all(...args);
      rows.toArray = () => rows.slice();
      return rows;
    },
  };
  const suite = new Suite(sql, { ADMIN_EMAILS: admin.email + ',second@gsps.edu.sg' });
  const store = new Store(sql);
  db.exec('CREATE TABLE IF NOT EXISTS contact_profiles(staff TEXT PRIMARY KEY,data TEXT NOT NULL)');
  sql.exec("INSERT INTO module_members VALUES('venues',?,'power')", officer.email);
  function transaction(fn) {
    db.exec('BEGIN');
    try {
      const value = fn();
      db.exec('COMMIT');
      return value;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  const a = room('X1', 'Red', 'RR'),
    b = room('X2', 'Blue', 'BB'),
    c = room('X3', 'Green', 'GG');
  if (recipients) {
    for (const [i, email] of [user.email, officer.email].entries())
      sql.exec('INSERT INTO contact_profiles VALUES(?,?)', id(),
        JSON.stringify({email,directoryName:'Test '+i,mobile:'8000000'+i}));
  }
  const edition = (venues, planId = id()) =>
    sql.exec(
      'INSERT INTO publications(data) VALUES(?) RETURNING rowid AS edition',
      JSON.stringify({
        id: planId,
        name: 'Original',
        revision: 13,
        classes: [],
        venues,
        venueSchema: 1,
        safety: [],
        publishedAt: new Date().toISOString(),
        publishedBy: admin.email,
      }),
    )[0].edition;
  // A prior historical edition and the latest active edition share one plan ID.
  const basePlan = id(),
    old = edition([b, c], basePlan),
    live = edition([a, b, c], basePlan);
  for (const entry of sql.exec('SELECT rowid AS edition,data FROM publications').toArray())
    publishedContacts(sql,JSON.parse(entry.data),entry.edition,false);
  const latest = () =>
    sql.exec('SELECT rowid AS edition FROM publications ORDER BY rowid DESC LIMIT 1')[0].edition;
  const deploy = (action, values, who = admin) =>
    transaction(() => store.apply(who, action, { expectedActor: who.email, ...values }));
  const draft = deploy('create', { name: 'Next term' }).plans[0].id;
  const plan = () => store.read(admin).plans.find((p) => p.id === draft);
  const target = () => ({ id: draft, revision: plan().revision });
  const change = (action, values) => deploy(action, { ...target(), ...values });
  const venue = (remove = [], add = [], edits = []) =>
    change('venues', {
      edits: [...edits, ...add.map(({ id, ...values }) => ({ id, added: true, values }))],
      removals: remove.map(({ id }) => ({ id, revision: plan().revision })),
    });
  const rename = (r, values) => venue([], [], [{ id: r.id, values }]);
  const state = () => suite.run('venues', 'state', admin);
  const edit = (fn) => {
    const { revision, data } = state();
    fn(data);
    return transaction(() =>
      suite.run('venues', 'save', admin, { expectedActor: admin.email, revision, data }),
    );
  };
  const setup = () =>
    edit((data) => {
      for (const r of data.rooms) Object.assign(r, { enabled: true, notes: 'Local terms', capacity: 17 });
      if (pending)
        Object.assign(
          data.rooms.find((r) => r.id === b.id),
          { owners: [officer.email], restricted: true },
        );
    });
  setup();
  const book = (...rows) => edit((data) => data.bookings.push(...rows));
  const current = () =>
    JSON.parse(sql.exec("SELECT data FROM suite_documents WHERE module='venues'")[0].data);
  const audit = () =>
    sql.exec("SELECT revision,actor,action FROM suite_history WHERE module='venues' ORDER BY revision");
  const snapshot = () =>
    JSON.stringify(
      ['plans', 'audit', 'publications', 'suite_history', 'suite_documents'].map((table) =>
        sql.exec('SELECT rowid,* FROM ' + table),
      ),
    );
  const layout = () => suite.run('layout', 'state', admin).plan;
  const place = () => {
    const classes = [{ id: id(), name: 'Orchid', short: 'O', levels: ['', null, null, null, null, null] }];
    change('classes', { base: [], classes });
    const rows = classRows(plan());
    rows[0].venueId = a.id;
    rows.push({
      id: id(),
      name: 'Reading',
      level: 'P1',
      classId: '',
      classIds: [classes[0].id],
      teachers: {},
      venueId: a.id,
    });
    change('ip', { rows });
    return plan().ip;
  };
  const timetable = (label, applied = false, periods = '2') =>
    writeRoster(sql, {
      days: {
        [date]: { date, lessons: [{ venue: label, periods }], ...(applied ? { staplerDate: date } : {}) },
      },
    });
  const occupied = () => timetableRows(state().occupancy, date).map((r) => r.room);
  const request = (count = 0, republish = false, extra = {}) => {
    const body = { operationId:id(), ...(republish ? { edition:old } : target()), ...extra };
    const { venueReview } = deploy('publication-review',body);
    assert.equal(venueReview.count,count);
    return { ...body, venueReview:{ ...venueReview, acknowledged:count > 0 } };
  };
  const commit = (payload) => deploy(payload.edition ? 'republish' : 'publish', payload);
  return {
    sql,
    db,
    store,
    suite,
    a,
    b,
    c,
    old,
    live,
    draft,
    basePlan,
    edition,
    latest,
    deploy,
    plan,
    target,
    change,
    venue,
    rename,
    state,
    edit,
    book,
    current,
    audit,
    snapshot,
    layout,
    place,
    timetable,
    occupied,
    request,
    commit,
  };
}
