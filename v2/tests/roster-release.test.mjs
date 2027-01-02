import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { recordAbsenceAccounts } from '../server/roster-arrangement-links.mjs';
import { writeRoster, readRoster } from '../server/suite-roster-storage.mjs';
import { releaseAbsence, timetableAbsences, protectAbsences } from '../server/roster-release.mjs';
import { emptyDay, display } from '../public/suite-roster-policy.js';

const date = '2099-01-05';
const actor = (name, role = 'user') => ({ email: name + '@gsps.edu.sg', role });
const teacher = actor('a'),
  other = actor('other'),
  admin = actor('admin', 'admin'),
  power = actor('power', 'power'),
  smc = actor('duty');
const action = (periods = [2], id = 'a1') => ({ releaseAbsence: { date, id, periods, confirmed: true } });
const staff = (id) => ({ id, name: 'Teacher ' + id, available: '1-12', quota: 4, group: 'EO' });

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {
    exec(query, ...args) {
      const rows = db.prepare(query).all(...args);
      rows.toArray = () => rows.slice();
      return rows;
    },
  };
  const suite = new Suite(sql, { ADMIN_EMAILS: [admin.email, 'second@gsps.edu.sg'].join(',') });
  sql.exec("INSERT INTO module_members VALUES('roster',?,'power')", power.email);
  sql.exec('CREATE TABLE publications(data TEXT)');
  sql.exec('CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  sql.exec(
    "INSERT INTO contact_profiles VALUES('A',?)",
    JSON.stringify({ directoryName: 'Any name', email: teacher.email }),
  );
  const day = emptyDay(date);
  day.staff = ['A', 'B', 'C', 'D', 'E'].map(staff);
  day.lessons = [
    { id: 'm', subject: 'Math', className: '1P', venue: 'A', teachers: ['A'], periods: '1-3' },
    { id: 'n', subject: 'English', className: '2P', venue: 'B', teachers: ['B'], periods: '2' },
  ];
  day.absences = [
    { id: 'a1', staff: 'A', periods: '1-3', note: 'private A' },
    { id: 'b1', staff: 'B', periods: '2', note: 'private B' },
  ];
  day.assignments = [
    ...[1, 2, 3].map((p) => ({ demandId: 'm_' + p + ':A', staffId: 'C', origin: 'automatic' })),
    { demandId: 'n_2:B', staffId: 'D', origin: 'manual' },
  ];
  const rows = display(day);
  const data = {
    days: { [date]: day },
    visibility: { [date]: true },
    published: { [date]: rows },
    runs: [],
    onDuty: { [date]: [smc.email] },
    archive: [{ id: crypto.randomUUID(), date, rows, at: new Date().toISOString() }],
    absenceCalendar: [
      {
        id: 'a1',
        date,
        email: teacher.email,
        start: '',
        end: '',
        by: teacher.email,
        at: new Date().toISOString(),
      },
    ],
  };
  recordAbsenceAccounts(sql,{},data);
  const state = (user) => suite.run('roster', 'state', user);
  const save = (user, data, revision = 0) =>
    suite.run('roster', 'save', user, { expectedActor: user.email, revision, data });
  return { day, data, sql, state, save };
}

test('Teacher releases just selected cover, preserving visible rows, drafts, calendar, immutable evidence and started periods', (t) => {
  const { day, data, sql, state, save } = fixture(t);
  day.started = '1';
  day.assignments.at(-1).staffId = 'E';
  day.lessons[1].className = 'Private update';
  writeRoster(sql, data);
  const visible = state(teacher);
  assert.deepEqual(visible.timetableAbsences, [
    { date, id: 'a1', mine: true, name: 'Teacher A', periods: [2, 3] },
  ]);
  assert.doesNotMatch(JSON.stringify(visible), /private|Teacher B|Teacher E/i);
  assert.deepEqual(state(other).timetableAbsences, []);
  assert.throws(() => save(teacher, action([1])), /unstarted/);
  const result = save(teacher, action());
  assert.deepEqual(result.timetableAbsences[0].periods, [3]);
  const after = readRoster(sql);
  assert.equal(after.days[date].absences[0].periods, '1,3');
  assert.equal(after.days[date].assignments.length, 3);
  assert.equal(after.days[date].assignments.at(-1).staffId, 'E');
  assert.deepEqual(
    after.published[date],
    data.published[date].filter((r) => r.id !== 'm_2:A'),
  );
  assert.deepEqual(after.absenceCalendar, data.absenceCalendar);
  assert.deepEqual(after.archive[0], data.archive[0]);
  assert.equal(after.archive.length, 2);
  assert.equal(after.visibility[date], true);
  assert.deepEqual(after.archive[1].rows, after.published[date]);
  assert.throws(() => save(teacher, action([3])), { status: 409 });
  assert.doesNotMatch(JSON.stringify(result), /private|Teacher B|Teacher E/i);
});

test('Duty, admin and power confirm releases without access to unrelated dates. Off duty users cannot release', (t) => {
  const { data, sql, state, save } = fixture(t);
  data.visibility[date] = false;
  writeRoster(sql, data);
  for (const actor of [admin, smc, power]) {
    assert.equal(state(actor).timetableAbsences.length, 2);
    const cmd = action([2], 'b1');
    delete cmd.releaseAbsence.confirmed;
    assert.throws(() => save(actor, cmd), /Confirm/);
  }
  assert.equal(state(power).data.days[date], undefined);
  assert.throws(() => save(other, action()), { status: 403 });
  assert.throws(() => save(teacher, action([2], 'b1')), { status: 403 });
  assert.throws(() => save(smc, { ...action(), days: {} }));
  assert.throws(() => save(teacher, action([2, 2])));
  assert.throws(() => save(teacher, action([6])));
  const changed = save(power, action([2], 'b1'));
  assert.equal(changed.data.published[date], undefined);
  assert.equal(readRoster(sql).visibility[date], false);
  assert.equal(readRoster(sql).days[date].absences.length, 1);
  save(smc, action([1]), 1);
  save(admin, action([2, 3]), 2);
  assert.deepEqual(readRoster(sql).days[date].absences, []);
});

test('A missing or ambiguous contact link never grants access by timetable name', (t) => {
  const { data, sql, state, save } = fixture(t);
  writeRoster(sql, data);
  sql.exec(
    "INSERT INTO contact_profiles VALUES('B',?)",
    JSON.stringify({ directoryName: 'Teacher A', email: teacher.email }),
  );
  assert.deepEqual(state(teacher).timetableAbsences, []);
  assert.throws(() => save(teacher, action()), { status: 403 });
  sql.exec('DELETE FROM contact_profiles');
  assert.deepEqual(state(teacher).timetableAbsences, []);
  assert.throws(() => save(teacher, action()), { status: 403 });
});

test('Started Singapore periods stay locked at the boundary. Absent calendar rows cannot be commands.', (t) => {
  const { data, sql } = fixture(t);
  const at = Date.parse(date + 'T08:00:00+08:00');
  assert.deepEqual(timetableAbsences(sql, data, teacher, at)[0].periods, [3]);
  assert.throws(() => releaseAbsence(sql, action([2]), data, teacher, at), /unstarted/);
  assert.throws(() => releaseAbsence(sql, action(), { absenceCalendar: data.absenceCalendar }, teacher, at));
  assert.deepEqual(timetableAbsences(sql, data, teacher, at + 86400000), []);
});

test('An untimed duty can be released only before its Singapore date and before a manual lock', t => {
  const { day, data, sql } = fixture(t);
  day.staff.find(p => p.id === 'C').available = '1-17';
  day.lessons.push({ id:'late', subject:'Art', className:'1P', teachers:['A'], periods:'17' });
  day.absences[0].periods = '1-3,17';
  day.assignments.push({ demandId:'late_17:A', staffId:'C', origin:'manual' });
  data.published[date] = data.archive[0].rows = display(day);
  const midnight = Date.parse(date + 'T00:00:00+08:00');
  const available = now => timetableAbsences(sql, data, teacher, now)[0]?.periods || [];
  const release = now => releaseAbsence(sql, action([17]), data, teacher, now);
  assert.deepEqual(available(midnight - 1), [1, 2, 3, 17]);
  assert.deepEqual(release(midnight - 1).published[date], data.published[date].filter(r => r.period !== 17));
  assert.deepEqual(available(midnight), [1, 2, 3]);
  for (const at of [midnight, midnight + 86399999, midnight + 86400000]) {
    assert.throws(() => release(at), /unstarted/);
    assert.throws(() => releaseAbsence(sql, action([1,17]), data, admin, at), /unstarted/);
  }
  assert.ok(data.published[date].some(r => r.period === 17 && r.coverStaffId === 'C'));
  day.started = '17';
  assert.deepEqual(available(midnight - 1), [1, 2, 3]);
  assert.throws(() => release(midnight - 1), /unstarted/);
});

test('Shared cover releases only after the last overlapping absence for the returning teacher is lifted', (t) => {
  const { day, data, sql } = fixture(t);
  day.lessons = [
    { id: 'form', className: '1P', subject: 'Form', venue: 'A', teachers: ['A', 'B'], periods: '2' },
  ];
  day.absences.push({ id: 'a2', staff: 'A', periods: '2' });
  recordAbsenceAccounts(sql,{},data);
  day.assignments = [{ demandId: 'form_2:shared', staffId: 'C', origin: 'peer' }];
  data.published[date] = display(day);
  data.archive[0].rows = data.published[date];
  protectAbsences({}, data);
  assert.deepEqual(data.archive[0].sharedAbsences, { 'form_2:shared': ['A', 'B'] });
  const first = releaseAbsence(sql, action(), data, teacher);
  assert.deepEqual(first.published, data.published);
  assert.deepEqual(first.days[date].assignments, day.assignments);
  assert.equal(first.archive.length, 1);
  assert.throws(()=>releaseAbsence(sql,action([2],'a2'),first,teacher),/Another absence report/);
  const last = releaseAbsence(sql, action([2], 'a2'), {...first,absenceCalendar:[]}, teacher);
  assert.deepEqual(last.published[date], []);
  assert.deepEqual(last.days[date].assignments, []);
  assert.equal(last.days[date].absences.length, 2);
});

test('Shared cover follows publication membership, not pending timetable changes', (t) => {
  const { day, data, sql } = fixture(t);
  day.lessons = [{ id: 'form', className: '1P', subject: 'Form', venue: 'A', teachers: ['B'], periods: '2' }];
  day.assignments = [{ demandId: 'form_2:shared', staffId: 'C', origin: 'peer' }];
  data.published[date] = display(day);
  data.archive[0].rows = data.published[date];
  protectAbsences({}, data);
  day.lessons[0].teachers.push('A');
  const after = releaseAbsence(sql, action(), data, teacher);
  assert.deepEqual(after.published, data.published);
  assert.deepEqual(after.days[date].assignments, []);
  assert.equal(after.archive.length, 1);
});

test('A general save cannot bypass release confirmation or alter publication links', (t) => {
  const { sql, data, save } = fixture(t);
  writeRoster(sql, data);
  const changed = structuredClone(data);
  changed.days[date].absences.shift();
  changed.days[date].assignments = changed.days[date].assignments.slice(3);
  assert.throws(() => save(admin, changed), /Shorten or cancel/);
  assert.deepEqual(readRoster(sql).days[date], data.days[date]);
});

test('Mine and Relief periods confirm releases using the timetable command, never the calendar action', async (t) => {
  const { chromium } = await import('@playwright/test');
  const { readFile } = await import('node:fs/promises');
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 375, height: 760 } });
  page.setDefaultTimeout(5000);
  const { data, sql, save, state } = fixture(t);
  writeRoster(sql, data);
  let user = teacher;
  const calls = [],
    errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.exposeFunction('readState', () => state(user));
  await page.exposeFunction('saveCommand', (cmd, revision) => {
    calls.push(cmd);
    return save(user, cmd, revision);
  });
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://release.test') return route.abort();
    if (url.pathname === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: `
     <link href="/base.css" rel="stylesheet"><link href="/table.css" rel="stylesheet">
     <link href="/roster-classic.css" rel="stylesheet"><link href="/roster-operations.css" rel="stylesheet"><link href="/roster-absence.css" rel="stylesheet">
     <main></main>
     <script type="module">
       import {mount} from './suite-roster.js';
       const ctx={...await window.readState(),status:()=>{},save:async data=>Object.assign(ctx,await window.saveCommand(data,ctx.revision))};
       mount(document.querySelector('main'),ctx);
     </script>`,
      });
    return route.fulfill({
      contentType: url.pathname.endsWith('.js') ? 'text/javascript' : 'text/css',
      body: await readFile(new URL('../public' + url.pathname, import.meta.url)),
    });
  });
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click();
  await page.goto('https://release.test/?date=' + date + '#Mine');
  await click('Shorten or cancel');
  const dialog = page.locator('dialog[open]');
  await dialog.getByLabel('P2', { exact: true }).check();
  await dialog.getByRole('button', { name: 'Confirm release' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(calls, [action()]);
  user = admin;
  await page.goto('https://release.test/?date=' + date + '&admin=yes#Relief%20periods');
  await click('Shorten or cancel');
  await click('All remaining periods');
  await dialog.getByRole('button', { name: 'Confirm release' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(calls, [action(), action([1, 3])]);
  assert.deepEqual(readRoster(sql).absenceCalendar, data.absenceCalendar);
  assert.deepEqual(errors, []);
});

test('Releasing P6 for staff ID 6 retains unrelated recess supervision in the draft and publication', t => {
  const {day,data,sql,save}=fixture(t);
  day.staff=['6','C','D'].map(staff);
  day.lessons=[{id:'demo',subject:'Math',className:'4A',venue:'Room',teachers:['6'],periods:'6'}];
  day.absences=[{id:'a1',staff:'6',periods:'6'}];
  day.recess={baseName:'Duty',activations:[{id:'week',from:date,to:date,levels:[4],periodsByLevel:{4:[6]}}]};
  day.assignments=[
    {demandId:'demo_6:6',staffId:'C',origin:'manual'},
    {demandId:'recess:4a:6',staffId:'D',origin:'manual'},
  ];
  const rows=display(day);
  assert.equal(rows.length,2);
  data.published[date]=data.archive[0].rows=rows;
  writeRoster(sql,data);
  save(admin,action([6]));
  const result=readRoster(sql);
  const wanted=rows.filter(r=>r.id==='recess:4a:6');
  assert.equal(wanted.length,1);
  assert.deepEqual(result.archive[0].rows,rows);
  assert.deepEqual(result.archive[1].rows,wanted);
  assert.deepEqual(result.published[date],wanted);
  assert.deepEqual(display(result.days[date]),wanted);
});

test('A retimed shared duty follows issued members, ignoring the draft and unrelated absences',async t=>{
  const {day,data,sql}=fixture(t);
  const {publicationTimes}=await import('../server/roster-duty-times.mjs');
  const {preferences,savePreferences}=await import('../server/wa-settings.mjs');
  day.lessons=[{id:'form',className:'1P',subject:'Form',venue:'A',teachers:['A','B'],periods:'2'}];
  day.absences.push({id:'other',staff:'E',periods:'2'});
  day.assignments=[{demandId:'form_2:shared',staffId:'C',origin:'manual'}];
  data.published[date]=data.archive[0].rows=display(day);
  protectAbsences({},data);
  sql.exec('INSERT INTO roster_logs VALUES(?,1,?)',data.archive[0].id,
    JSON.stringify({periodTimes:publicationTimes(sql)}));
  const settings=preferences(sql);
  settings.timing.periodStarts[2]='08:20';
  savePreferences(sql,settings);
  day.lessons[0].teachers=['E','B'];
  const at=Date.parse(date+'T08:00:00+08:00');
  assert.throws(()=>releaseAbsence(sql,action(),data,admin,at),/unstarted/);
  assert.throws(()=>releaseAbsence(sql,action([2],'b1'),data,admin,at),/unstarted/);
  const remaining=releaseAbsence(sql,action([2],'other'),data,admin,at);
  assert.deepEqual(remaining.published,data.published);
  assert.deepEqual(remaining.archive,data.archive);
});
