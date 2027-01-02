import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runRecovery } from '../scripts/roster-recovery.mjs';
import { Suite } from '../server/suite.mjs';
import { emptyDay, display, schedule } from '../public/suite-roster-policy.js';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { carryAcknowledgements, reviewedHours } from '../server/suite-roster-ack.mjs';
import { stapler, applyStapler } from '../server/roster-stapler.mjs';
import { saveTimetable } from '../server/roster-public-timetable.mjs';
import { captureDailyReport } from '../server/roster-daily-report.mjs';
import { rememberBaseline } from '../server/roster-baselines.mjs';
import { recordAllocationLogs } from '../server/roster-allocation-log.mjs';
import {preferences,savePreferences} from '../server/wa-settings.mjs';
import {setupDispatch} from '../server/wa.mjs';

const date='2099-01-05', other='2099-01-06', now=Date.parse('2099-01-03T09:00:00+08:00');
const admin={role:'admin',email:'example.admin@gsps.edu.sg'};
const tool=fileURLToPath(new URL('../scripts/roster-recovery.mjs',import.meta.url));
const marker='NEVER_PRINT_THIS_RECORD';

function fixture(t, count=2, modify=()=>{}, cards=()=>[], parkForm=false,prepare=()=>{},sponsored=false) {
  const dir=mkdtempSync(join(tmpdir(),'roster-recovery-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const original=join(dir,'source.sqlite'), copy=join(dir,'backup.sqlite'), witness=join(dir,'manifest.json');
  const db=new DatabaseSync(original);
  try {
    // Commit the entire synthetic school once before sealing its closed file.
    db.exec('BEGIN');
    const sql={exec(query,...args) {
      const rows=db.prepare(query).all(...args);
      rows.toArray=()=>rows.slice();
      return rows;
    }};
    const suite=new Suite(sql,{ADMIN_EMAILS:admin.email+',example.other@gsps.edu.sg'});
    db.exec("CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT);"+
      "INSERT INTO suite_documents VALUES ('roster',0,'{}'),('calendar',91,'{}')");
    const day=emptyDay(date);
    day.staff=['First','Second'].map((name,i)=>({id:'t'+i,name,group:'EO',quota:'5',available:'1-12'}));
    day.lessons=[{id:'l1',className:'4A',subject:'Art',venue:'Hall',teachers:['t0'],periods:'1-2'}];
    if (parkForm) day.lessons.push({...day.lessons[0],id:'l2',teachers:['t1'],className:'4B'});
    day.absences=[{id:'a1',staff:'t0',periods:'1',note:marker}];
    const reports=Array.from({length:count},(_,i)=>({
      id:crypto.randomUUID(),date,email:'teacher'+i+'@gsps.edu.sg',by:admin.email,periods:[1],start:'',end:'',
    }));
    let data={days:{[date]:day,[other]:emptyDay(other)},runs:[],published:{},archive:[],
      visibility:{},absenceCalendar:reports,onDuty:{[date]:[admin.email]}};
    rememberBaseline(sql,admin,{date,week:'odd',staffIds:['t0','t1']},data.days);
    writeRoster(sql,data);
    const editor=sponsored ? {role:'user',email:'planner@gsps.edu.sg'} : admin;
    const action=(action,params,user=editor)=>stapler(sql,user,{date,action,revision:0,...params},0,now);
    if (sponsored) {
      const {id}=action('request',{sponsor:admin.email}).requests[0];
      action('decide',{id,decision:'approve',allowApply:true},admin);
    }
    const afterApply=prepare(sql);
    const opened=action('acquire',{version:0,copyLessons:true});
    const {token}=opened;
    if (parkForm) opened.lessons[1].pit=true;
    action('save',{version:0,token,lessons:[...opened.lessons,...cards(opened.lessons[0],opened.staff)]});
    const {schoolPeriodStarts:reviewedStarts,planGrant,venueImpact}=action('confirm',{version:1,token});
    data=applyStapler(sql,data,editor,{date,version:2,revision:0,token,reviewedStarts,
      ...(sponsored && {planGrant,venueReview:venueImpact})},0,now);
    if (sponsored) action('decide',{id:planGrant,decision:'revoke'},admin);
    afterApply?.();
    const applied=data.days[date];
    if (parkForm) assert.deepEqual(applied.appliedRecess.forms.map(row=>row.name),['4A','4B']);
    applied.assignments=[{demandId:schedule(applied).demands[0].id,staffId:'t1',origin:'manual'}];
    data.runs.push({id:crypto.randomUUID(),date,at:new Date(now).toISOString(),selections:[]});
    for (const day of [date,other]) {
      const rows=display(data.days[day]),record={id:crypto.randomUUID(),date:day,at:new Date(now).toISOString(),rows};
      const next={...data,archive:[...data.archive,record],published:{...data.published,[day]:rows},
        visibility:{...data.visibility,[day]:day===date}};
      saveTimetable(sql,data,next);
      captureDailyReport(sql,data,next,admin,now);
      carryAcknowledgements(sql,data,next);
      recordAllocationLogs(sql,data,next,admin,1,{});
      data=next;
    }
    writeRoster(sql,data);
    const id=data.archive[0].id;
    sql.exec('INSERT INTO wa_ack VALUES(?,?,?)',id,'t1',now);
    suite.run('roster','report',admin,{requestId:crypto.randomUUID(),revision:0,expectedActor:admin.email,
      absenceEntry:{alias:admin.email,date:other,periods:[2]}});
    for (const status of ['queued','sending','uncertain','rejected','delivered'])
      sql.exec('INSERT INTO wa_jobs(id,status,payload) VALUES(?,?,?)',crypto.randomUUID(),status,marker);
    sql.exec('INSERT INTO wa_retry VALUES(?,?,?,?)','retry','job',now,marker);
    sql.exec('INSERT INTO wa_receipts VALUES(?,?,?,?,?)','provider',1,'sent',marker,now);
    sql.exec('INSERT INTO stapler_locks VALUES(?,?,?,?)',other,admin.email,marker,now);
    sql.exec('CREATE TABLE roster_external_links(digest TEXT,binding TEXT)');
    sql.exec('INSERT INTO roster_external_links VALUES(?,?)','digest',marker);
    db.exec("CREATE TABLE roster_slots(slot INTEGER PRIMARY KEY, target TEXT, outcome TEXT);"+
      "INSERT INTO roster_slots VALUES (100,'2099-01-05','saved')");
    modify(db,sql);
    db.exec('COMMIT');
  } finally {
    db.close();
  }
  copyFileSync(original,copy);
  const call=(...args)=>{
    const result=spawnSync(process.execPath,[tool,...args],{encoding:'utf8',env:{TZ:'Asia/Singapore'}});
    assert.doesNotMatch(result.stdout+result.stderr,/NEVER_PRINT_THIS_RECORD|@gsps|2099-01-0|teacher\d|private\.sqlite/);
    return result;
  };
  const inspect=()=>call('inspect',original);
  const seal=()=>{
    const scanned=inspect();
    assert.equal(scanned.status,0,scanned.stderr);
    writeFileSync(witness,scanned.stdout,{mode:0o600});
    return JSON.parse(scanned.stdout);
  };
  return {dir,original,copy,witness,inspect,seal,run:()=>call('rehearse',copy,witness)};
}

function stopped(result) {
  assert.equal(result.status,1);
  assert.equal(result.stdout,'');
  assert.match(result.stderr,/Roster recovery stopped/);
}

test('A later revocation retains the original sponsored confirmation and application in recovery',async t=>{
  for (const change of ['', 'UPDATE stapler_grants SET firstVersion=1',
    "UPDATE stapler_sponsored_actions SET actor='other@gsps.edu.sg' WHERE kind='apply'",
    "UPDATE stapler_requests SET day='2099-01-06'"]) {
    const f=fixture(t,2,db=>{if (change) db.exec(change);},()=>[],false,()=>{},true);
    writeFileSync(f.witness,JSON.stringify(await runRecovery(['inspect',f.original])));
    const rehearsal=runRecovery(['rehearse',f.copy,f.witness]);
    if (change) await assert.rejects(rehearsal,/Roster recovery stopped at baseline and STAPLER/);
    else assert.equal((await rehearsal).restore.appliedDays,1);
  }
});

const planningCards=lesson=>[
  {...lesson,id:'parked',pit:true,periods:''},
  {...lesson,id:'class',mat:'class',periods:'4',teachers:[],subject:'Assembly',suspended:true},
  {...lesson,id:'teacher',mat:'teacher',periods:'5',subject:'Duty',suspended:true},
  {id:'break',recess:true,defaultPeriods:'3',periods:'3',suspended:false,
    subject:'Recess',className:'4A',venue:'',teachers:[]},
];

for (const [name,cards] of [
  ['Pit',lesson=>planningCards(lesson).slice(0,1)],
  ['mats',lesson=>planningCards(lesson).slice(1,3)],
  ['recess and suspension cards',planningCards],
  ['cover links',(lesson,staff)=>[{...lesson,id:'covered',periods:'3',teachers:[staff[1].id],coverFor:lesson.teachers}]],
]) test('STAPLER rehearsal keeps '+name+' in history and compares only applied lessons',async t=>{
  const f=fixture(t,2,undefined,cards);
  writeFileSync(f.witness,JSON.stringify(await runRecovery(['inspect',f.original])));
  const result=await runRecovery(['rehearse',f.copy,f.witness]);
  assert.equal(result.restore.appliedDays,1);
});

test('Recovery can verify two short periods replacing one even after school times change',async t=>{
  function timing(sql,split) {
    setupDispatch(sql);
    const settings=preferences(sql);
    settings.timing.periodStarts[9]=split ? '11:15' : '11:30';
    settings.timing.periodStarts[10]=split ? '11:30' : '12:00';
    savePreferences(sql,settings);
  }
  const f=fixture(t,2,undefined,lesson=>[
    {...planningCards(lesson)[3],defaultPeriods:'6',periods:'8,9'},
  ],false,sql=>{
    timing(sql,true);
    return ()=>timing(sql,false);
  });
  writeFileSync(f.witness,JSON.stringify(await runRecovery(['inspect',f.original])));
  const result=await runRecovery(['rehearse',f.copy,f.witness]);
  assert.equal(result.restore.appliedDays,1);
});

test('Recovery checks a standalone draft with no staff, forty periods and a long class mat',async t=>{
  for (const edit of [null,['$.ends[0]','07:00'],['$.lessons[0].subject','A'.repeat(241)]]) {
    const f=fixture(t,2,(db,sql)=>{
      const date='2099-01-12', times=Array.from({length:41},(_,i)=>
        String(7+Math.floor(i/4)).padStart(2,'0')+':'+String((i%4)*15).padStart(2,'0'));
      const {token}=stapler(sql,admin,{date,action:'acquire',version:0,revision:1,blank:true,standalone:true,
        name:'Science Day',starts:times.slice(0,-1),ends:times.slice(1),endOfDayMinutes:1020},1,now);
      stapler(sql,admin,{date,action:'save',version:0,revision:1,token,lessons:[
        {id:'class',mat:'class',periods:'39',className:'4A',teachers:[],subject:'A'.repeat(240),suspended:true},
      ]},1,now);
      sql.exec('UPDATE stapler_locks SET rowid=9223372036854775806 WHERE day=?',date);
      if (edit) sql.exec('UPDATE stapler_chunks SET content=json_set(content,?,?) WHERE day=? AND version=1',...edit,date);
    });
    writeFileSync(f.witness,JSON.stringify(await runRecovery(['inspect',f.original])));
    const run=runRecovery(['rehearse',f.copy,f.witness]);
    if (edit) await assert.rejects(run,/Roster recovery stopped at baseline and STAPLER/);
    else assert.equal((await run).restore.versions,5);
  }
});

test('Rehearsal rejects an applied version with unlinked staff or nonstandard hours',async t=>{
  for (const edit of ['guest','member','hours']) {
    const f=fixture(t,2,(db,sql)=>{
      const plan=JSON.parse(sql.exec('SELECT content FROM stapler_chunks WHERE version=2')[0].content);
      if (edit==='guest') plan.staff[0].guest=true;
      else if (edit==='member') plan.members[0].guest=true;
      else Object.assign(plan,{starts:['08:00','08:30','09:00'],ends:['08:30','09:00','09:30'],endOfDayMinutes:570});
      sql.exec('UPDATE stapler_chunks SET content=? WHERE version=2',JSON.stringify(plan));
    });
    writeFileSync(f.witness,JSON.stringify(await runRecovery(['inspect',f.original])));
    await assert.rejects(runRecovery(['rehearse',f.copy,f.witness]),/Roster recovery stopped at baseline and STAPLER/);
  }
});

test('Recovery preserves forms from an earlier upload and detects missing applied supervision',async t=>{
  for (const damaged of [false,true]) {
    const f=fixture(t,2,db=>{
      if (damaged) db.exec("UPDATE suite_roster_data SET content=json_remove(content,'$.appliedRecess.forms[1]') WHERE part='day/2099-01-05'");
    },undefined,true);
    writeFileSync(f.witness,JSON.stringify(await runRecovery(['inspect',f.original])));
    const run=runRecovery(['rehearse',f.copy,f.witness]);
    if (damaged) await assert.rejects(run,/Roster recovery stopped at baseline and STAPLER/);
    else assert.equal((await run).restore.appliedDays,1);
  }
});

for (const [name,index,path,value] of [
  ['missing Pit teacher',0,'teachers[0]','missing'],
  ['active class mat',1,'suspended',false],
  ['teacher mat without a teacher',2,'teachers',[]],
  ['invalid recess period',3,'periods','999'],
]) test('STAPLER rehearsal rejects a damaged draft with '+name,async t=>{
  const f=fixture(t,2,db=>db.prepare("UPDATE stapler_chunks SET content=json_set(content,?,json(?)) WHERE version=1")
    .run('$.lessons[1].'+path,JSON.stringify(value)),lesson=>[planningCards(lesson)[index]]);
  writeFileSync(f.witness,JSON.stringify(await runRecovery(['inspect',f.original])));
  await assert.rejects(runRecovery(['rehearse',f.copy,f.witness]),/Roster recovery stopped at baseline and STAPLER/);
});

test('Offline rehearsal restores a complete dated Roster and holds all dispatch material',t=>{
  const f=fixture(t,511,(db,sql)=>{
    sql.exec('CREATE TABLE IF NOT EXISTS contact_legacy_accounts(staff TEXT PRIMARY KEY,email TEXT NOT NULL)');
    sql.exec('INSERT INTO contact_legacy_accounts VALUES(?,?)',marker,admin.email);
    sql.exec('INSERT INTO wa_retry_attempts VALUES(?,?)',marker,'attempt');
    sql.exec('INSERT INTO wa_venue_review VALUES(1,?,?)',now-3600000,now);
  });
  const before=readFileSync(f.original);
  const manifest=f.seal();
  assert.equal(manifest.tables.suite_documents.count,1);
  assert.equal(manifest.tables.roster_absence_rows.count,512);
  assert.equal(manifest.tables.roster_slots.count,1);
  assert.equal(manifest.tables.wa_ack.count,1);
  for (const name of ['wa_jobs','wa_retry','wa_retry_attempts','wa_receipts','wa_venue_review','stapler_locks','roster_external_links','contact_legacy_accounts']) {
    assert.ok(manifest.isolated[name].count);
    assert.equal(manifest.tables[name],undefined);
  }
  const result=f.run();
  assert.equal(result.status,0,result.stderr);
  const report=JSON.parse(result.stdout);
  assert.deepEqual(report.jobsHeld,{queued:1,sending:1,uncertain:1,rejected:1,other:1});
  assert.equal(report.rehearsalDispatchEnabled,false);
  assert.equal(report.productionApproved,false);
  assert.deepEqual(report.restore,{revision:1,days:2,assignments:1,runs:1,reports:512,receipts:1,storage:'indexed',
    publications:2,visibleDays:1,hiddenDays:1,archivedTimetables:2,publicationsWithoutTimetable:0,
    baselines:1,versions:3,appliedDays:1,inlineRehearsal:512,currentRoundTrip:true});
  assert.deepEqual(readFileSync(f.original),before);
  assert.deepEqual(readFileSync(f.copy),before);
  assert.deepEqual(readdirSync(f.dir).sort(),['backup.sqlite','manifest.json','source.sqlite']);
});

test('Inline reports, earlier receipts, legacy STAPLER aliases and old notice manifests remain readable',t=>{
  const f=fixture(t,2,(db,sql)=>{
    db.exec("DROP TABLE wa_venue_review; DROP TABLE wa_retry_attempts; DROP TABLE stapler_grid; DROP TABLE stapler_grid_accounts; DROP TABLE stapler_grid_required;"+
      "UPDATE roster_report_receipts SET payload=json_extract(payload,'$.payload');"+
      "UPDATE suite_roster_data SET content=json_remove(content,'$.noticeIndex') WHERE part='index';"+
      // Releases from before version zero also predate the source label.
      "UPDATE roster_public_timetables SET content=json_remove(content,'$.baselineSource');"+
      "DELETE FROM stapler_versions WHERE version=0; DELETE FROM stapler_chunks WHERE version=0");
    const plan=JSON.parse(sql.exec('SELECT content FROM stapler_chunks WHERE version=1')[0].content);
    for (const member of plan.members) sql.exec('INSERT INTO stapler_aliases VALUES(?,?,?)',date,member.id,member.alias);
    delete plan.members;
    plan.baseline=plan.lessons;
    sql.exec('UPDATE stapler_chunks SET content=?',JSON.stringify(plan));
  });
  f.seal();
  const result=f.run();
  assert.equal(result.status,0,result.stderr);
  assert.equal(JSON.parse(result.stdout).restore.storage,'inline');
});

test('Changed job payload or independent inventory blocks rehearsal before any restore',t=>{
  const f=fixture(t);
  const manifest=f.seal();
  manifest.tables.suite_history.count++;
  writeFileSync(f.witness,JSON.stringify(manifest));
  stopped(f.run());
  f.seal();
  const db=new DatabaseSync(f.copy);
  db.exec("UPDATE wa_jobs SET payload='changed' WHERE status='queued'");
  db.close();
  const before=readFileSync(f.copy);
  stopped(f.run());
  assert.deepEqual(readFileSync(f.copy),before);
});

test('Reject missing witness, open WAL, new Roster tables and unsupported formats',t=>{
  const f=fixture(t);
  stopped(f.run());
  writeFileSync(f.original+'-wal','x');
  stopped(f.inspect());
  rmSync(f.original+'-wal');
  const db=new DatabaseSync(f.original);
  db.exec('CREATE TABLE roster_future_jobs(secret TEXT)');
  db.close();
  stopped(f.inspect());
  writeFileSync(f.original,'BEGIN; SELECT '+marker);
  stopped(f.inspect());
});

for (const [name,query,step] of [
  ['missing part',"DELETE FROM suite_roster_data WHERE part LIKE 'run/%'",'stored records'],
  ['orphan part',"INSERT INTO suite_roster_data VALUES ('day/orphan',0,'{}')",'stored records'],
  ['damaged indexed report key',"UPDATE roster_absence_rows SET id='wrong' WHERE rowid=1",'report identities'],
  ['invalid assignment',"UPDATE suite_roster_data SET content=json_set(content,'$.assignments[0].staffId','missing') WHERE part='day/2099-01-05'",'day assignments'],
  ['missing receipt audit',"DELETE FROM suite_history WHERE module='roster'",'audit and role'],
  ['lost receipt',"DELETE FROM roster_report_receipts",'report identities'],
  ['corrupt receipt',"UPDATE roster_report_receipts SET payload='NEVER_PRINT_THIS_RECORD'",'report identities'],
  ['hidden snapshot drift',"UPDATE suite_roster_data SET content='[{}]' WHERE part='publish/2099-01-06'",'publications'],
  ['unknown predecessor',"UPDATE roster_visible_prior SET prior='other'",'publications'],
  ['incomplete comparison grid',"UPDATE roster_public_timetables SET content=json_remove(content,'$.baseline.lessons') WHERE date='2099-01-05'",'publications'],
  ['wrong comparison date',"UPDATE roster_public_timetables SET content=json_set(content,'$.baseline.date','2099-01-06') WHERE date='2099-01-05'",'publications'],
  ['incorrect comparison source',"UPDATE roster_public_timetables SET content=json_set(content,'$.baselineSource','upload') WHERE date='2099-01-05'",'publications'],
  ['comparison source on ordinary day',"UPDATE roster_public_timetables SET content=json_set(content,'$.baselineSource','working') WHERE date='2099-01-06'",'publications'],
  ['orphan timetable',"UPDATE roster_public_timetables SET date='2099-01-04'",'publications'],
  ['missing acknowledgement target',"UPDATE wa_ack SET publication='missing'",'publications'],
  ['baseline with a different first week',"UPDATE roster_baselines SET week='even'",'baseline and STAPLER'],
  ['baseline outside its dates',"UPDATE roster_baselines SET start='2099-01-12',finish='2099-01-16'",'baseline and STAPLER'],
  ['baseline without a lesson teacher',"UPDATE roster_baseline_parts SET content=json_set(content,'$.days[0].lessons[0].teachers',json('[]'))",'baseline and STAPLER'],
  ['invalid baseline period',"UPDATE roster_baseline_parts SET content=json_set(content,'$.days[0].lessons[0].periods','999')",'baseline and STAPLER'],
  ['empty baseline',"UPDATE roster_baseline_parts SET content=json_set(content,'$.days',json('[]')); UPDATE roster_baselines SET sources='[]'",'baseline and STAPLER'],
  ['changed saved teacher count',"UPDATE roster_baseline_versions SET teachers=3",'baseline and STAPLER'],
  ['invalid saved validity',"UPDATE roster_baseline_versions SET finish='2000-01-01'",'baseline and STAPLER'],
  ['lost reuse source',"INSERT INTO roster_baseline_reuse VALUES('2099-01-06','missing','2098-12-30','one')",'baseline and STAPLER'],
  ['weekday mismatch on reuse',"INSERT INTO roster_baseline_reuse SELECT '2099-01-06',id,start,'one' FROM roster_baselines",'baseline and STAPLER'],
  ['absent reuse target',"INSERT INTO roster_baseline_reuse SELECT '2099-01-12',id,start,'one' FROM roster_baselines",'baseline and STAPLER'],
  ['bad baseline sequence',"UPDATE roster_baseline_parts SET seq=1",'baseline and STAPLER'],
  ['changed source form',"UPDATE stapler_chunks SET content=json_set(content,'$.classSource.forms',json('[{\"name\":\"4Z\",\"level\":4}]')) WHERE version=0",'baseline and STAPLER'],
  ['invalid source period',"UPDATE stapler_chunks SET content=json_set(content,'$.classSource.defaults.4',json('[99]')) WHERE version=0",'baseline and STAPLER'],
  ['draft supplies another class source',"UPDATE stapler_chunks SET content=json_set(content,'$.classSource',json('{}')) WHERE version=1",'baseline and STAPLER'],
  ['orphan STAPLER comment',"INSERT INTO stapler_comments VALUES('absent','approved','Trial')",'baseline and STAPLER'],
  ['orphan STAPLER grant',"INSERT INTO stapler_grants VALUES('absent',0,NULL,NULL)",'baseline and STAPLER'],
  ['unapproved STAPLER activation',"INSERT INTO stapler_activation_grants VALUES('absent')",'baseline and STAPLER'],
  ['unlinked sponsored application',"INSERT INTO stapler_sponsored_actions SELECT day,version,'apply','absent',actor,at FROM stapler_applied",'baseline and STAPLER'],
  ['unlinked STAPLER name',"INSERT INTO stapler_names VALUES('2080-12-25','Trial','admin',1)",'baseline and STAPLER'],
  ['unconfirmed application',"UPDATE stapler_applied SET version=1",'baseline and STAPLER'],
  ['missing required grid without account links',"DELETE FROM stapler_grid_accounts; DELETE FROM stapler_grid",'baseline and STAPLER'],
  ['missing STAPLER history',"DELETE FROM stapler_chunks WHERE version=1",'baseline and STAPLER'],
  ['unknown STAPLER cover alias',"UPDATE stapler_chunks SET content=json_set(content,'$.lessons[0].coverFor',json_array('missing')) WHERE version=1",'baseline and STAPLER'],
  ['wrong applied break version',"UPDATE suite_roster_data SET content=json_set(content,'$.appliedRecess.version',7) WHERE part='day/2099-01-05'",'baseline and STAPLER'],
  ['unknown applied break',"UPDATE suite_roster_data SET content=json_set(content,'$.appliedRecess.breaks[0].className','4Z') WHERE part='day/2099-01-05'",'baseline and STAPLER'],
  ['breaks on another date',"UPDATE suite_roster_data SET content=json_set(content,'$.appliedRecess',json('{}')) WHERE part='day/2099-01-06'",'baseline and STAPLER'],
  ['STAPLER drift',"UPDATE stapler_chunks SET content=json_set(content,'$.lessons[0].subject','Changed') WHERE version=2",'baseline and STAPLER'],
]) test('A matching witness cannot hide '+name,async t=>{
  const f=fixture(t,name==='damaged indexed report key'?511:2,db=>db.exec(query));
  const manifest=await runRecovery(['inspect',f.original]);
  writeFileSync(f.witness,JSON.stringify(manifest));
  const before=readFileSync(f.copy);
  await assert.rejects(runRecovery(['rehearse',f.copy,f.witness]),new RegExp('Roster recovery stopped at '+step));
  assert.deepEqual(readFileSync(f.copy),before);
});

// Generate the comparison, hold and inherited reminder key through the real
// writer. A new witness over damaged data must not make it recoverable.
function timingBasis(sql,mode) {
  sql.exec("INSERT INTO contact_profiles VALUES('t1',?)",JSON.stringify({
    directoryName:'Second',email:'second@gsps.edu.sg',mobile:'80000000'}));
  let data=readRoster(sql);
  const day=data.days[date];
  day.absences[0].periods='1-2';
  day.assignments=schedule(day).demands.map(d=>({demandId:d.id,staffId:'t1',origin:'manual'}));
  function publish() {
    const id=crypto.randomUUID(), rows=display(day);
    const next={...data,published:{...data.published,[date]:rows},
      archive:[...data.archive,{id,date,rows,at:new Date(now).toISOString()}]};
    saveTimetable(sql,data,next);
    recordAllocationLogs(sql,data,next,admin,1,{});
    carryAcknowledgements(sql,data,next);
    writeRoster(sql,next);
    data=next;
    return id;
  }
  const first=publish();
  if (mode==='acknowledged') sql.exec("INSERT INTO wa_ack VALUES(?,'t1',?)",first,now);
  const starts=JSON.parse(sql.exec('SELECT detail FROM roster_logs WHERE id=?',first)[0].detail)
    .periodTimes.map(time=>time.slice(0,5));
  if (mode==='unknown') sql.exec("UPDATE roster_logs SET detail=json_remove(detail,'$.periodTimes') WHERE id=?",first);
  starts[3]='08:45';
  sql.exec('INSERT OR REPLACE INTO wa_preferences VALUES(1,?)',JSON.stringify({timing:{periodStarts:starts}}));
  const second=publish();
  if (mode==='reviewed') reviewedHours(sql,date,second,['t1']);
  if (mode==='repeated') publish();
  if (mode==='mixed') {
    day.assignments=day.assignments.slice(1);
    publish();
  }
  const all=JSON.parse(sql.exec('SELECT origins FROM roster_duty_basis WHERE day=?',date)[0].origins);
  const origin=all[0][1];
  if (mode==='reviewed') assert.ok(origin.reviewedAt);
  else assert.equal(origin.held,true);
  if (mode==='unknown') assert.equal(origin.hours[0].before,'');
  else if (mode==='acknowledged') assert.deepEqual(origin.inherited[1],{acknowledged:true});
  else if (mode==='mixed') assert.equal(origin.inherited,undefined);
  else assert.equal(origin.inherited[1].id,first);
  return all;
}

for (const [name,damage] of [
  ['legacy'],['without reasons'],['held'],['reviewed'],['unknown'],['acknowledged'],['repeated'],['mixed'],
  ['hold with no hours',o=>delete o.hours],
  ['invalid before',o=>o.hours[0].before='??'],
  ['wrong before',o=>o.hours[0].before='08:01 to 08:32'],
  ['wrong after',o=>o.hours[0].after='08:01 to 08:32'],
  ['duplicate period',o=>o.hours.push(o.hours[0])],
  ['another period',o=>o.hours[0].period=7],
  ['another previous publication',o=>o.previous.publication='missing'],
  ['missing inherited origin',o=>o.inherited[1].id='missing'],
  ['invented inherited receipt',o=>o.inherited[1]={acknowledged:true}],
  ['invalid inherited timestamp',o=>o.inherited[1].at='?'],
  ['conflicting inherited key',o=>o.inherited[2]=o.inherited[1]],
  ['changed published account',(o,sql)=>sql.exec("UPDATE roster_personal_links SET email='new@gsps.edu.sg' WHERE publication=?",o.id)],
  ['held and reviewed',o=>o.reviewedAt=new Date(now).toISOString()],
  ['unreviewed timing change',o=>delete o.held],
  ['short allocation evidence',(_,sql)=>sql.exec("UPDATE roster_logs SET detail=json_remove(detail,'$.decisions[0]')")],
  ['wrong allocation evidence type',(_,sql)=>sql.exec("UPDATE roster_logs SET detail=json_set(detail,'$.decisions[0]',17)")],
  ['damaged officer list',(_,sql)=>sql.exec("UPDATE roster_logs SET detail=json_set(detail,'$.assignedBy',json_array(null))")],
  ['unmatched officer',(_,sql)=>sql.exec("UPDATE roster_logs SET detail=json_set(detail,'$.assignedBy',json_array(json_array('missing','Someone')))")],
  ['invalid log visibility',(_,sql)=>sql.exec("UPDATE roster_logs SET shared=2")],
  ['overlapping intervals',(_,sql)=>sql.exec("UPDATE roster_logs SET detail=json_set(detail,'$.periodTimes[3]','08:26 to 09:00')")],
  ['invalid frozen intervals',(_,sql)=>sql.exec("UPDATE roster_logs SET detail=json_set(detail,'$.periodTimes[3]','08:45 to 08:10')")],
  ['short clock list',(_,sql)=>sql.exec("UPDATE roster_logs SET detail=json_remove(detail,'$.periodTimes[3]')")],
]) test('Duty timing recovery · '+name,async t=>{
  const f=fixture(t,2,(db,sql)=>{
    if (name==='legacy') return db.exec("UPDATE roster_logs SET detail=json_remove(detail,'$.periodTimes')");
    const all=timingBasis(sql,name);
    if (name==='without reasons') return db.exec("UPDATE roster_logs SET detail=json_remove(detail,'$.decisions','$.assignedBy')");
    if (!damage) return;
    damage(all[0][1],sql);
    sql.exec('UPDATE roster_duty_basis SET origins=? WHERE day=?',JSON.stringify(all),date);
  });
  const manifest=await runRecovery(['inspect',f.original]);
  writeFileSync(f.witness,JSON.stringify(manifest));
  const run=runRecovery(['rehearse',f.copy,f.witness]);
  if (damage) await assert.rejects(run,/stopped at publications/);
  else assert.equal((await run).restore.currentRoundTrip,true);
});

test('Rehearse private peer replies without revealing their contents or requiring them in earlier backups',async t=>{
  for (const status of ['legacy','declined','pending','orphan','empty','oversize']) {
    const f=fixture(t,2,(db,sql)=>{
      if (status==='legacy') return db.exec('DROP TABLE roster_peer_replies');
      const id=crypto.randomUUID();
      const reply=status==='empty' ? ' ' : status==='oversize' ? 'x'.repeat(2001) : marker;
      sql.exec('INSERT INTO roster_peer_replies VALUES(?,?)',id,reply);
      if (status==='orphan') return;
      const request={id,date,status:status==='pending'?'pending':'declined',fromEmail:admin.email,toEmail:'recipient@gsps.edu.sg'};
      sql.exec("UPDATE suite_roster_data SET content=json_set(content,'$.other.exchange',json(?)) WHERE part='index'",
        JSON.stringify({requests:[request],notes:[]}));
    });
    const manifest=await runRecovery(['inspect',f.original]);
    assert.equal(manifest.tables.roster_peer_replies?.count,status==='legacy'?undefined:1);
    writeFileSync(f.witness,JSON.stringify(manifest));
    const run=runRecovery(['rehearse',f.copy,f.witness]);
    if (status==='legacy' || status==='declined') {
      const result=await run;
      assert.equal(result.restore.currentRoundTrip,true);
      assert.doesNotMatch(JSON.stringify([manifest,result]),/NEVER_PRINT_THIS_RECORD|@gsps/);
    } else await assert.rejects(run,/stopped at private peer replies/);
  }
});

test('Personal links must use aliases in their own publication and preserve private absence periods',async t=>{
  for (const variant of ['legacy','linked','no lessons','opening','issued baseline','altered baseline clock','bad opening','wrong grid','unknown teacher','duplicate email','duplicate period','bad period','extra fields']) {
    const f=fixture(t,2,(db,sql)=>{
      if (variant==='legacy') return db.exec('DROP TABLE roster_personal_links');
      const [{publication}]=sql.exec('SELECT publication FROM roster_public_timetables WHERE date=?',date);
      const link={alias:'T20990105_1',baseline:'T20990105_1',absent:[0,16,39]};
      if (variant==='no lessons') { delete link.alias; delete link.baseline; }
      if (variant==='opening') link.openingR=2.5;
      if (variant==='issued baseline' || variant==='altered baseline clock') {
        const {initialStarts}=JSON.parse(sql.exec('SELECT content FROM stapler_chunks WHERE version=0 AND day=?',date)[0].content);
        link.baselineTimes=initialStarts.map((start,p)=>start+' to '+(initialStarts[p+1] || '15:30'));
        if (variant==='altered baseline clock') link.baselineTimes[3]='08:31 to 09:00';
      }
      if (variant==='bad opening') link.openingR=101;
      if (variant==='wrong grid') link.baseline='T20990106_1';
      if (variant==='unknown teacher') link.alias='T20990105_9';
      if (variant==='duplicate period') link.absent=[1,1];
      if (variant==='bad period') link.absent=[40];
      if (variant==='extra fields') link.note=marker;
      const add=(staff,detail)=>sql.exec('INSERT INTO roster_personal_links VALUES(?,?,?,?)',
        publication,staff,'first@gsps.edu.sg',JSON.stringify(detail));
      add('t0',link);
      if (variant==='duplicate email') add('t1',{absent:[]});
    });
    const manifest=await runRecovery(['inspect',f.original]);
    writeFileSync(f.witness,JSON.stringify(manifest));
    const run=runRecovery(['rehearse',f.copy,f.witness]);
    if (['legacy','linked','no lessons','opening','issued baseline'].includes(variant)) {
      assert.equal(manifest.tables.roster_personal_links?.count,variant==='legacy'?undefined:1);
      const result=await run;
      assert.equal(result.restore.currentRoundTrip,true);
      assert.doesNotMatch(JSON.stringify([manifest,result]),/NEVER_PRINT_THIS_RECORD|@gsps|T20990105/);
    } else await assert.rejects(run,/stopped at publications/);
  }
});

test('Private ordinary lessons must match the exact imported teacher and date on restore',async t=>{
  for (const variant of ['known','empty','unavailable','wrong teacher','changed','extra','STAPLER']) {
    const f=fixture(t,2,(db,sql)=>{
      const lesson={className:'4A',subject:'Original',venue:'Hall',periods:'1-2'};
      rememberBaseline(sql,admin,{date:other,week:'odd',staffIds:['t0','t1']},
        {[other]:{lessons:[{...lesson,id:'source',teachers:['t0']}]}});
      const [{publication}]=sql.exec('SELECT publication FROM roster_public_timetables WHERE date=?',
        variant==='STAPLER'?date:other);
      if (variant==='changed') lesson.subject='Different';
      if (variant==='extra') lesson.note=marker;
      const usual=variant==='unavailable'?null:variant==='empty'?[]:[lesson];
      sql.exec('INSERT INTO roster_personal_links VALUES(?,?,?,?)',publication,
        ['empty','wrong teacher'].includes(variant)?'t1':'t0','first@gsps.edu.sg',JSON.stringify({absent:[],usual}));
    });
    const manifest=await runRecovery(['inspect',f.original]);
    writeFileSync(f.witness,JSON.stringify(manifest));
    const run=runRecovery(['rehearse',f.copy,f.witness]);
    if (['known','empty','unavailable'].includes(variant)) {
      const result=await run;
      assert.equal(result.restore.currentRoundTrip,true);
      assert.doesNotMatch(JSON.stringify([manifest,result]),/NEVER_PRINT_THIS_RECORD|Original|@gsps/);
    } else await assert.rejects(run,/stopped at publications/);
  }
});

function dailyReceipt(sql,status='claimed') {
  const at=Date.parse(date+'T08:00:00+08:00');
  const [original]=sql.exec('SELECT publication FROM roster_daily_originals WHERE day=?',date);
  const version=crypto.randomUUID(), people=1;
  const plan={version,authorisedBy:admin.email,automatic:true,time:'08:00',subject:'Daily Updates',
    recipients:[{id:'recipient',email:'recipient@gsps.edu.sg'}]};
  sql.exec('INSERT INTO roster_daily_settings VALUES(?,?)',date,JSON.stringify(plan));
  sql.exec('INSERT INTO roster_daily_mail VALUES(?,?,?,?,?,?,?)',date,crypto.randomUUID(),original.publication,version,people,status,at);
  sql.exec('INSERT INTO roster_daily_activity VALUES(?,?,?,?,?,?,?)',date,at,admin.email,'Mail claimed',original.publication,version,people);
  if (status!=='claimed') sql.exec('INSERT INTO roster_daily_activity VALUES(?,?,?,?,?,?,?)',
    date,at,'relay@gsps.edu.sg','Mail '+status,original.publication,version,people);
}

test('Recovery preserves daily mail receipts in every state without activating the relay, including older backups',async t=>{
  for (const status of ['claimed','blocked','uncertain','accepted','legacy']) {
    const f=fixture(t,2,(db,sql)=>status==='legacy'?db.exec('DROP TABLE roster_daily_mail'):dailyReceipt(sql,status));
    const manifest=await runRecovery(['inspect',f.original]);
    assert.equal(manifest.tables.roster_daily_mail?.count,status==='legacy'?undefined:1);
    writeFileSync(f.witness,JSON.stringify(manifest));
    const result=await runRecovery(['rehearse',f.copy,f.witness]);
    assert.equal(result.rehearsalDispatchEnabled,false);
    assert.doesNotMatch(JSON.stringify(result),/@gsps|recipient@|2099-/);
  }
});

for (const [name,query] of [
  ['unknown status',"UPDATE roster_daily_mail SET status='delivered'"],
  ['wrong original',"UPDATE roster_daily_mail SET publication='unrelated'"],
  ['invalid count',"UPDATE roster_daily_mail SET people=50"],
  ['missing receipt',"DELETE FROM roster_daily_mail"],
  ['missing audit',"DELETE FROM roster_daily_activity WHERE action='Mail claimed'"],
  ['unsafe automatic recipient',"UPDATE roster_daily_settings SET content=json_set(content,'$.recipients[0].email','outside@example.test')"],
]) test('Recovery stops on daily mail '+name,async t=>{
  const f=fixture(t,2,(db,sql)=>{dailyReceipt(sql,'uncertain');db.exec(query);});
  const manifest=await runRecovery(['inspect',f.original]);
  writeFileSync(f.witness,JSON.stringify(manifest));
  await assert.rejects(runRecovery(['rehearse',f.copy,f.witness]),/stopped at publications/);
});

const period=()=>({id:crypto.randomUUID(),from:date,to:other,emails:[admin.email],weekdays:false,exclude:other});
for (const [name,periods,valid] of [
  ['linked dates and exclusions',()=>[period()],true],
  ['different teams on excluded dates',()=>[period(),{...period(),from:other,exclude:'',emails:['other@gsps.edu.sg']}],true],
  ['missing linked date',()=>[{...period(),exclude:''}],false],
  ['mismatched team',()=>[{...period(),emails:['other@gsps.edu.sg']}],false],
  ['two owners of the same date',()=>[period(),period()],false],
  ['repeated team member',()=>[{...period(),emails:[admin.email,admin.email]}],false],
  ['duplicate period ID',()=>{const row=period();return [row,{...row,from:other,exclude:''}];},false],
  ['invalid duty range',()=>[{...period(),to:'2099-04-31'}],false],
]) test('Duty period recovery checks '+name,async t=>{
  const f=fixture(t,2,(_,sql)=>{
    const [record]=sql.exec("SELECT content FROM suite_roster_data WHERE part='index'");
    const index=JSON.parse(record.content);
    index.other.dutyPeriods=periods();
    if (index.other.dutyPeriods.some(row=>row.from===other))
      index.other.onDuty[other]=index.other.dutyPeriods.at(-1).emails;
    sql.exec("UPDATE suite_roster_data SET content=? WHERE part='index'",JSON.stringify(index));
  });
  const manifest=await runRecovery(['inspect',f.original]);
  writeFileSync(f.witness,JSON.stringify(manifest));
  const restore=runRecovery(['rehearse',f.copy,f.witness]);
  if (valid) assert.equal((await restore).restore.currentRoundTrip,true);
  else await assert.rejects(restore,/stopped at duty periods/);
});


test('Saved templates support a single week, skipped opening week and full terms without current Deploy staff', async t=>{
  const f=fixture(t,2,(_db,sql)=>{
    const day={lessons:[{id:'l1',className:'4A',subject:'Math',teachers:['prior'],periods:'1-2'}]};
    const add=(date,through,week,days)=>rememberBaseline(sql,admin,
      {date,through,week,days,staffIds:['prior']},Object.fromEntries(days.map(d=>[d.date,day])));
    add('2026-12-31','2027-01-01','single',[
      {date:'2026-12-31',week:'single'},{date:'2027-01-01',week:'single'}]);
    add('2027-01-04','2027-01-15','even',[{date:'2027-01-11',week:'odd'}]);
    add('2027-01-04','2027-03-26','odd',[
      {date:'2027-01-04',week:'odd'},{date:'2027-03-26',week:'even'}]);
  });
  f.seal();
  const before=readFileSync(f.copy);
  const result=f.run();
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(readFileSync(f.copy),before);
});

test('Offline recovery checks the reviewed timetable parity after a skipped school week', t=>{
  const f=fixture(t,2,(_db,sql)=>{
    const target='2099-01-12';
    rememberBaseline(sql,admin,{date,through:target,week:'odd',staffIds:['t0'],
      weekParity:{[target]:'odd'},days:[{date:target,week:'odd'}]},
      {[target]:{lessons:[{id:'sample',subject:'Art',className:'4A',periods:'1',teachers:['t0']}]}});
  });
  f.seal();
  const result=f.run();
  assert.equal(result.status,0,result.stderr);
  assert.equal(JSON.parse(result.stdout).restore.baselines,2);
});

function reportWithInstructions(sql,text=marker) {
  const suite=new Suite(sql,{ADMIN_EMAILS:admin.email+',example.other@gsps.edu.sg'});
  const email='first@gsps.edu.sg';
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)','t0',JSON.stringify({directoryName:'First',email}));
  const lesson=suite.run('roster','arrangements',admin,{
    expectedActor:admin.email,date,email,periods:[2]}).lessons[0];
  suite.run('roster','report',admin,{expectedActor:admin.email,revision:1,requestId:crypto.randomUUID(),
    absenceEntry:{date,alias:email,periods:[2],plan:[{date,email,period:2,lessonId:lesson.id,review:lesson.review,text}]}});
}

test('recovery retains the separate instruction author audit without printing accounts or lesson text',async t=>{
  const f=fixture(t,2,(db,sql)=>{
    reportWithInstructions(sql);
  });
  const manifest=await runRecovery(['inspect',f.original]);
  assert.equal(manifest.tables.roster_instruction_versions.count,1);
  writeFileSync(f.witness,JSON.stringify(manifest));
  const result=await runRecovery(['rehearse',f.copy,f.witness]);
  assert.equal(result.rehearsalDispatchEnabled,false);
  assert.doesNotMatch(JSON.stringify(result),/@gsps|NEVER_PRINT_THIS_RECORD/);
});

test('Recovery keeps reuse pointers with saved baseline times and verified rooms',async t=>{
  const f=fixture(t,2,(db,sql)=>{
    const date='2098-12-30', staff=[{id:'t0',name:'First'}];
    const lessons=[{id:'l1',className:'4A',subject:'Art',venue:'Hall',teachers:['t0'],periods:'1-2'}];
    rememberBaseline(sql,admin,{date,week:'even',staffIds:['t0']},{[date]:{
      lessons,staff,baselineRecess:{4:[6,7],5:[]},formClasses:[{name:'4A',level:4,venue:'Room A'}],
    }});
    db.exec("INSERT INTO roster_baseline_reuse SELECT '2099-01-06',id,start,'one' FROM roster_baselines WHERE start='2098-12-30'");
  });
  writeFileSync(f.witness,JSON.stringify(await runRecovery(['inspect',f.original])));
  const result=await runRecovery(['rehearse',f.copy,f.witness]);
  assert.equal(result.restore.appliedDays,1);
});

for (const [label,mutation] of [
  ['omission with saved text',"UPDATE roster_report_receipts SET payload=json_set(payload,'$.expected[0].instructionsNA',json('true')) WHERE revision=2"],
  ['oversized lesson text',"UPDATE roster_report_receipts SET payload=json_set(payload,'$.expected[0].plan[0].text',printf('%08001d',1)) WHERE revision=2"],
  ['different report owner',"UPDATE roster_arrangement_links SET detail=json_set(detail,'$.owner','other@gsps.edu.sg')"],
  ['invented recipient',"UPDATE roster_arrangement_links SET detail=json_set(detail,'$.recipient','t1')"],
  ['different note editor',"UPDATE roster_instruction_versions SET editor='different@gsps.edu.sg'"],
  ['unrecorded replacement',"UPDATE roster_instruction_versions SET action='revised'"],
  ['invalid absence link',"INSERT INTO roster_absence_accounts VALUES ('2099-01-05','a','t0','not a school login')"],
]) test('rehearsal blocks private report mismatches even with a matching witness · '+label,async t=>{
  const f=fixture(t,2,(db,sql)=>{
    reportWithInstructions(sql);
    db.exec('CREATE TABLE IF NOT EXISTS roster_absence_accounts(date TEXT,id TEXT,staff TEXT,email TEXT,PRIMARY KEY(date,id))');
    db.exec(mutation);
  });
  const manifest=await runRecovery(['inspect',f.original]);
  assert.equal(manifest.tables.roster_arrangement_links.count,1);
  writeFileSync(f.witness,JSON.stringify(manifest));
  await assert.rejects(runRecovery(['rehearse',f.copy,f.witness]),/stopped at report identities and receipts/);
});

for (const [label,damage] of [
  ['with its original unselected labels',''],
  ['with missing parts','DELETE FROM roster_baseline_patterns'],
  ['with an extra orphan','INSERT INTO roster_baseline_patterns SELECT \'other\',seq,content FROM roster_baseline_patterns'],
  ['with an altered unselected label',"UPDATE roster_baseline_patterns SET content=replace(content,'NEVER_PRINT_THIS_RECORD','NEVER_PRINT_THIS_RECORX')"],
  ['with changed staff links',"UPDATE roster_baseline_parts SET content=replace(content,'Linked Teacher','Another Person')"],
]) test('Rehearse a complete source '+label,async t=>{
  const f=fixture(t,2,(db,sql)=>{
    const target='2099-01-12';
    const slots=['odd','even'].flatMap(week=>[1,2,3,4,5].map(weekday=>({week,weekday,runs:[]})));
    slots[4].runs=[[0,2,3,marker,'4B','','']];
    slots[5].runs=[[0,1,1,'Math','4A','','']];
    const sourcePattern={version:1,layoutMode:'odd-even',maxPeriod:16,teacherCount:1,slots,
      timing:{startMinutes:420,periodMinutes:30,endOfDayMinutes:810}};
    rememberBaseline(sql,admin,{date:target,week:'even',staffIds:['t0'],maxPeriod:16,sourcePattern},
      {[target]:{staff:[{id:'t0',name:'Linked Teacher'}],
        lessons:[{id:'asc_0_1',subject:'Math',className:'4A',periods:'1',teachers:['t0']}]}});
    if (damage) db.exec(damage);
  });
  const manifest=await runRecovery(['inspect',f.original]);
  writeFileSync(f.witness,JSON.stringify(manifest));
  // Even a newly sealed damaged copy must not pass semantic recovery.
  if (damage) await assert.rejects(runRecovery(['rehearse',f.copy,f.witness]),/baseline and STAPLER/);
  else {
    const result=await runRecovery(['rehearse',f.copy,f.witness]);
    assert.equal(result.restore.baselines,2);
    assert.doesNotMatch(JSON.stringify(result),/Linked Teacher|NEVER_PRINT_THIS_RECORD/);
  }
});

test('An older backup without the optional complete source table rehearses dated baselines',async t=>{
  const f=fixture(t,2,db=>db.exec('DROP TABLE roster_baseline_patterns'));
  writeFileSync(f.witness,JSON.stringify(await runRecovery(['inspect',f.original])));
  const result=await runRecovery(['rehearse',f.copy,f.witness]);
  assert.equal(result.restore.baselines,1);
});

test('Rehearse private opening receipts and stop on a lost receipt or altered cutoff',t=>{
  for (const damage of [null,'DELETE FROM roster_opening_history',
      "UPDATE roster_opening_history SET detail=json_set(detail,'$.command.through','2099-01-03')"]) {
    const f=fixture(t,2,(db,sql)=>{
      const suite=new Suite(sql,{ADMIN_EMAILS:admin.email+',example.other@gsps.edu.sg'});
      suite.run('roster','save',admin,{revision:1,expectedActor:admin.email,data:{openingBalance:{
        requestId:crypto.randomUUID(),confirmed:true,date,through:'2099-01-04',reason:marker,
        edits:[{id:'t0',field:'given',before:'',after:'3',source:'manual',dated:false,reference:''}],
      }}});
      if (damage) db.exec(damage);
    });
    f.seal();
    const result=f.run();
    if (damage) stopped(result);
    else assert.equal(result.status,0,result.stderr);
  }
});

test('offline recovery rehearses omission, long private notes, instruction history and an indexed calendar below 512',async t=>{
  const f=fixture(t,2,(db,sql)=>{
    reportWithInstructions(sql,marker.padEnd(8000,'課'));
    const suite=new Suite(sql,{ADMIN_EMAILS:admin.email+',example.other@gsps.edu.sg'});
    for (const [i,extra] of [{generalNote:marker.padEnd(8000,'學')},{generalNote:marker.padEnd(8000,'學')},{instructionsNA:true}].entries()) {
      suite.run('roster','report',admin,{requestId:crypto.randomUUID(),revision:i+2,expectedActor:admin.email,
        absenceEntry:{alias:'staff'+i,date,until:'2099-02-05',periods:[0],...extra}});
    }
  });
  writeFileSync(f.witness,JSON.stringify(await runRecovery(['inspect',f.original])));
  const result=await runRecovery(['rehearse',f.copy,f.witness]);
  assert.equal(result.restore.reports,100);
  assert.equal(result.restore.receipts,5);
  assert.equal(result.restore.storage,'indexed');
  assert.equal(result.restore.inlineRehearsal,100);
  assert.equal(result.restore.currentRoundTrip,true);
  assert.equal(result.rehearsalDispatchEnabled,false);
  assert.doesNotMatch(JSON.stringify(result),/課|學|@gsps|NEVER_PRINT_THIS_RECORD/);
});

for (const [label,change] of [
  ['unselected period', hours=>{ hours[3]='08:30 to 09:00'; }],
  ['modified but valid interval', hours=>{ hours[2]='08:05 to 08:30'; }],
  ['reversed interval', hours=>{ hours[2]='08:35 to 08:30'; }],
  ['missing snapshot', (_,row)=>{ delete row.periodTimes; }],
]) test('Recovery rejects changed report hours with a matching witness · '+label,async t=>{
  const f=fixture(t,2,(db,sql)=>{
    const [receipt]=sql.exec('SELECT payload FROM roster_report_receipts WHERE revision=1');
    const saved=JSON.parse(receipt.payload);
    const [row]=saved.expected;
    change(row.periodTimes,row);
    sql.exec('UPDATE roster_report_receipts SET payload=? WHERE revision=1',JSON.stringify(saved));
  });
  writeFileSync(f.witness,JSON.stringify(await runRecovery(['inspect',f.original])));
  await assert.rejects(runRecovery(['rehearse',f.copy,f.witness]),/stopped at report identities and receipts/);
});

test('offline recovery keeps proposal link revisions separate from the original teaching note',async t=>{
  const f=fixture(t,2,(_db,sql)=>{
    const roster=readRoster(sql);
    // Make the actual applied staff verifiable. A saved period string
    // cannot establish a valid colleague link in a restored school.
    const teachers=roster.days[date].staff.map(p=>({id:'deploy'+p.id,staffId:p.id,status:'Deploy',ttbName:p.name}));
    sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify({teachers}));
    roster.visibility[date]=false;
    writeRoster(sql,roster);
    reportWithInstructions(sql);
    sql.exec('INSERT INTO contact_profiles VALUES(?,?)','t1',JSON.stringify({directoryName:'Second',email:'second@gsps.edu.sg'}));
    const suite=new Suite(sql,{ADMIN_EMAILS:admin.email+',example.other@gsps.edu.sg'});
    for (const [revision,choice] of [[2,{staffId:'t1'}],[3,{remove:true}]]) {
      const row=readRoster(sql).absenceCalendar.at(-1);
      const {id,email,periods}=row;
      const {review}=suite.run('roster','arrangements',admin,{
        expectedActor:admin.email,date,email,periods,reportId:id,editProposals:true});
      const {period,lessonId,lessonDetails}=row.plan[0];
      const changes=[{period,lessonId,lessonDetails,...choice}];
      suite.run('roster','report',admin,{expectedActor:admin.email,revision,requestId:crypto.randomUUID(),
        before:row,absenceEntry:{id,proposals:{review,changes}}});
    }
  });
  const manifest=await runRecovery(['inspect',f.original]);
  assert.equal(manifest.tables.roster_instruction_versions.count,1);
  assert.equal(manifest.tables.roster_arrangement_links.count,3);
  writeFileSync(f.witness,JSON.stringify(manifest));
  const result=await runRecovery(['rehearse',f.copy,f.witness]);
  assert.equal(result.restore.receipts,4);
  assert.equal(result.rehearsalDispatchEnabled,false);
  assert.doesNotMatch(JSON.stringify(result),/@gsps|NEVER_PRINT_THIS_RECORD/);
});

test('Recovery accepts a report whose remaining and newly added periods use different original bells',async t=>{
  const {preferences}=await import('../server/wa-settings.mjs');
  const f=fixture(t,511,(_,sql)=>{
    const suite=new Suite(sql,{ADMIN_EMAILS:admin.email+',example.other@gsps.edu.sg'});
    const before=readRoster(sql).absenceCalendar.at(-1);
    assert.deepEqual(before.periodTimes,{2:'08:00 to 08:30'});
    const settings=preferences(sql);
    settings.timing.periodStarts[3]='08:45';
    // Recovery jobs deliberately contain opaque markers. Change only the
    // synthetic settings here, without asking dispatch to parse those jobs.
    sql.exec('INSERT OR REPLACE INTO wa_preferences VALUES(1,?)',JSON.stringify(settings));
    const saved=suite.run('roster','report',admin,{requestId:crypto.randomUUID(),revision:1,expectedActor:admin.email,
      before,absenceEntry:{alias:before.email,date:before.date,id:before.id,periods:[2,3]}});
    assert.deepEqual(saved.rows.at(-1).periodTimes,{2:'08:00 to 08:30',3:'08:45 to 09:00'});
  });
  writeFileSync(f.witness,JSON.stringify(await runRecovery(['inspect',f.original])));
  const result=await runRecovery(['rehearse',f.copy,f.witness]);
  assert.equal(result.restore.currentRoundTrip,true);
  assert.equal(result.restore.storage,'indexed');
  assert.equal(result.restore.receipts,2);
});

for (const count of [2,511]) for (const route of ['full','full then report','missing'])
  test('Recovery checks retained report hours across both save paths · '+route+' · '+count,async t=>{
    const f=fixture(t,count,(_,sql)=>{
      const suite=new Suite(sql,{ADMIN_EMAILS:admin.email+',example.other@gsps.edu.sg'});
      const before=readRoster(sql).absenceCalendar.at(-1);
      const input={id:before.id,alias:before.email,date:before.date,periods:[2,3]};
      const report=(revision,prior,absenceEntry)=>suite.run('roster','report',admin,{
        expectedActor:admin.email,revision,requestId:crypto.randomUUID(),before:prior,absenceEntry,
      });
      if (route==='missing') {
        report(1,before,input);
        const data=readRoster(sql);
        assert.ok(data.absenceCalendar.at(-1).periodTimes[2]);
        delete data.absenceCalendar.at(-1).periodTimes;
        writeRoster(sql,data);
        sql.exec("UPDATE roster_report_receipts SET payload=json_remove(payload,'$.expected[0].periodTimes') WHERE revision=2");
      } else {
        suite.run('roster','save',admin,{expectedActor:admin.email,revision:1,data:{absenceEntry:input}});
        const saved=readRoster(sql).absenceCalendar.at(-1);
        assert.deepEqual(saved.periodTimes,{2:'08:00 to 08:30',3:'08:30 to 09:00'});
        assert.equal(sql.exec('SELECT action FROM suite_history WHERE revision=2')[0].action,'save');
        if (route==='full then report') report(2,saved,{...input,periods:[2,3,4]});
      }
    });
    writeFileSync(f.witness,JSON.stringify(await runRecovery(['inspect',f.original])));
    const restore=runRecovery(['rehearse',f.copy,f.witness]);
    if (route==='missing') await assert.rejects(restore,/stopped at report identities and receipts/);
    else assert.equal((await restore).restore.currentRoundTrip,true);
  });

test('Recovery accepts optional planning form levels and rejects a custom class or damaged level',async t=>{
  for (const form of [{name:'Orchid',level:4},{name:'Orchid',level:7},{name:'4 Dance',level:4}]) {
    const f=fixture(t,2,db=>db.prepare("UPDATE stapler_chunks SET content=json_set(content,"+
      "'$.emptyClasses',json_array('Orchid'),'$.customClasses',json_array('4 Dance'),'$.formLevels',json_array(json(?))) WHERE version=1")
      .run(JSON.stringify(form)));
    writeFileSync(f.witness,JSON.stringify(await runRecovery(['inspect',f.original])));
    const run=runRecovery(['rehearse',f.copy,f.witness]);
    if (form.name==='Orchid' && form.level===4) assert.equal((await run).restore.appliedDays,1);
    else await assert.rejects(run,/Roster recovery stopped at baseline and STAPLER/);
  }
});

test('Rehearsal checks date receipts against the matching move and recovered version',async t=>{
  for(const damage of ['', 'move','recover']) {
    const f=fixture(t,2,(db,sql)=>{
      const date='2099-01-12', destination='2099-01-13';
      const run=(action,version,extra={})=>stapler(sql,admin,{date,action,version,revision:1,
        previousName:'Science Day',requestId:crypto.randomUUID(),...extra},1,now);
      const {token}=run('acquire',0,{blank:true,standalone:true,name:'Science Day'});
      run('release',0,{token});
      run('movePlan',0,{destination});
      run('restorePlan',1);
      run('resetPlan',2);
      run('recoverPlan',3,{targetVersion:2,reviewedArchive:true});
      if (damage==='move') sql.exec("UPDATE stapler_chunks SET content=json_set(content,'$.dateReceipt.destination',?) WHERE day=? AND version=1",other,date);
      if (damage==='recover') sql.exec("UPDATE stapler_chunks SET content=json_set(content,'$.dateReceipt.targetVersion',1) WHERE day=? AND version=4",date);
    });
    writeFileSync(f.witness,JSON.stringify(await runRecovery(['inspect',f.original])));
    const run=runRecovery(['rehearse',f.copy,f.witness]);
    if (damage) await assert.rejects(run,/Roster recovery stopped at baseline and STAPLER/);
    else assert.equal((await run).restore.versions,9);
  }
});
for (const [label,damage] of [
  ['original',null],
  ['missing receipt','DELETE FROM roster_manual_receipts'],
  ['wrong editor',"UPDATE roster_manual_receipts SET actor='other@gsps.edu.sg'"],
  ['missing allocation entry','DELETE FROM roster_edits WHERE revision IN (SELECT revision FROM roster_manual_receipts)'],
  ['altered choice',"UPDATE roster_manual_receipts SET command=json_set(command,'$[1].action','resume')"],
  ['detached audit',"UPDATE roster_manual_receipts SET receipt=json_set(receipt,'$.event.heading','different')"],
]) test('isolated restore links the exact manual clearance to its audit and editor · '+label,async t=>{
  const f=fixture(t,2,(db,sql)=>{
    const suite=new Suite(sql,{ADMIN_EMAILS:admin.email+',example.other@gsps.edu.sg'});
    const before=suite.run('roster','state',admin);
    const demandId=schedule(readRoster(sql).days[date]).demands[0].id;
    const id=crypto.randomUUID();
    const result=suite.run('roster','save',admin,{expectedActor:admin.email,expectedRole:admin.role,
      revision:before.revision,data:{manualCell:{date,id,action:'clear',staffId:null,demandId}}});
    assert.equal(result.manualReceipt.id,id);
    if (damage) db.exec(damage);
  });
  const manifest=await runRecovery(['inspect',f.original]);
  writeFileSync(f.witness,JSON.stringify(manifest));
  const check=runRecovery(['rehearse',f.copy,f.witness]);
  if (damage) await assert.rejects(check,/stopped at manual decision receipts/);
  else assert.equal((await check).restore.appliedDays,1);
});
test('A recovered split must match its exact parent, period and applied revision',async t=>{
  for (const [path,value] of [['',''],['slots[0][2]','other'],['slots[0][1]',5],['version',0],['from',1]]) {
    const f=fixture(t,2,db=>{
      if (path) db.prepare("UPDATE suite_roster_data SET content=json_set(content,?,?) WHERE part='day/2099-01-05'")
        .run('$.staplerOrigins.'+path,value);
    },lesson=>{
      lesson.periods='1';
      return [{...lesson,id:'newCard',periods:'2',venue:'New room'}];
    });
    writeFileSync(f.witness,JSON.stringify(await runRecovery(['inspect',f.original])));
    const rehearsal=runRecovery(['rehearse',f.copy,f.witness]);
    if (path) await assert.rejects(rehearsal,/Roster recovery stopped at baseline and STAPLER/);
    else assert.equal((await rehearsal).restore.appliedDays,1);
  }
});
for (const [label,damage] of [
  ['intact'],
  ['different action',"UPDATE roster_manual_receipts SET command=json_set(command,'$[1].action','assign')"],
  ['missing agreement',"UPDATE roster_manual_receipts SET receipt=json_remove(receipt,'$.agreement')"],
  ['different consent',"UPDATE roster_manual_receipts SET receipt=json_set(receipt,'$.agreement.id','other')"],
  ['different teacher',"UPDATE roster_manual_receipts SET receipt=json_set(receipt,'$.before.staffId','p2')"],
  ['altered number of charges',"UPDATE roster_manual_receipts SET receipt=json_set(receipt,'$.accounting[0].after.charged',2)"],
]) test('restoring a peer replacement checks its acceptance and one period transfer · '+label,async t=>{
  const f=fixture(t,2,(db,sql)=>{
    const suite=new Suite(sql,{ADMIN_EMAILS:admin.email+',example.other@gsps.edu.sg'});
    const date='2099-01-14',day=emptyDay(date);
    const staff=['p0','p1','p2'];
    const person=id=>({role:'user',email:id+'@gsps.edu.sg'});
    for (const id of staff) {
      sql.exec('INSERT INTO contact_profiles VALUES(?,?)',id,JSON.stringify({directoryName:id,directoryStatus:'Active',email:person(id).email}));
      day.staff.push({id,name:id,group:'EO',available:'1-12',quota:'5'});
    }
    day.lessons=[{id:'art',className:'5C',subject:'Art',venue:'Hall',teachers:['p0'],periods:'2-3'},
      {id:'math',className:'5D',subject:'Math',venue:'Room',teachers:['p1'],periods:'4'},
      {id:'eng',className:'5D',subject:'EL',venue:'Room',teachers:['p2'],periods:'5'}];
    const data=readRoster(sql);
    data.days[date]=day;
    sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify({
      name:'Synthetic',revision:3,teachers:staff.map(id=>({id,staffId:id,status:'Deploy',ttbName:id})),
      groups:[],subjects:[{id:'EL',short:'EL'}],loads:[{level:'P1',EL:'10'}],
      ip:{assignments:staff.map(id=>({rowId:'1'+id,teacherId:id,level:'P1',subjectId:'EL'}))}
    }));
    rememberBaseline(sql,admin,{date,week:'even',staffIds:staff},data.days);
    writeRoster(sql,data);
    const state=user=>suite.run('roster','state',user);
    const save=(actor,data,check)=>suite.run('roster','save',actor,{expectedActor:actor.email,
      expectedRole:actor.role,revision:state(actor).revision,data},check);
    const who=person('p0');
    const response=suite.run('roster','report',who,{requestId:crypto.randomUUID(),revision:state(who).revision,
      expectedActor:who.email,absenceEntry:{date,alias:who.email,periods:[2,3]}});
    const report=response.rows.find(r=>r.email===who.email);
    save(admin,{confirmRelief:{date,id:report.id,staffId:'p0',periods:[2,3],confirmed:true}});
    const block=state(who).exchange[date].blocks[0];
    const id=block.id;
    const [request]=save(person('p0'),{lessonAction:{date,action:'ask',id,recipientId:'p1'}}).exchange[date].requests;
    save(person('p1'),{lessonAction:{date,action:'accept',id:request.id}});
    const manualCell={date,demandId:schedule(readRoster(sql).days[date]).demands[0].id,id:crypto.randomUUID(),action:'replacePeer',staffId:'p2'};
    const receipt=save(admin,{manualCell},choice=>assert.ok(choice.review)).manualReceipt;
    assert.deepEqual(receipt.agreement.retainedPeriods,[3]);
    if (damage) db.exec(damage);
  });
  const manifest=await runRecovery(['inspect',f.original]);
  writeFileSync(f.witness,JSON.stringify(manifest));
  const check=runRecovery(['rehearse',f.copy,f.witness]);
  if (damage) await assert.rejects(check,/stopped at manual decision receipts/);
  else assert.equal((await check).restore.appliedDays,1);
});
