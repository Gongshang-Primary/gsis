import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initialPage, pages } from '../public/roster-home.js';
import { updateChoice, summariseRange, openingChanges, readOpeningPaste, dutyRange } from '../public/roster-tools.js';
import { staplerSnapshot } from '../public/suite-stapler.js';
import { emptyDay, display, schedule } from '../public/suite-roster-policy.js';
import { validateCustomInstructions, directions } from '../public/roster-notices.js';
import { directionNotices } from '../server/wa-roster.mjs';
import { snapshotTemplates, mergeTemplates, templateFor } from '../server/wa-catalog.mjs';
import { setupDispatch, ownDuties, changeNotices } from '../server/wa.mjs';
import { setupAcknowledgements, carryAcknowledgements, publishedRules } from '../server/suite-roster-ack.mjs';

const date = '2027-01-04';
test('direct links load a matching incoming peer request only on its own date', () => {
  const location = new URL('https://roster.test/?date=' + date + '&peerRequest=first#myReliefDuties');
  const ctx = {
    user:{role:'user'},
    exchange:{[date]:{requests:[{id:'first',incoming:true},{id:'second',incoming:false}]}},
  };
  const state = {};
  assert.equal(initialPage(location,ctx,date,state), 'Lesson cover');
  assert.deepEqual(state, {date,requests:true});
  assert.equal(initialPage(location,ctx,'2027-01-05',{}), 'Duties');
  location.searchParams.set('peerRequest','second');
  assert.equal(initialPage(location,ctx,date,{}), 'Duties');
  location.hash = 'Custom%20Notifications';
  assert.equal(initialPage(location,ctx,date,{}), 'Home');
  ctx.user.role = 'admin';
  assert.equal(initialPage(location,ctx,date,{}), 'Custom Notifications');
  assert.equal(initialPage(new URL('https://roster.test/'),ctx,date,{}), 'Home');
});

function fixture() {
  const day = emptyDay(date);
  day.staff = ['teacherA','teacherB','teacherC'].map(id => ({
    id, name: id.slice(-1), group:'EO', available:'1-12', quota:'4', annual:'',
  }));
  day.lessons = [
    { id:'lessonA', className:'4A', subject:'MA', periods:'2-4', teachers:['teacherA'] },
    { id:'lessonB', className:'4B', subject:'MA', periods:'2', teachers:['teacherB'] },
  ];
  day.absences = [{ id:'absenceA', staff:'teacherA', periods:'2-4', note:'Private' }];
  return day;
}
test('home routes respect dated access, WhatsApp and administrator settings', () => {
  const keys = (...args) => pages(...args).map(p => p.key);
  const staff = keys(false,false,false,true), editor = keys(true,false,false,true);
  const manager = keys(false,true,true,true), admin = keys(true,true,true,true,true);
  assert.ok(staff.includes('Lesson cover'));
  for (const key of ['Baseline','Class view','Statistics','Opening balances','Relief']) {
    assert.ok(!staff.includes(key) && !manager.includes(key));
    assert.ok(editor.includes(key) && admin.includes(key));
  }
  for (const key of ['Manage Absence Type','Custom Notifications','Recess Regression']) {
    assert.ok(admin.includes(key));
    assert.ok(!editor.includes(key) && !manager.includes(key) && !staff.includes(key));
  }
  assert.equal(new Set(admin).size, admin.length);
  assert.deepEqual(admin.slice(0,8), ['Report','Mine','Relief','Notify','Absences','Manage ad hoc relief','Download','WhatsApp Inbox']);
});

test('manual decisions preserve peer work and zero-charge combined lessons offline', () => {
  const day = fixture();
  const [a,b,c] = display(day);
  updateChoice(day, a.id, 'teacherB', 'Private reason', 'combine');
  updateChoice(day, b.id, null, 'A teacher is present', 'skip');
  day.assignments.push({demandId:c.id,staffId:'teacherC',origin:'peer'});
  assert.throws(() => updateChoice(day,c.id,null,'','release'), /peer/);
  assert.deepEqual(display(day).map(r=>r.origin), ['manual','No relief','peer']);
  const snapshot = staplerSnapshot(day);
  const output = display(snapshot.data.days[date]);
  assert.equal(output[0].charge, 0);
  assert.equal(output[1].origin, 'No relief');
  assert.equal(output[2].origin, 'peer');
  assert.doesNotMatch(JSON.stringify(snapshot), /Private|teacherA|lessonA|teacherC|A teacher is present/);
  updateChoice(day, a.id, null, '', 'release');
  updateChoice(day, b.id, null, '', 'resume');
  assert.equal(schedule(day).assignments.length, 1);
  assert.deepEqual(day.noCoverReasons, {});
});

test('range includes visible data once, no claims about unavailable dates or duplicate duties', () => {
  const day = fixture();
  const [a,b,c] = display(day);
  updateChoice(day,a.id,'teacherB','Combine','combine');
  updateChoice(day,b.id,'teacherC','');
  updateChoice(day,c.id,'teacherC','');
  const rows = display(day);
  const data = {days:{[date]:day},published:{[date]:[...rows,rows[0]]}};
  const result = summariseRange(data,date,date);
  assert.equal(result.totals.find(r => r.id==='teacherA').absent,3);
  assert.equal(result.details[0].combined,1);
  assert.equal(result.details[0].charged,2);
  assert.equal(result.details[0].relief,3);
  assert.equal(result.unknown,1);
  assert.equal(summariseRange(data,'2027-01-05','2027-02-01').details.length,0);
});

const rule = { id:'n1', levels:[4], classes:['4A'], periods:[2], enabled:true, text:'Meet in the hall' };
function publication(id, rules) {
  const rows = [
    { id:'r1', className:'4A', period:2, subject:'MA', coverStaffId:'a' },
    { id:'r2', className:'4A', period:3, subject:'MA', coverStaffId:'b' },
  ];
  return { archive:[{id,date,rows}], published:{[date]:rows},visibility:{[date]:true},customInstructions:rules };
}
test('custom directions validate, never target a draft, a different class, period or an expired duty', () => {
  const data = publication('p1',[rule]), rows = data.published[date];
  assert.throws(() => validateCustomInstructions([{...rule,levels:[7]}]));
  assert.throws(() => validateCustomInstructions([{...rule,enabled:1}]));
  assert.throws(() => validateCustomInstructions([{...rule,levels:[],text:' '}]));
  assert.deepEqual(directions([rule],{...rows[0],className:'4B'}), []);
  assert.deepEqual(directions([{...rule,enabled:false}],rows[0]), []);
  const args = {date, data, now:Date.parse(date+'T07:30:00+08:00'),
    contacts:[{id:'a',name:'One',mobile:'81112222'},{id:'b',name:'Two',mobile:'81112223'}]};
  const jobs = directionNotices(args,[rule],[]);
  assert.equal(jobs.length,1);
  assert.equal(jobs[0].recipient.id,'a');
  assert.equal(jobs[0].ruleKey,'conditional_relief_instruction');
  assert.match(jobs[0].fields.changed_or_cancelled_duties,/Meet in the hall/);
  const {templateKey, fields} = jobs[0];
  const rendered = templateFor(templateKey, fields, snapshotTemplates);
  assert.equal(rendered.name,'gsis_relief_updated_v1');
  assert.equal(rendered.components[0].parameters.length,4);
  assert.match(rendered.components[0].parameters[2].text,/Meet in the hall/);
  assert.match(rendered.components[0].parameters[3].text,/publication=p1/);
  assert.throws(() => templateFor(templateKey,fields,mergeTemplates([])), /No approved/);
  assert.deepEqual(directionNotices({...args,data:{...data,visibility:{}}},[rule],[]),[]);
  assert.deepEqual(directionNotices({...args,previous:data},[rule],[]),[]);
  assert.deepEqual(directionNotices({...args,now:args.now+1800000},[rule],[]),[]);
  assert.deepEqual(directionNotices({...args,previous:publication('p0',[rule])},[rule],[rule]),[]);
  assert.deepEqual(directionNotices({...args,contacts:[...args.contacts,{id:'c',mobile:'81112222',name:'Three'}]},[rule],[]),[]);
});

test('only a visible publication queues directions under the existing instruction setting', t => {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql = { exec:(q,...args) => db.prepare(q).all(...args) };
  setupDispatch(sql);
  db.exec('CREATE TABLE contact_profiles(staff TEXT,data TEXT); CREATE TABLE publications(data TEXT)');
  const email = 'teacher@gsps.edu.sg';
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)','a',JSON.stringify({email,directoryName:'Teacher', mobile:'81112222'}));
  sql.exec('UPDATE wa_settings SET enabled=1');
  const now = Date.parse(date + 'T07:20:00+08:00');
  const jobs = () => sql.exec("SELECT payload FROM wa_jobs WHERE status='queued'")
    .map(r=>JSON.parse(r.payload)).filter(job=>job.ruleKey==='conditional_relief_instruction');
  const draft = {customInstructions:[rule],days:{[date]:emptyDay(date)}};
  const first = {...draft,...publication('p1',[rule])};
  changeNotices(sql,'roster',draft,{},email,1,now);
  assert.deepEqual(jobs(),[]);
  changeNotices(sql,'roster',first,draft,email,2,now);
  changeNotices(sql,'roster',first,first,email,3,now);
  assert.equal(jobs().length,1);
  assert.equal(jobs()[0].publication,'p1');
  assert.equal(jobs()[0].recipient.id,'a');
  assert.match(ownDuties(sql,first,email)[date].periods[0].instruction,/Meet in the hall/);
  assert.deepEqual(ownDuties(sql,first,'other@gsps.edu.sg'),{});
  const hidden = {...first,visibility:{}};
  assert.deepEqual(ownDuties(sql,hidden,email),{});
  sql.exec("INSERT INTO wa_preferences VALUES(1,?)",JSON.stringify({enabled:['relief_updated'],timing:{}}));
  const next = {...draft,...publication('p2',[{...rule,text:'Changed'}])};
  next.archive.unshift(...first.archive);
  changeNotices(sql,'roster',next,first,email,4,now);
  assert.equal(jobs().length,1);
  assert.match(ownDuties(sql,next,email)[date].periods[0].instruction,/Changed/);
});

test('directions freeze at publication and only changed duties require fresh acknowledgement', t => {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql = { exec:(q,...args) => db.prepare(q).all(...args) };
  sql.exec('CREATE TABLE wa_ack(publication TEXT,staff TEXT,at INTEGER,PRIMARY KEY(publication,staff))');
  setupAcknowledgements(sql);
  const first = publication('p1',[rule]);
  carryAcknowledgements(sql,{},first);
  sql.exec("INSERT INTO wa_ack VALUES('p1','a',1),('p1','b',2)");
  const draft = {...first,customInstructions:[{...rule,text:'New direction'}]};
  carryAcknowledgements(sql,first,draft);
  assert.deepEqual(publishedRules(sql,'p1'), [rule]);
  const second = publication('p2',draft.customInstructions);
  second.archive.unshift(...first.archive);
  carryAcknowledgements(sql,draft,second);
  assert.equal(publishedRules(sql,'p2')[0].text, 'New direction');
  assert.deepEqual(sql.exec("SELECT staff FROM wa_ack WHERE publication='p2'").map(r=>r.staff), ['b']);
});

test('legacy CSV and paste preserve weekly R, match names and require a valid historical cutoff', () => {
  const day = fixture();
  day.staff[0].name = 'Teacher A, "John"';
  const source = '\uFEFF"Teacher","Cumulative quota to date (periods)","Cumulative relief done to date (periods)","As of date"\r\n"Teacher A, ""John""","21","22","2027-01-03"\r\n"B","5","0","2027-01-03"';
  const changes = openingChanges(day.staff, readOpeningPaste(source,date));
  assert.deepEqual(changes.map(({person,field,value}) => [person.id,field,value]), [
    ['teacherA','given','22'],['teacherA','entitlement','21'],
    ['teacherB','given','0'],['teacherB','entitlement','5'],
  ]);
  assert.deepEqual(readOpeningPaste('B\t4\t1',date),[['B','','1','4']]);
  assert.throws(()=>readOpeningPaste('B,4,0,2027-01-04',date), /through/);
  assert.throws(()=>readOpeningPaste('B,4,0,2026-12-31','2027-01-01'), /same year/);
  assert.throws(()=>readOpeningPaste('B,4,=1+1',date));
  assert.throws(()=>readOpeningPaste('"B,5,2',date));
  assert.equal(day.staff[0].quota,'4');
  assert.equal(day.staff[0].given,undefined);
});

test('balance workbook matching fails closed on duplicates, stale IDs, unknown staff and invalid amounts', () => {
  const {staff} = fixture();
  const base = ['a','4.5','','2'];
  assert.deepEqual(openingChanges(staff,[base]).map(e=>e.field),['quota','entitlement']);
  assert.throws(()=>openingChanges(staff,[base,[' A ','','0','0']]), /Duplicate/);
  assert.throws(()=>openingChanges(staff,[Object.assign([...base],{rowId:'teacherB'})]), /ID/);
  assert.throws(()=>openingChanges([...staff,{name:'A',id:'a2'}],[base]), /name/);
  assert.throws(()=>openingChanges(staff,[['A','101','','']]), /Weekly/);
  assert.throws(()=>openingChanges(staff,[['A','','-1','']]), /Annual/);
  assert.throws(()=>openingChanges(staff,[['A','','','Infinity']]), /Annual/);
  staff[0].group = 'Daily ad hoc';
  assert.throws(()=>openingChanges(staff,[base]), /name/);
});

test('duty ranges apply inclusively and reject conflicting access without touching saved lists', () => {
  const a = 'a@gsps.edu.sg', b = 'b@gsps.edu.sg';
  const saved = {'2027-01-03':[b],[date]:[a],'2027-01-05':[a],'2027-01-07':[b]};
  const edited = dutyRange(saved,date,'2027-01-06',[a,b,a],date);
  assert.deepEqual(edited['2027-01-03'],[b]);
  assert.deepEqual(edited['2027-01-07'],[b]);
  for (const d of [date,'2027-01-05','2027-01-06']) assert.deepEqual(edited[d],[a,b]);
  assert.throws(()=>dutyRange(saved,date,'2027-01-07',[a],date), /different team/);
  assert.throws(()=>dutyRange(saved,date,'2027-01-06',[], '2027-01-05'), /later date/);
  assert.throws(()=>dutyRange(saved,date,'2027-02-30',[b],date), /Choose/);
  assert.throws(()=>dutyRange(saved,date,date,['a@example.com'],date), /school/);
  assert.deepEqual(dutyRange(saved,date,'2027-01-05',[],date),{'2027-01-03':[b],'2027-01-07':[b]});
  assert.deepEqual(saved[date],[a]);
  assert.equal(saved['2027-01-06'],undefined);
});

test('year boundary, republished and hidden days use one SQL read per 80 personal dates', t => {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  let count = 0;
  const sql = { exec(q,...args) {
    count++;
    assert.ok(args.length <= 81);
    return db.prepare(q).all(...args);
  }};
  setupDispatch(sql);
  const directory = [{id:'a',email:'a@gsps.edu.sg'},{id:'b',email:'b@gsps.edu.sg'}];
  const days = {published:{},archive:[],visibility:{}};
  const first = '2026-12-31';
  for (let i=0;i<164;i++) {
    const key = new Date(Date.parse(first) + i*86400000).toISOString().slice(0,10);
    const rows = publication('p'+i,[]).published[date];
    days.published[key] = i===163 ? rows.slice(1) : rows;
    days.visibility[key] = i !== 162;
    days.archive.push({id:'p'+i,date:key});
  }
  sql.exec("INSERT INTO wa_ack VALUES('p0','a',1),('p1','b',1),('p80','a',1),('p160','a',1)");
  sql.exec("INSERT INTO roster_directions VALUES('p1',?),('p161',?)",JSON.stringify([rule]),JSON.stringify([rule]));
  days.archive.push({id:'new',date:first});
  days.archive.splice(78,1); // a publication without an archive entry cannot appear
  count = 0;
  const duties = ownDuties(sql,days,directory[0].email,directory);
  assert.equal(count,3);
  assert.equal(Object.keys(duties).length,161);
  assert.deepEqual(duties[first].publication,'new');
  assert.equal(duties[first].acknowledged,false);
  assert.equal(duties['2027-01-01'].acknowledged,false);
  assert.match(duties['2027-01-01'].periods[0].instruction,/Meet in the hall/);
  assert.deepEqual(Object.values(duties).filter(d=>d.acknowledged).map(d=>d.publication),['p80','p160']);
  assert.equal(Object.values(duties).filter(d=>d.periods[0].instruction).length,2);
  count = 0;
  assert.deepEqual(ownDuties(sql,days,directory[0].email,[...directory,directory[0]]),{});
  assert.deepEqual(ownDuties(sql,{...days,visibility:{}},directory[0].email,directory),{});
  assert.equal(count,0);
});

test('hidden snapshots remain private and their instructions survive a draft change and reveal', t => {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql = { exec:(q,...args) => db.prepare(q).all(...args) };
  setupDispatch(sql);
  const directory = [{id:'a',email:'a@gsps.edu.sg'}];
  const hidden = {...publication('p1',[rule]),visibility:{}};
  carryAcknowledgements(sql,{},hidden);
  carryAcknowledgements(sql,{},hidden);
  const changed = {...hidden,customInstructions:[{...rule,text:'Later draft'}]};
  carryAcknowledgements(sql,hidden,changed);
  assert.deepEqual(ownDuties(sql,changed,directory[0].email,directory),{});
  const visible = {...changed,visibility:{[date]:true}};
  carryAcknowledgements(sql,changed,visible);
  assert.equal(ownDuties(sql,visible,directory[0].email,directory)[date].periods[0].instruction,'SMC · Meet in the hall');
});
