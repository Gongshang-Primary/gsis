import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { emptyDay, schedule } from '../public/suite-roster-policy.js';
import { readRoster, writeRoster, noticeRoster } from '../server/suite-roster-storage.mjs';
import { runScheduledDraft, nextDraftAlarm } from '../server/suite-roster-scheduler.mjs';
import { rosterHealth } from '../server/roster-operations.mjs';
import { timetableStatus } from '../public/roster-health.js';
const date = '2027-01-04',
  slot = Date.parse(date + 'T06:29:00+08:00');
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = { exec: (q, ...args) => db.prepare(q).all(...args) };
  db.exec(
    "CREATE TABLE suite_documents(module TEXT PRIMARY KEY,revision INTEGER,data TEXT); CREATE TABLE suite_history(module TEXT, revision INTEGER, actor TEXT, at INTEGER, action TEXT); INSERT INTO suite_documents VALUES('roster', 8, '{}')",
  );
  // A saved all day report requires the same private identity lookup as a period report.
  db.exec('CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT); CREATE TABLE publications(data TEXT)');
  const day = emptyDay(date);
  day.staff = ['A', 'B', 'C'].map((id) => ({
    id,
    name: 'Example ' + id,
    group: 'EO',
    available: '0-16',
    quota: '6',
  }));
  day.lessons = [{ id: 'lesson', subject: 'EL', periods: '2-4', className: '1P', teachers: ['A'] }];
  day.absences = [{ id: 'a', staff: 'A', periods: '2-4' }];
  day.assignments = schedule(day)
    .demands.slice(0, 2)
    .map((d, i) => ({
      demandId: d.id,
      staffId: i ? 'B' : 'C',
      origin: i ? 'automatic' : 'manual',
      marker: i,
    }));
  const saved = {
    days: { [date]: day },
    visibility: { [date]: true },
    published: { [date]: [] },
    archive: [{ date, id: 'prior', rows: [] }],
    runs: [],
    absenceCalendar: [{ id: 'absence', date, email: 'unrelated@gsps.edu.sg' }],
  };
  writeRoster(sql, saved);
  return { sql, day, saved, db };
}
test('06:29 SGT handover is independent of WhatsApp and the next window starts at 16:00', (t) => {
  const { sql } = fixture(t);
  assert.equal(nextDraftAlarm(sql, slot - 1), slot);
  assert.equal(nextDraftAlarm(sql, slot), Date.parse(date + 'T16:00:00+08:00'));
  assert.equal(runScheduledDraft(sql, slot + 60000), false);
  assert.equal(readRoster(sql).runs.length, 0);
});
test('Scheduled draft retains all cover and metadata, fills only gaps, logs once and never publishes', (t) => {
  const { sql, day, saved } = fixture(t);
  assert.equal(runScheduledDraft(sql, slot + 1234), true);
  assert.equal(runScheduledDraft(sql, slot + 59999), false);
  const data = readRoster(sql);
  assert.equal(data.runs.length, 1);
  assert.equal(data.runs[0].mode, 'fill-only');
  assert.match(data.runs[0].text, /06:29/);
  assert.doesNotMatch(data.runs[0].text, /unrelated/);
  assert.deepEqual(data.days[date].assignments.slice(0, 2), day.assignments);
  assert.equal(data.days[date].assignments.length, 3);
  for (const key of ['published', 'archive', 'visibility', 'absenceCalendar'])
    assert.deepEqual(data[key], saved[key]);
  assert.equal(sql.exec('SELECT revision FROM suite_documents')[0].revision, 9);
  assert.equal(sql.exec('SELECT * FROM suite_history').length, 1);
  assert.equal(noticeRoster(sql, date, date).runs[0].at, data.runs[0].at);
});
for (const status of ['empty','unverified','closed','suspended'])
  test('No scheduled draft for a date marked '+status, (t) => {
    // A slot receipt prevents a second run. Each case must start unclaimed.
    const { sql, saved, day } = fixture(t);
    day.assignments = [];
    const d=status==='empty' ? emptyDay(date) : day;
    if(status==='unverified') d.verified=false;
    if(status==='closed') d.schoolDay=false;
    if(status==='suspended') for(const lesson of d.lessons) lesson.suspended=true;
    writeRoster(sql, { ...saved, days: { [date]: d } });
    assert.equal(runScheduledDraft(sql, slot), false);
    assert.equal(readRoster(sql).runs.length, 0);
  });
test('Configured school day without lesson gaps records a successful empty review', (t) => {
  const { sql, saved, day } = fixture(t);
  day.assignments = [];
  day.absences = [];
  writeRoster(sql, saved);
  assert.equal(runScheduledDraft(sql, slot), true);
  const data = readRoster(sql);
  assert.match(data.runs[0].text, /No lessons need cover/);
  assert.deepEqual(data.days[date], day);
});

test('System Health distinguishes a missing Saturday from the following saved Monday', t=>{
  const {sql,day,saved}=fixture(t);
  const now=Date.parse('2027-01-01T16:01:00+08:00');
  const saturday='2027-01-02';
  const check=()=>rosterHealth(sql,{role:'admin'},8,now);
  assert.equal(runScheduledDraft(sql,now),false);
  const report=check();
  assert.equal(report.target,saturday);
  assert.equal(report.slots[0].outcome,'no timetable');
  assert.deepEqual(report.timetable[saturday],{configured:false,nextSaved:date});
  const label=timetableStatus(saturday,report.timetable[saturday],true);
  assert.match(label,/No active timetable.*Sat.*2 Jan 2027.*weekend.*at check time/);
  assert.match(label,/Next saved timetable.*Mon.*4 Jan 2027/);
  assert.throws(()=>rosterHealth(sql,{role:'user'},8,now),{status:403});

  saved.days[saturday]={...day,date:saturday};
  writeRoster(sql,saved);
  const updated=check();
  assert.equal(updated.slots[0].outcome,'no timetable');
  assert.match(timetableStatus(saturday,updated.timetable[saturday],true),/at check time.*now saved/);
  assert.match(timetableStatus(saturday,updated.timetable[saturday]),/^Timetable saved.*weekend/);
});

test('System Health shows missing weekdays and skips closed or suspended dates when looking ahead', t=>{
  const {sql,day,saved}=fixture(t);
  const date='2027-01-11';
  const now=Date.parse('2027-01-10T23:59:00+08:00');
  const check=()=>rosterHealth(sql,{role:'admin'},8,now);
  writeRoster(sql,{...saved,days:{...saved.days,
    '2027-01-12':{...day,date:'2027-01-12',schoolDay:false},
    '2027-01-13':{...day,date:'2027-01-13',lessons:day.lessons.map(l=>({...l,suspended:true}))},
  }});
  const report=check();
  assert.equal(report.target,date);
  assert.deepEqual(report.timetable[date],{configured:false,nextSaved:null});
  const label=timetableStatus(date,report.timetable[date]);
  assert.match(label,/No active timetable.*Mon.*11 Jan 2027.*No later active timetable/);
  assert.doesNotMatch(label,/weekend/);
});

test('The officer sees the same draft window as the Worker including the final minute and evening rollover',async t=>{
  const {draftStatus}=await import('../public/roster-draft-time.js');
  const day={date,lessons:[{periods:'5'}]};
  const when=hhmm=>Date.parse(date+'T'+hhmm+':00+08:00');
  assert.match(draftStatus(day,when('05:44')),/05:45/);
  assert.match(draftStatus(day,when('05:59')),/06:00/);
  assert.match(draftStatus(day,when('06:15')),/06:29/);
  assert.match(draftStatus(day,when('06:29')),/Final.*06:29/);
  assert.match(draftStatus(day,when('06:30')),/ended/);
  assert.match(draftStatus({...day,date:'2027-01-05'},when('16:01')),/16:30/);
  assert.match(draftStatus({...day,date:'2027-01-05'},when('23:59')),/00:00/);
  assert.match(draftStatus({...day,date:'2027-01-06'},when('16:01')),/2027-01-05.*16:00/);
  assert.match(draftStatus({...day,schoolDay:false},when('05:44')),/closed/);
  assert.match(draftStatus({...day,verified:false},when('05:44')),/unverified/);
  assert.match(draftStatus({...day,lessons:[{suspended:true}]},when('05:44')),/active lessons/);
});
