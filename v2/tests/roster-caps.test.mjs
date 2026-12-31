import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { verifyCaps } from '../server/roster-caps.mjs';
import { Suite } from '../server/suite.mjs';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { calculateQuotas, quotaInputs } from '../public/roster-quota.js';
import { quotaPreview } from '../public/suite-quota.js';
import { copyPreview } from '../public/suite-roster-copy.js';
import { buildBaseline } from '../public/roster-import.js';
import { emptyDay, inspectCapacity, schedule } from '../public/suite-roster-policy.js';

const monday = '2027-01-04', tuesday = '2027-01-05', wednesday = '2027-01-06';
const cover = { cover: 'Earlier name', coverStaffId: 'officer', period: 1 };

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE publications(data TEXT)');
  let reads = 0;
  const sql = { exec(query,...args) {
    reads++;
    const result = db.prepare(query).all(...args);
    result.toArray = () => result.slice();
    return result;
  }};
  const plan = {
    teachers:[{id:'T',staffId:'officer',ttbName:'New name',status:'Deploy',employmentIds:'UT'}],
    groups:[{id:'UT',short:'UT',employment:true}],
    subjects:[{id:'EL',short:'EL'},{id:'FT',short:'FT'}],
    ip:{assignments:[
      {teacherId:'T',subjectId:'EL',weeklyPeriods:17},
      {teacherId:'T',subjectId:'FT',weeklyPeriods:5},
    ]},
    plts:[{id:'plt'}],placements:{plts:{plt:{members:['T']}}},
    offloads:[{targets:'g:UT',rate:'',cap:'28.5'}],
  };
  const publish = data => db.prepare('INSERT INTO publications VALUES (?)').run(JSON.stringify(data));
  publish(plan);
  const source = quotaInputs(plan);
  const rows = calculateQuotas(source);
  const day = quotaPreview(rows,emptyDay(monday),{},{add:true}).day;
  const previous = {
    days:{[monday]:day},
    published:{
      '2027-01-03':[cover],
      [monday]:[cover,{...cover,period:2,charge:0}],
      [tuesday]:[{...cover,period:2}],
      [wednesday]:[{...cover,period:3}],
    },
    visibility:{[monday]:false},
    archive:[{date:monday,rows:[cover,cover]}],
  };
  return { sql, plan, publish, source, rows, previous, reads:()=>reads };
}

test('The save path refuses a lower opening workload before writing the day, revision or audit', t => {
  const {sql} = fixture(t);
  const user = {role:'admin',email:'admin@gsps.edu.sg'};
  const suite = new Suite(sql,{ADMIN_EMAILS:user.email+',second@gsps.edu.sg'});
  sql.exec('CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  writeRoster(sql,{published:{[monday]:[cover]},days:{},runs:[]});
  const state = suite.run('roster','state',user);
  const {data,revision,quotaInputs:inputs} = state;
  const {day} = quotaPreview(calculateQuotas(inputs),emptyDay(tuesday),inputs.weeklyGivenByDate,{add:true});
  data.days[tuesday] = day;
  const save = () => suite.run('roster','save',user,{data,revision,expectedActor:user.email});
  assert.equal(day.staff[0].actualWeeklyOccupied,25);
  day.staff[0].actualWeeklyOccupied = 24;
  assert.throws(save, /workload/);
  assert.deepEqual(readRoster(sql).days,{});
  assert.equal(sql.exec('SELECT * FROM suite_history').length,0);
  day.staff[0].actualWeeklyOccupied = 25;
  assert.equal(save().revision,revision+1);
  assert.equal(readRoster(sql).days[tuesday].staff[0].actualWeeklyOccupied,25);
});

test('Apply R checks the published workload plus prior charged periods, regardless of manual R or visibility', t => {
  const {sql, rows, previous} = fixture(t);
  const applied = quotaPreview(rows,emptyDay(wednesday),{
    [monday]:{officer:1},[tuesday]:{officer:1},
  },{add:true}).day;
  const person = applied.staff[0];
  person.quota = '9';
  assert.equal(person.actualWeeklyOccupied,26);
  const next = {...previous,days:{...previous.days,[wednesday]:applied}};
  assert.doesNotThrow(()=>verifyCaps(sql,previous,next));
  const partial = {...next,published:{}};
  person.actualWeeklyOccupied = 24;
  assert.throws(()=>verifyCaps(sql,previous,partial), /workload/);
  const updated = {...next,archive:[...previous.archive,{date:monday,rows:[]}]};
  person.actualWeeklyOccupied = 25;
  assert.doesNotThrow(()=>verifyCaps(sql,previous,updated));
  for (const value of [0,24,25,27,'26',NaN,-1]) {
    person.actualWeeklyOccupied = value;
    assert.throws(()=>verifyCaps(sql,previous,next),{status:409});
  }
  person.actualWeeklyOccupied = 26;
  for (const value of [0,28,29,'28.5',null]) {
    person.actualWeeklyCap = value;
    assert.throws(()=>verifyCaps(sql,previous,next),{status:409});
  }
});

test('Copy day verifies the same week once and a new week cannot reuse the previous opening', t => {
  const {sql,previous,reads} = fixture(t);
  delete previous.published[wednesday];
  const nextMonday = '2027-01-11';
  const copy = date => copyPreview(previous,emptyDay(date),monday,{weekly:true}).day;
  const sameWeek = copy(wednesday), otherWeek = copy(nextMonday);
  assert.equal(sameWeek.staff[0].actualWeeklyOccupied,26);
  assert.equal(otherWeek.staff[0].actualWeeklyOccupied,null);
  const next = {...previous,days:{...previous.days,[wednesday]:sameWeek,[nextMonday]:otherWeek}};
  verifyCaps(sql,previous,next);
  assert.equal(reads(),1);
  otherWeek.staff[0].actualWeeklyOccupied = 26;
  assert.throws(()=>verifyCaps(sql,previous,next), /workload/);
  otherWeek.staff[0].actualWeeklyOccupied = null;
  previous.published[monday].push({...cover});
  assert.throws(()=>verifyCaps(sql,previous,next), /periods/);
});

test('SMC cannot probe hidden prior duties. The same cap can be verified by an authorised editor', t => {
  const {sql,previous,rows} = fixture(t);
  const editor = {role:'user',email:'smc@gsps.edu.sg'};
  const day = quotaPreview(rows,emptyDay(tuesday),{[monday]:{officer:1}},{add:true}).day;
  const next = {...previous,days:{...previous.days,[tuesday]:day}};
  previous.onDuty = {[tuesday]:[editor.email]};
  assert.throws(()=>verifyCaps(sql,previous,next,editor),{status:403});
  assert.doesNotThrow(()=>verifyCaps(sql,previous,next,{role:'admin'}));
  previous.onDuty[monday] = [editor.email];
  assert.doesNotThrow(()=>verifyCaps(sql,previous,next,editor));
  delete previous.onDuty[monday];
  previous.visibility[monday] = true;
  assert.doesNotThrow(()=>verifyCaps(sql,previous,next,editor));
});

test('Baseline may start unverified. Removing a UT guard, changing the cap or relabelling cannot grant cover', t => {
  const {sql,source,previous} = fixture(t);
  const day = buildBaseline({date:monday,week:'single',staffIds:['officer'],lessons:[
    {id:'lesson',subject:'EL',className:'1A',teachers:['officer'],periods:'1'},
  ]},source.staff);
  const person = day.staff[0];
  person.quota = '10';
  person.available = '1-8';
  const next = {days:{[monday]:day}};
  verifyCaps(sql,{},next);
  assert.deepEqual(inspectCapacity(schedule(day),day.policy,[2]).periods[0].green,[]);
  person.actualWeeklyCap = 40;
  assert.throws(()=>verifyCaps(sql,{},next), /cap/);
  delete person.actualWeeklyCap;
  delete person.employmentCapRequired;
  person.group = 'EO';
  assert.throws(()=>verifyCaps(sql,previous,next), /cap/);
  assert.throws(()=>verifyCaps(sql,{},next), /cap/);
  person.group = 'UT';
  verifyCaps(sql,{},next);
  assert.deepEqual(inspectCapacity(schedule(day),day.policy,[2]).periods[0].green,[]);
});

test('Missing, superseded or ambiguous Deploy data cannot verify a cap. Historical edits avoid a plan read', t => {
  const {sql,previous,reads,plan,publish} = fixture(t);
  const next = structuredClone(previous);
  next.days[monday].staff[0].name = 'Updated';
  verifyCaps(sql,previous,next);
  assert.equal(reads(),0);
  plan.offloads[0].cap = '27';
  publish(plan);
  assert.throws(()=>verifyCaps(sql,{},next), /cap/);
  plan.teachers.push({...plan.teachers[0],id:'another'});
  publish(plan);
  assert.throws(()=>verifyCaps(sql,{},next), /duplicate/);
  publish({teachers:[]});
  assert.throws(()=>verifyCaps(sql,{},next), /cap/);
  next.days[monday].staff[0] = {id:'officer',name:'Updated',group:'EO',quota:'3'};
  assert.throws(()=>verifyCaps(sql,previous,next), /cap/);
  assert.throws(()=>verifyCaps({exec:()=>[]},{},previous), /cap/);
});
