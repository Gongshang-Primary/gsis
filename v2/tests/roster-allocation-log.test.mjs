import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { writeRoster, readRoster } from '../server/suite-roster-storage.mjs';
import { allocationView, recordScheduledAllocation } from '../server/roster-allocation-log.mjs';
import { display, emptyDay, run } from '../public/suite-roster-policy.js';

const date = '2099-01-05';
const admin = { email: 'admin@gsps.edu.sg', role: 'admin' };
const smc = { email: 'duty.smc@gsps.edu.sg', role: 'user' };
const staff = { email: 'teacher@gsps.edu.sg', role: 'user' };
const stamp = () => new Date().toISOString();

function fixture(t, legacy = false, group='') {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {
    exec(query, ...args) {
      const rows = db.prepare(query).all(...args);
      rows.toArray = () => rows.slice();
      return rows;
    },
  };
  const suite = new Suite(sql, { ADMIN_EMAILS: admin.email + ',second@gsps.edu.sg', ROSTER_STAFF_GROUP:group });
  sql.exec('CREATE TABLE publications(data TEXT)');
  sql.exec('CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const day = emptyDay(date);
  day.staff = ['A', 'B', 'C'].map((id) => ({
    id, name: 'Teacher ' + id, group: 'EO', quota: '6', available: '0-16',
  }));
  day.lessons = [{ id: 'lesson', subject: 'Math', className: '1P', teachers: ['A'], periods: '2,4' }];
  day.absences = [{ id: 'absence', staff: 'A', periods: '2,4', note: 'Personal note' }];
  const base = { onDuty: { [date]: [smc.email] }, days: { [date]: day }, archive: [], published: {}, visibility: {} };
  if (legacy) publish(base);
  writeRoster(sql, base);
  const state = (user = staff) => suite.run('roster', 'state', user);
  const save = (user, edit) => {
    const { revision, data } = state(user);
    edit(data);
    return suite.run('roster', 'save', user, { revision, expectedActor: user.email, data });
  };
  const trail = (user = smc) => state(user).allocationTrail;
  const drive=(user,change,revision=state(user).revision)=>suite.run('roster','save',user,{
    revision, expectedActor:user.email, data:{dailyLogExport:change},
  });
  return { state, save, sql, trail, drive };
}

function auto(data, mode = 'auto') {
  const { day, report } = run(data.days[date], crypto.randomUUID(), mode, stamp());
  data.days[date] = day;
  data.runs.push(report);
}

function publish(data, visible = true) {
  const rows = display(data.days[date]);
  data.archive.push({ id: crypto.randomUUID(), at: stamp(), date, rows });
  data.published[date] = rows;
  data.visibility[date] = visible;
}

function reassign(data) {
  const a = data.days[date].assignments[0];
  a.staffId = a.staffId === 'B' ? 'C' : 'B';
  a.origin = 'smc';
  a.by = 'forged actor';
  a.overrideReason = 'Class continuity';
}

test('Only the dated reviewer sees original choice, override, hidden publication, clear and rerun in revision order', t=>{
  const {sql,trail,save,state}=fixture(t);
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)','duty',
    JSON.stringify({directoryName:'Alex Tan',email:smc.email,mobile:'91234567'}));
  const initial=save(smc,auto).data;
  const id=initial.days[date].assignments[0].demandId;
  save(smc,reassign);
  const hidden=save(admin,data=>publish(data,false)).data.archive[0].id;
  save(smc,data=>{
    data.days[date].assignments=data.days[date].assignments.filter(a=>a.demandId!==id);
    data.overrideClear={date,demandId:id,reason:'Restore automatic choice'};
  });
  save(admin,data=>auto(data,'fill-only'));
  save(admin,publish);
  const history=trail()[date];
  assert.deepEqual(history.map(e=>e.revision),[1,2,3,4,5,6]);
  const rows=history.map(e=>e.rows.find(r=>r.id===id));
  assert.ok(rows.every(r=>r.lesson==='P2 · 1P · Math'));
  assert.match(history[0].heading,/Automatic allocation · Alex Tan \(SMC duty\).*SGT/);
  assert.match(rows[0].text,/Selected Teacher [BC] · automatic .*Remaining R 6/);
  assert.match(history[1].heading,/Manual override by Alex Tan/);
  assert.match(rows[1].text,/Class continuity/);
  assert.match(history[2].reference,/Hidden at publication/);
  assert.match(rows[3].text,/Unfilled.*Restore automatic choice/);
  assert.match(history[4].heading,/Fill gaps · admin/);
  assert.match(rows[4].text,/Selected Teacher/);
  assert.match(history[4].rows.find(r=>r.id!==id).text,/Retained Teacher/);
  assert.match(history[5].heading,/Published by admin/);
  assert.match(history[5].reference,/Visible at publication/);
  assert.doesNotMatch(JSON.stringify(history),/@|91234567|Personal note|forged actor|Teacher A/);
  assert.deepEqual(trail(admin),trail());
  assert.deepEqual(trail(staff),{});
  const power={email:'power@gsps.edu.sg',role:'power'};
  sql.exec("INSERT INTO module_members VALUES('roster',?,'power')",power.email);
  assert.deepEqual(trail(power),{});
  const shifted=readRoster(sql);
  shifted.onDuty={'2099-01-06':[smc.email]};
  assert.deepEqual(allocationView(sql,shifted,smc).allocationTrail,{});
  const response=state(staff);
  assert.equal(response.allocationLogs.length,1);
  assert.doesNotMatch(JSON.stringify(response),/Restore automatic choice|Class continuity|Manual override by Alex Tan/);
  const [p2,p4]=response.allocationLogs[0].text.split('\n\n').slice(1);
  assert.doesNotMatch(p2,/Alex Tan/);
  assert.match(p2,/Run by admin \| revision 5/);
  assert.match(p4,/Run by Alex Tan \(SMC duty\) \| revision 1/);
  assert.ok(!JSON.stringify(response).includes(hidden));
  assert.equal(state(admin).data.allocationTrail,undefined);
});

test('Fill gaps reopens an automatic slot when both providers report away and no replacement is available',t=>{
  const {sql,save,trail}=fixture(t);
  save(smc,auto);
  const ids=['B','C'];
  const absenceCalendar=ids.map(id=>{
    const email=id.toLowerCase()+'@gsps.edu.sg';
    sql.exec('INSERT INTO contact_profiles VALUES(?,?)',id,JSON.stringify({directoryName:'Teacher '+id,email}));
    return {id:crypto.randomUUID(),email,by:email,date,periods:[2]};
  });
  writeRoster(sql,{...readRoster(sql),absenceCalendar});
  const fill=data=>{
    data.days[date].reportedAway=ids.map(staffId=>({staffId,periods:[2]}));
    auto(data,'fill-only');
    delete data.days[date].reportedAway;
  };
  const result=save(admin,fill);
  const [open,covered]=display(result.data.days[date]);
  assert.equal(open.origin,'Unfilled');
  const [first,second]=trail()[date];
  assert.match(first.rows.find(r=>r.id===open.id).text,/Selected Teacher/);
  assert.equal(second.revision,2);
  const reopened=second.rows.find(r=>r.id===open.id);
  assert.equal(reopened.retained,false);
  assert.match(reopened.text,/Reopened.*Unfilled/);
  assert.equal(second.rows.find(r=>r.id===covered.id).retained,true);
  save(admin,fill);
  assert.equal(trail()[date].at(-1).rows.find(r=>r.id===open.id).unchanged,true);
});

test('Automatic runs preserve manual No relief attribution',t=>{
  const {save,trail}=fixture(t);
  const manual=save(smc,data=>{
    const day=data.days[date];
    const {id}=display(day)[0];
    day.manualNoCover=[id];
    day.noCoverReasons={[id]:'Class has supervision'};
  });
  const [id]=manual.data.days[date].manualNoCover;
  save(admin,auto);
  save(admin,data=>auto(data,'fill-only'));
  const [decision,...runs]=trail()[date];
  assert.match(decision.heading,/Manual override by duty.smc/);
  for (const run of runs) {
    const row=run.rows.find(r=>r.id===id);
    assert.equal(row.retained,true);
    assert.match(row.text,/No relief/);
  }
});

test('Releasing an absence keeps the draft removal distinct from the released published cover',t=>{
  const {trail,save,state}=fixture(t);
  const first=save(smc,auto).data;
  const previous=first.days[date].assignments[0];
  save(admin,publish);
  save(smc,reassign);
  save(admin,data=>{
    for (const key of Object.keys(data)) delete data[key];
    data.releaseAbsence={date,id:'absence',periods:[2],confirmed:true};
  });
  const history=trail()[date];
  const draft=history.find(e=>e.heading.startsWith('Draft cover released'));
  const released=history.at(-1);
  assert.match(draft.rows[0].text,/\(smc\) → Removed/);
  assert.match(released.heading,/Cover released by admin/);
  assert.equal(draft.revision,released.revision);
  assert.equal(released.rows.find(r=>r.id===previous.demandId).text,'Released Teacher '+previous.staffId+' · automatic');
  const shared=state().allocationLogs[0].text;
  assert.doesNotMatch(shared,/P2|Class continuity|Draft cover released/);
  assert.match(shared,/P4.*Math/);
});

test('A scheduled draft has its own server identity, while missing legacy evidence stays unattributed',t=>{
  const {sql,trail}=fixture(t,true);
  const data=readRoster(sql);
  auto(data);
  writeRoster(sql,data);
  let [unknown,legacy]=trail()[date];
  assert.equal(unknown.revision,null);
  assert.match(unknown.heading,/Limited evidence/);
  assert.match(unknown.rows[0].text,/Selected staff ID/);
  assert.equal(legacy.revision,null);
  assert.match(legacy.heading,/predates decision tracking/);
  recordScheduledAllocation(sql,data.days[date],data.runs[0],2,Date.parse(date+'T06:29:00+08:00'));
  const events=trail()[date];
  assert.equal(events.length,2);
  assert.match(events[0].heading,/Scheduler.*revision 2.*6:29:00.*SGT/);
  assert.doesNotMatch(events[0].heading,/duty|admin/);
});

test('The daily file keeps released evidence from the selecting officer, manual editor and publisher', async t=>{
  const {state,sql,save}=fixture(t);
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)','duty',
    JSON.stringify({directoryName:'Test Allocator',email:smc.email}));
  const operator={email:'other@gsps.edu.sg',role:'user'};
  const data=readRoster(sql);
  data.onDuty[date].push(operator.email);
  data.days[date].staff.push({id:'D',name:'Private candidate',group:'EO',quota:'6',available:'4'});
  writeRoster(sql,data);
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)','officer',
    JSON.stringify({directoryName:'Test Officer',email:operator.email}));
  save(smc,auto);
  save(operator,reassign);
  save(admin,publish);
  const [first]=state().allocationLogs;
  assert.match(first.text,/Run by Test Allocator \(SMC duty\) \| revision 1 .*SGT/);
  assert.match(first.text,/Manual override by Test Officer \(SMC duty\) \| revision 2 .*SGT/);
  assert.match(first.text,/Published by admin \| revision 3/);
  assert.match(first.text,/P2 .*08:00 to 08:30/);
  assert.match(first.text,/2 checks failed .*eligibility .*\(timetable\)/);
  assert.doesNotMatch(first.text,/Teacher A|@|Personal note|forged|private|absent|alternative/i);
  sql.exec('UPDATE contact_profiles SET data=json_set(data,\'$.directoryName\',\'Renamed\')');
  save(smc,d=>auto(d,'fill-only'));
  save(admin,publish);
  const {dailyAllocationLog}=await import('../public/roster-daily-log.js');
  const logs=state().allocationLogs;
  const daily=dailyAllocationLog(logs,date);
  assert.equal(daily.name,'2099 01Jan 05 - log.txt');
  assert.deepEqual(logs[1],first);
  assert.ok(daily.text.indexOf(first.text)>=0);
  assert.ok(daily.text.indexOf(first.text)<daily.text.indexOf(logs[0].text));
  assert.doesNotMatch(daily.text,/Renamed|fill-only/);
  assert.deepEqual(dailyAllocationLog(logs,date),daily);
  assert.deepEqual(state().allocationTrail,{});
  assert.equal(state(smc).allocationTrail[date].length,5);
  save(admin,d=>{d.visibility[date]=false;});
  assert.equal(dailyAllocationLog(state().allocationLogs,date),null);
});

test('Only published decisions show selection evidence and authenticated overrides', (t) => {
  const { state, save } = fixture(t);
  save(smc, auto);
  save(smc, reassign);
  save(smc, (data) => auto(data, 'fill-only'));
  assert.deepEqual(state().allocationLogs, []);
  const published = save(admin, publish);
  const [log] = state().allocationLogs;
  assert.deepEqual(published.allocationLogs, [log]);
  assert.match(log.text, /P2 \| 1P \| Math/);
  assert.match(log.text, /Remaining R 6/);
  assert.match(log.text, /tie with next candidate decided by staff ID/);
  assert.match(log.text, /Manual override by duty\.smc \| revision 2/);
  assert.match(log.text, /Teacher [BC] \(automatic\) → Teacher [BC] \(smc\) \| Reason: Class continuity/);
  assert.match(log.text, /Published by admin \| revision 4/);
  assert.doesNotMatch(log.text, /@|Personal note|Teacher A|forged actor|annualPercent/);
  assert.equal(state().data.runs, undefined);
  save(smc, (data) => { data.days[date].assignments[0].overrideReason = 'New draft only'; });
  assert.deepEqual(state().allocationLogs, [log]);
  save(smc, publish);
  const logs = state().allocationLogs;
  assert.equal(logs.length, 2);
  assert.deepEqual(logs[1], log);
  assert.match(logs[0].text, /New draft only/);
  save(smc, (data) => { data.visibility[date] = false; });
  assert.deepEqual(state().allocationLogs, []);
  save(smc, (data) => { data.visibility[date] = true; });
  assert.deepEqual(state().allocationLogs, logs);
});

test('A hidden publication is never exposed retroactively or accepted for a Drive receipt', (t) => {
  const { state, save } = fixture(t);
  save(smc, auto);
  const hidden = save(smc, (data) => publish(data, false)).data.archive[0].id;
  save(smc, publish);
  const [log] = state().allocationLogs;
  assert.equal(state().allocationLogs.length, 1);
  assert.notEqual(log.id, hidden);
  assert.throws(() => save(smc, (data) => { data.allocationFolderId = 'folder123'; }));
  save(admin, (data) => { data.allocationFolderId = 'folder123'; });
  const receipt = (id) => (data) => {
    data.allocationDrive = { [id]: { at: stamp(), by: admin.email, file: 'file123' } };
  };
  assert.throws(() => save(admin, receipt(hidden)), /staff visible/);
  save(smc, publish);
  save(admin, receipt(log.id));
  assert.equal(state().allocationFolderId, 'folder123');
  assert.equal(state().allocationLogs[1].file, 'file123');
  assert.equal(state().data.allocationDrive, undefined);
  assert.throws(() => save(admin, (data) => { delete data.allocationDrive; }), /permanent/);
});

test('Clearing an automatic duty records the officer and reason without storing a client command', (t) => {
  const { state, save } = fixture(t);
  save(smc, auto);
  const clear = (reason) => (data) => {
    const { demandId } = data.days[date].assignments.shift();
    data.overrideClear = { date, demandId, reason };
  };
  assert.throws(() => save(smc, clear('Contact 1234 5678')), /phone/);
  const result = save(smc, clear('Cover no longer needed'));
  assert.equal(result.data.overrideClear, undefined);
  save(smc, publish);
  assert.match(state().allocationLogs[0].text,
    /Manual override by duty\.smc .*Teacher [BC] \(automatic\) → Unfilled .*Cover no longer needed/);
});

test('Reusing a demand ID for another lesson ends automatic and manual attribution, including unfilled slots',t=>{
  const {state,save,trail}=fixture(t);
  const first=save(smc,auto).data.days[date];
  const id=first.assignments[0].demandId;
  save(smc,data=>{
    data.days[date].assignments.shift();
    data.overrideClear={date,demandId:id,reason:'Review prior class'};
  });
  save(admin,data=>Object.assign(data.days[date].lessons[0],{subject:'Drama',className:'NEWCLASS'}));
  save(admin,publish);
  const history=trail()[date].filter(event=>event.rows.some(r=>r.id===id));
  assert.deepEqual(history.map(e=>e.revision),[1,2,3,4]);
  assert.match(history[2].heading,/Lesson changed by admin/);
  assert.equal(history[2].rows[0].reset,true);
  assert.match(history[2].rows[0].lesson,/Drama/);
  assert.match(history[1].rows[0].text,/Review prior class/);
  const log=state().allocationLogs[0].text;
  assert.match(log,/NEWCLASS.*Drama/);
  assert.doesNotMatch(log,/Review prior class|Automatic selection|Remaining R/);
  assert.match(log,/Limited evidence/);
  save(admin,data=>Object.assign(data.days[date].lessons[0],{subject:'Math',className:'1P'}));
  save(admin,publish);
  assert.doesNotMatch(state().allocationLogs[0].text,/Review prior class|Automatic selection/);
  save(admin,auto);
  save(admin,publish);
  assert.match(state().allocationLogs[0].text,/Automatic selection/);
});

test('An absent lesson that returns with the same ID cannot inherit an earlier explanation',t=>{
  const {state,save,trail}=fixture(t);
  save(smc,auto);
  save(smc,data=>{
    const {demandId}=data.days[date].assignments.shift();
    data.overrideClear={date,demandId,reason:'First period reason'};
  });
  save(admin,data=>{data.days[date].lessons[0].periods='4';});
  save(admin,data=>{data.days[date].lessons[0].periods='2,4';});
  save(admin,publish);
  assert.ok(trail()[date].some(e=>e.revision===3 && e.rows[0].reset));
  const log=state().allocationLogs[0].text;
  assert.doesNotMatch(log,/First period reason/);
  assert.equal(log.match(/Automatic selection/g)?.length,1);
});

test('Changing a shared cohort ends its explanation even when the combined class label stays the same',t=>{
  const {state,save,trail}=fixture(t);
  save(admin,data=>{
    const day=data.days[date];
    day.policy.sharedCoverSubjects=['Math'];
    day.lessons[0].venue='Hall';
    day.lessons.push({...day.lessons[0],id:'second',teachers:['B']});
    day.absences.push({id:'second',staff:'B',periods:'2,4'});
  });
  save(smc,auto);
  save(admin,data=>{data.days[date].lessons.pop();});
  save(admin,publish);
  assert.ok(trail()[date].some(e=>e.revision===3 && e.rows[0].reset));
  assert.doesNotMatch(state().allocationLogs[0].text,/Automatic selection/);
});

test('A class relabelled as a group loses its old ranking even if the next decision replaces the carried cover',t=>{
  const {state,save}=fixture(t);
  save(smc,auto);
  save(admin,data=>{data.days[date].lessons[0].groupOnly=true;});
  save(smc,reassign);
  save(admin,publish);
  const log=state().allocationLogs[0].text;
  assert.match(log,/Class continuity/);
  assert.doesNotMatch(log,/Automatic selection|\(automatic\) →/);
});

test('Preexisting records without lesson tracking remain in review history only',t=>{
  const {sql,state,save,trail}=fixture(t);
  save(smc,auto);
  save(smc,reassign);
  sql.exec("UPDATE roster_edits SET detail=json_remove(detail,'$.tracked')");
  save(admin,publish);
  const [run,manual]=trail()[date];
  assert.ok(run.rows[0].unverified && manual.rows[0].unverified);
  assert.match(manual.rows[0].text,/Class continuity/);
  assert.match(state().allocationLogs[0].text,/Limited evidence/);
  assert.doesNotMatch(state().allocationLogs[0].text,/Automatic selection|Class continuity/);
});

test('Superseded private edits stay in day history and out of a new visible log',t=>{
  const {state,save,trail}=fixture(t);
  save(smc,auto);
  save(smc,reassign);
  save(admin,data=>publish(data,false));
  save(admin,data=>{data.days[date].assignments[0].overrideReason='Approved explanation';});
  save(admin,publish);
  assert.match(JSON.stringify(trail()),/Class continuity/);
  assert.match(state().allocationLogs[0].text,/Approved explanation/);
  const [p2,p4]=state().allocationLogs[0].text.split('\n\n').slice(1);
  assert.doesNotMatch(p2,/Class continuity|duty\.smc/);
  assert.doesNotMatch(p4,/Class continuity|Manual override/);
  assert.match(p4,/Run by duty\.smc \| revision 1/);
});

test('Legacy logs disclose missing evidence and fabricated winners or private reasons are rejected', (t) => {
  const { state, save } = fixture(t, true);
  const [legacy] = state().allocationLogs;
  assert.match(legacy.text, /Limited evidence/);
  assert.throws(() => save(smc, (data) => {
    auto(data);
    data.runs[0].selections[0].why = 'Invented';
  }), /Run does not match/);
  save(smc, auto);
  assert.throws(() => save(smc, (data) => {
    reassign(data);
    data.days[date].assignments[0].overrideReason = staff.email;
  }), /without email/);
  save(smc, publish);
  assert.deepEqual(state().allocationLogs[1], legacy);
});

test('Duty name comes from the unique contact at edit time, separate from publication', t=>{
  const {sql,state,save}=fixture(t);
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)','duty',JSON.stringify({
    directoryName:'Alex Tan',email:smc.email.toUpperCase(),mobile:'91234567'}));
  save(smc,auto);
  save(smc,reassign);
  sql.exec('UPDATE contact_profiles SET data=?',JSON.stringify({directoryName:'New person',email:smc.email}));
  assert.deepEqual(state().allocationLogs,[]);
  save(admin,publish);
  const {text}=state().allocationLogs[0];
  assert.match(text,/Manual override by Alex Tan \(SMC duty\) \| revision 2/);
  assert.match(text,/Published by admin/);
  assert.doesNotMatch(text,/New person|@|91234567|forged actor|Personal note/);
});

test('Ambiguous contacts retain account evidence without guessing a name', t=>{
  const {sql,state,save}=fixture(t);
  for (const name of ['Person One','Person Two'])
    sql.exec('INSERT INTO contact_profiles VALUES(?,?)',name,JSON.stringify({directoryName:name,email:smc.email}));
  save(smc,auto);
  save(smc,reassign);
  save(admin,publish);
  const {text}=state().allocationLogs[0];
  assert.match(text,/Manual override by duty\.smc/);
  assert.doesNotMatch(text,/Person One|Person Two|SMC duty/);
});

test('Prompt follows configured layer and preference order without copying user records', async()=>{
  const {allocationPrompt}=await import('../public/roster-tools.js');
  const day=emptyDay(date);
  day.policy.layers[0].preferences=['levelMatch','rotation'];
  day.policy.layers[0].maxRelief=7;
  day.policy.noReliefSubjects=[{value:'SCI*',type:'wildcard'}];
  day.policy.private='never include';
  const text=allocationPrompt(day.policy);
  assert.match(text,/1\. Daily ad hoc.*7 relief.*level match.*rotation/i);
  assert.match(text,/SCI\*/);
  assert.match(text,/manual/i);
  assert.match(text,/peer/i);
  assert.match(text,/missing evidence/i);
  assert.doesNotMatch(text,/never include|@gsps|Teacher A/);
});

test('Effective rules identify their source, restrictions, breaks, budget and version without reading people',async()=>{
  const {allocationPrompt}=await import('../public/roster-tools.js');
  const day=emptyDay(date);
  const context={source:'Saved day',date,revision:17};
  const original=allocationPrompt(day.policy,context);
  day.policy.employmentRestrictedPeriods={EO:[2,4]};
  day.policy.consecutiveBreakSubjects=[{type:'wildcard',value:'FREE*'}];
  day.policy.maxComparisons=178;
  const changed=allocationPrompt(day.policy,context);
  assert.notEqual(original,changed);
  assert.match(changed,/Saved day.*2099-01-05.*revision 17/);
  assert.match(changed,/gsis-layered.*initial\/2/);
  assert.match(changed,/EO.*P2, P4/);
  assert.match(changed,/FREE\*/);
  assert.match(changed,/178 comparisons/);
  assert.match(changed,/recorded run is the evidence/);
  assert.doesNotMatch(changed,/FAJT.*P13/);
});

test('Only dated editors can distinguish eligible alternatives from the final comparison',t=>{
  const {sql,save,state,trail}=fixture(t);
  const data=readRoster(sql);
  const day=data.days[date];
  day.staff[1].quota='5';
  day.staff[2].quota='4';
  day.staff[2].name='Other candidate';
  day.lessons[0].periods='2';
  writeRoster(sql,data);
  const report=save(smc,auto).data.runs[0];
  assert.match(report.selections[0].why,/1 in the final comparison/);
  const reviewed=trail()[date][0];
  assert.match(reviewed.rows[0].text,/2 eligible in this layer/);
  assert.match(reviewed.rows[0].text,/Other candidate.*lower remaining R/);
  assert.match(reviewed.reference,/initial\/2.*checks/);
  assert.doesNotMatch(JSON.stringify(reviewed),/absent|unavailable|Personal note|Teacher A/i);
  save(admin,publish);
  assert.deepEqual(trail(staff),{});
  for (const response of [state(staff),state().allocationLogs,report.text])
    assert.doesNotMatch(JSON.stringify(response),/Other candidate|lower remaining R|eligible in this layer/);
  const older=readRoster(sql);
  delete older.runs[0].review;
  assert.match(allocationView(sql,older,smc).allocationTrail[date][0].rows[0].text,/Alternative evidence unavailable/);
});

test('Recorded alternatives preserve ties and distinguish a stopped search from exhausted candidates',t=>{
  const {sql,save,trail}=fixture(t);
  save(smc,auto);
  const first=trail()[date][0];
  assert.match(first.rows[0].text,/Teacher C.*staff ID/);
  assert.match(first.rows[1].text,/Teacher B.*lower remaining R/);
  const updated=readRoster(sql);
  updated.days[date].policy.maxComparisons=1;
  writeRoster(sql,updated);
  save(smc,auto);
  const second=trail()[date][1];
  assert.match(second.reference,/search stopped/i);
  assert.match(second.rows[0].text,/search limit/i);
  assert.doesNotMatch(JSON.stringify(second),/no eligible|none eligible/i);
});

test('Archive and shared log use the same server clock and reference when previous releases are hidden',async t=>{
  const {publicationLabel}=await import('../public/roster-publication-label.js');
  const {state,save,trail}=fixture(t);
  save(smc,auto);
  const hidden=save(admin,data=>publish(data,false)).data.archive[0].id;
  save(admin,data=>{
    publish(data);
    data.archive.at(-1).at='2001-01-01T00:00:00.000Z';
  });
  const [log]=state().allocationLogs;
  const releases=trail()[date].filter(row=>row.publication);
  assert.equal(releases.length,2);
  assert.ok(Number.isSafeInteger(log.publishedAt));
  assert.equal(publicationLabel(releases[1]),publicationLabel(log));
  assert.ok(publicationLabel(log).includes(log.id));
  assert.match(publicationLabel(log),/SGT/);
  assert.doesNotMatch(publicationLabel(log),/2001/);
  assert.doesNotMatch(JSON.stringify(state()),new RegExp(hidden));
  assert.equal(publicationLabel({id:'old',at:stamp()}),'Publication old · Time unverified');
});

test('An unfilled period records effective rule checks without leaking the private reasons for other exclusions',t=>{
  const {sql,save,trail}=fixture(t);
  const base=readRoster(sql);
  const day=base.days[date];
  day.policy.employmentRestrictedPeriods={EO:[2]};
  day.staff[2].available='4';
  writeRoster(sql,base);
  const {data}=save(smc,auto);
  assert.equal(data.days[date].assignments.length,1);
  const [empty,filled]=trail()[date][0].rows;
  assert.match(empty.text,/Unfilled.*3 rejected candidate checks.*3 hit employment period restrictions/);
  assert.doesNotMatch(empty.text,/unavailable|absent|Teacher [ABC]|Personal note/i);
  assert.doesNotMatch(filled.text,/employment period restrictions/);
});

test('A saved choice explains its own period, never another period or a private availability reason',t=>{
  const {sql,save,state,trail}=fixture(t);
  const data=readRoster(sql),day=data.days[date];
  Object.assign(day.staff[1],{name:'Not named here',quota:'2',available:'4'});
  day.policy.layers[2].maxTotal=7;
  day.policy.layers[2].maxRelief=null;
  writeRoster(sql,data);
  save(smc,auto);
  const [receipt]=trail()[date];
  const [p2,p4]=receipt.rows;
  assert.match(p2.text,/Selected Teacher C.*1 eligible in this layer.*2 rejected for this period.*2 schedule conflicts/);
  assert.doesNotMatch(p2.text,/Not named here|Teacher A|Personal note|absent|unavailable|peer/i);
  assert.match(p4.text,/2 eligible in this layer.*1 rejected for this period.*1 schedule conflict/);
  assert.match(receipt.reference,/Saved day rules.*2099-01-05.*R gap.*rotation/i);
  assert.match(receipt.reference,/this run.*rank saved for this date or zero.*retained duties.*new picks/i);
  assert.match(receipt.reference,/priority 3.*7 total, no relief limit, 5 consecutive/i);
  const revised=readRoster(sql);
  revised.days[date].policy.layers[2].maxTotal=12;
  revised.days[date].policy.ranking='capacity';
  writeRoster(sql,revised);
  assert.deepEqual(trail()[date][0],receipt);
  save(admin,publish);
  for (const view of [state(staff),state().allocationLogs,revised.runs[0].text])
    assert.doesNotMatch(JSON.stringify(view),/schedule conflict|rank saved for this date|Saved day rules|rejected for this period/i);
  assert.deepEqual(trail(staff),{});
  delete revised.runs[0].review.rules;
  const older=allocationView(sql,revised,smc).allocationTrail[date][0];
  assert.match(older.reference,/No saved rule summary in this review/);
  assert.doesNotMatch(older.reference,/12 total|capacity ranking/i);
});

test('Winning layer evidence separates cap, timetable and schedule checks without identifying rejected teachers',t=>{
  for (const [patch,expected] of [
    [{actualWeeklyCap:4,actualWeeklyOccupied:4},/1 would exceed the weekly cap/],
    [{actualWeeklyCap:4,actualWeeklyOccupied:null,quota:'4'},/1 lacked a verified weekly load/],
    [{employmentCapRequired:true,actualWeeklyCap:null},/1 unverified weekly cap/],
    [{baseline:false},/1 missing baseline/],
    [{available:'4'},/2 schedule conflicts/],
    [{quota:'0'},/1 insufficient R/],
  ]) {
    const {sql,save,trail}=fixture(t);
    const data=readRoster(sql),day=data.days[date];
    day.lessons[0].periods='2';
    Object.assign(day.staff[1],patch);
    writeRoster(sql,data);
    save(smc,auto);
    const [record]=trail()[date];
    assert.match(record.rows[0].text,/Selected Teacher C.*2 rejected for this period/);
    assert.match(record.rows[0].text,expected);
    assert.doesNotMatch(JSON.stringify(record),/Teacher [AB]|Personal note|absent|unavailable|peer/i);
  }
});

test('A retained first period fixes the teacher across a Form block even with a larger competing gap',t=>{
  const {sql,save,trail}=fixture(t);
  const data=readRoster(sql),day=data.days[date];
  day.lessons[0].subject='Form';
  day.lessons[0].periods=day.absences[0].periods='2,3';
  day.staff[2].quota='8';
  day.assignments=[{demandId:display(day)[0].id,origin:'manual',staffId:'B'}];
  writeRoster(sql,data);
  save(smc,auto);
  const [first,next]=trail()[date][0].rows;
  assert.equal(first.retained,true);
  assert.match(next.text,/Selected Teacher B.*Continuity required the teacher already covering P2/);
  assert.match(next.text,/2 outside the final comparison due to continuity/);
  assert.doesNotMatch(next.text,/unchecked|Teacher [AC]\b|Personal note/i);
});

for (const [name,decisions] of [
  ['missing', undefined], ['short', ['Explanation for P4 only']],
  ['extra', ['Explanation 1','Explanation 2','Explanation 3']],
  ['non text', ['Explanation 1',{}]], ['scalar','Explanation 1'],
]) test('Published lessons and releases stay readable when the decision list is '+name,t=>{
  const {sql,save,state}=fixture(t);
  save(smc,auto);
  const id=save(admin,publish).data.archive[0].id;
  const saved=JSON.parse(sql.exec('SELECT detail FROM roster_logs WHERE id=?',id)[0].detail);
  const damaged=JSON.stringify({...saved,decisions});
  sql.exec('UPDATE roster_logs SET detail=? WHERE id=?',damaged,id);
  const report=state().allocationLogs[0].text;
  assert.match(report,/Published by admin/);
  assert.match(report,/P2.*Math/);
  assert.match(report,/P4.*Math/);
  assert.match(report,/Limited evidence/);
  assert.doesNotMatch(report,/Explanation|object Object/);
  save(admin,data=>{
    for (const key of Object.keys(data)) delete data[key];
    data.releaseAbsence={date,id:'absence',periods:[2],confirmed:true};
  });
  const released=state().allocationLogs[0].text;
  assert.match(released,/P4.*Math/);
  assert.match(released,/Limited evidence/);
  assert.doesNotMatch(released,/P2|Explanation|object Object/);
  assert.equal(sql.exec('SELECT detail FROM roster_logs WHERE id=?',id)[0].detail,damaged);
});

test('A missing publication header is explicit in the shared log and reviewer history',t=>{
  const {sql,save,state,trail}=fixture(t);
  save(smc,auto);
  save(admin,publish);
  sql.exec("UPDATE roster_logs SET detail=json_remove(detail,'$.header')");
  assert.match(state().allocationLogs[0].text,/publication details were not recorded/);
  assert.match(trail()[date].at(-1).heading,/publication details were not recorded/);
});

test('Daily history uses the roster date and archive order across month and year boundaries', async ()=>{
  const {dailyAllocationLog}=await import('../public/roster-daily-log.js');
  const row=(date,id,at)=>({date,id,at,text:'GSiS Roster | '+date+' | Publication '+id+'\n'});
  const jan='2027-01-02',feb='2027-02-01',dec='2026-12-31';
  const a=row(jan,'first','2028-04-01'),b=row(jan,'second','2001-01-01');
  const logs=[b,row(feb,'other'),a,row(dec,'year')];
  const result=dailyAllocationLog(logs,jan);
  assert.deepEqual([feb,dec,jan].map(d=>dailyAllocationLog(logs,d).name).sort(),
    ['2026 12Dec 31 - log.txt','2027 01Jan 02 - log.txt','2027 02Feb 01 - log.txt']);
  assert.equal(result.text,dailyAllocationLog([a],jan).text+'\n'+b.text);
  assert.deepEqual(dailyAllocationLog([...logs,a],jan),result);
  assert.throws(()=>dailyAllocationLog([{...a,text:'Private run'}],jan),/Refresh/);
  assert.throws(()=>dailyAllocationLog([...logs,{...a,text:a.text+'Revised'}],jan),/Refresh/);
  assert.throws(()=>dailyAllocationLog(logs,'2027-02-29'),/valid roster date/);
  assert.equal(dailyAllocationLog(logs,'2028-02-29'),null);
});

test('One persistent daily Drive reservation across tabs, lost replies and later publications',t=>{
  const {state,save,drive}=fixture(t,false,'teachers@gsps.edu.sg');
  save(admin,d=>{d.allocationFolderId='staffFolder';});
  save(smc,auto);
  save(admin,publish);
  const initial=state(admin);
  const through=initial.allocationLogs[0].id;
  const reserve={action:'reserve',date,file:'reservedFile',through};
  assert.throws(()=>drive(smc,reserve),/administrator/i);
  assert.throws(()=>drive(admin,{...reserve,through:crypto.randomUUID()}),/visible/i);
  const result=drive(admin,reserve);
  const first=result.data.allocationDaily[date];
  assert.equal(first.file,reserve.file);
  assert.equal(first.pending.through,through);
  assert.equal(state().data.allocationDaily,undefined);
  assert.throws(()=>drive(admin,reserve,initial.revision),/saved changes/);
  assert.throws(()=>drive(admin,reserve),/in progress/);
  assert.throws(()=>save(admin,d=>{delete d.allocationDaily;}),/daily log/i);
  assert.throws(()=>save(admin,d=>{d.allocationDaily[date].file='anotherFile';}),/daily log/i);
  save(smc,publish);
  const receipt={...reserve,action:'verify',ticket:first.pending.ticket};
  assert.throws(()=>drive(admin,{...receipt,file:'anotherFile'}),/reservation/i);
  assert.throws(()=>drive(admin,{...receipt,through:state().allocationLogs[0].id}),/reservation/i);
  const after=drive(admin,receipt);
  assert.deepEqual(after.allocationLogs.map(r=>r.file),['',reserve.file]);
  assert.equal(after.data.allocationDaily[date].through,through);
  const next={...reserve,through:after.allocationLogs[0].id};
  assert.throws(()=>drive(admin,{...next,file:'anotherFile'}),/same file/);
  const second=drive(admin,next).data.allocationDaily[date];
  assert.notEqual(first.pending.ticket,second.pending.ticket);
  assert.throws(()=>drive(admin,receipt),/reservation/);
  save(smc,d=>{d.visibility[date]=false;});
  const done={...next,action:'verify',ticket:second.pending.ticket};
  assert.throws(()=>drive(admin,done),/visible/i);
  save(smc,d=>{d.visibility[date]=true;});
  const complete=drive(admin,done);
  assert.deepEqual(complete.allocationLogs.map(r=>r.file),[reserve.file,reserve.file]);
  assert.deepEqual(complete.data.allocationDrive[through],after.data.allocationDrive[through]);
  assert.throws(()=>drive(admin,next),/already/);
});

test('No daily export reservation without an explicit school reader group',t=>{
  const {state,save,drive}=fixture(t);
  save(admin,d=>{d.allocationFolderId='staffFolder';});
  save(admin,publish);
  const through=state().allocationLogs[0].id;
  assert.throws(()=>drive(admin,{action:'reserve',date,through,file:'reservedFile'}),/staff reader group/i);
  assert.equal(state(admin).data.allocationDaily,undefined);
});
test('A new publication labels exempt and held periods without rewriting the previous daily file',async t=>{
  const {dailyAllocationLog}=await import('../public/roster-daily-log.js');
  const {state,save,sql}=fixture(t);
  const prior=readRoster(sql);
  const day=prior.days[date], [skip,hold]=display(day);
  day.manualNoCover=[skip.id];
  day.noCoverReasons={[skip.id]:'No relief required'};
  day.manualBlank=[hold.id];
  writeRoster(sql,prior);
  save(admin,publish);
  sql.exec("UPDATE roster_logs SET detail=json_remove(detail,'$.showDisposition')");
  const before=dailyAllocationLog(state().allocationLogs,date).text;
  assert.match(before,/Unfilled \| No relief/);
  const run=save(admin,auto).data.runs.at(-1);
  assert.doesNotMatch(run.text,/OPEN \| (No relief|Manual blank)/);
  assert.match(run.text,/Not required \| No relief/);
  assert.match(run.text,/Held \| Manual blank/);
  save(admin,publish);
  const logs=state().allocationLogs;
  assert.match(logs[0].text,/Not required \| No relief/);
  assert.match(logs[0].text,/Held \| Manual blank/);
  assert.ok(dailyAllocationLog(logs,date).text.startsWith(before+'\n'));
});
test('An upload has one dispatch decision, and a reservation alone cannot verify a file',t=>{
  const {state,save,drive}=fixture(t,false,'teachers@gsps.edu.sg');
  save(admin,d=>{d.allocationFolderId='staffFolder';});
  save(admin,publish);
  const through=state(admin).allocationLogs[0].id;
  const command={action:'reserve',date,file:'reservedFile',through,staged:true};
  const entry=drive(admin,command).data.allocationDaily[date];
  const decision={...command,ticket:entry.pending.ticket,action:'begin'};
  assert.equal(entry.pending.phase,'reserved');
  assert.throws(()=>drive(admin,{...decision,action:'verify'}),/Start the reserved/);
  save(smc,d=>{d.visibility[date]=false;});
  assert.throws(()=>drive(admin,decision),/visible/);
  save(smc,d=>{d.visibility[date]=true;});
  assert.equal(drive(admin,decision).data.allocationDaily[date].pending.phase,'writing');
  assert.throws(()=>drive(admin,decision),/Verify the previous/);
  assert.equal(drive(admin,{...decision,action:'verify'}).data.allocationDaily[date].through,through);
});
