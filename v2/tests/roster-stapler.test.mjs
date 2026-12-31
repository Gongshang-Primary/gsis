import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { emptyDay } from '../public/suite-roster-policy.js';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { setupOptions } from '../server/wa-settings.mjs';
import { stapler, applyStapler, guardStapler } from '../server/roster-stapler.mjs';

const date='2099-01-05', other='2099-01-06';
const person=(name,role='user')=>({email:name+'@gsps.edu.sg',role});
const admin=person('admin','admin'), officer=person('smc'), author=person('author'), another=person('second','power');
const now=Date.parse('2099-01-04T14:00:00+08:00');
const denied={status:403}, conflict={status:409};
function timetable(day) {
  return {...emptyDay(day),
    staff:['First','Second','Other'].map((name,i)=>({
      id:'private_'+i,name,group:i===2?'Daily ad hoc':'EO',quota:'6',available:'1-12',
      mobile:'80000000',email:'hidden@gsps.edu.sg',
    })),
    lessons:[{id:'l1',periods:'1-2',teachers:['private_0'],subject:'Art',className:'4A',venue:'Hall',note:'Private'}],
    absences:[{id:'medical',staff:'private_0',periods:'1',note:'Private reason'}],
  };
}
function fixture(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec(query,...args) {
    const rows=db.prepare(query).all(...args);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  function transaction(fn) {
    db.exec('BEGIN');
    try { const value=fn(); db.exec('COMMIT'); return value; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  const data={days:{[date]:timetable(date),[other]:timetable(other)},runs:[],published:{},archive:[],
    onDuty:{[date]:[officer.email,another.email],[other]:[officer.email]}};
  setupOptions(sql);
  sql.exec('CREATE TABLE module_members(module TEXT,email TEXT,role TEXT, PRIMARY KEY(module,email))');
  for (const p of [admin,another]) sql.exec("INSERT INTO module_members VALUES('roster',?,?)",p.email,p.role);
  writeRoster(sql,data);
  const call=(user,action='read',extra={},at=now,revision=1)=>
    transaction(()=>stapler(sql,user,{date,action,...extra},revision,at));
  const acquire=(user=officer,version=0,revision=1,at=now)=>call(user,'acquire',{version,revision},at,revision);
  const activate=(user,command,source=data,revision=1,at=now)=>transaction(()=>{
    const next=applyStapler(sql,source,user,command,revision,at);
    writeRoster(sql,next);
    return next;
  });
  return {sql,data,call,acquire,activate,transaction};
}
function command(state,token=state.token) {
  return {date:state.date,version:state.version,revision:state.revision,token};
}
function confirm(f,user=officer) {
  const start=f.acquire(user);
  const lessons=[{...start.lessons[0],venue:'Room B'}];
  const saved=f.call(user,'save',{...command(start),lessons});
  const confirmed=f.call(user,'confirm',command(saved,start.token));
  return command(confirmed,start.token);
}

test('Only an approved school account sees this date. Sponsors cannot decide for each other',t=>{
  const f=fixture(t);
  for (const invalid of [null,'2099-02-29',{},[date],'2099-01-05T00:00:00Z'])
    assert.throws(()=>f.call(officer,'read',{date:invalid}),{status:400});
  assert.throws(()=>f.call({email:'other@example.org',role:'admin'}),denied);
  const fresh=f.call(author);
  assert.equal(fresh.canRequest,true);
  assert.deepEqual(fresh.staff,[]);
  assert.deepEqual(fresh.lessons,[]);
  assert.throws(()=>f.call(author,'request',{sponsor:author.email}),denied);
  const request=f.call(author,'request',{sponsor:officer.email}).requests[0];
  const accept={id:request.id,decision:'approve'};
  assert.equal(f.call(another).requests.length,0);
  assert.throws(()=>f.call(another,'decide',accept),denied);
  assert.throws(()=>f.call(officer,'decide',{...accept,date:other}),denied);
  assert.throws(()=>f.acquire(author),denied);
  f.call(officer,'decide',accept);
  assert.throws(()=>f.call(officer,'decide',accept),conflict);
  assert.equal(f.call(author,'read',{date:other}).canEdit,false);
  const allowed=f.call(author);
  assert.equal(allowed.canEdit,true);
  assert.equal(allowed.canApply,false);
  assert.deepEqual(allowed.staff.map(p=>p.name),['First','Second']);
  assert.equal(allowed.lessons[0].teachers[0],allowed.staff[0].id);
  assert.doesNotMatch(JSON.stringify(allowed),/private_|Private|medical|80000000|Other|hidden@|absence|quota/);
  assert.notEqual(f.call(admin,'read',{date:other}).staff[0].id,allowed.staff[0].id);
  const cmd=confirm(f,author);
  assert.throws(()=>f.activate(author,cmd),denied);
  f.call(officer,'decide',{id:request.id,decision:'revoke'});
  assert.throws(()=>f.call(author,'renew',cmd),denied);
  assert.equal(f.call(author).history.length,0);
  assert.equal(f.acquire(officer,2).confirmedVersion,2);
});

test('One tab per date. Expired, replaced or released tokens cannot write or unlock',t=>{
  const f=fixture(t), a=f.acquire();
  const old=command(a);
  assert.equal(a.lock.expiresAt,now+120000);
  assert.throws(()=>f.acquire(),conflict);
  assert.throws(()=>f.acquire(admin),conflict);
  assert.doesNotMatch(JSON.stringify(f.call(officer)),new RegExp(a.token));
  assert.throws(()=>f.call(admin,'release',old),conflict);
  assert.equal(f.call(officer,'renew',old,now+70000).lock.expiresAt,now+190000);
  assert.throws(()=>f.acquire(admin,0,1,now+189999),conflict);
  const at=now+190000;
  const b=f.acquire(officer,0,1,at);
  assert.notEqual(a.token,b.token);
  for (const action of ['save','release','renew','confirm','validate','revert'])
    assert.throws(()=>f.call(officer,action,{...old,lessons:a.lessons},at),conflict);
  assert.throws(()=>f.call(officer,'save',{...command(b),lessons:b.lessons},at,2),conflict);
  f.call(officer,'release',command(b),at);
  assert.throws(()=>f.call(officer,'renew',command(b),at),conflict);
  assert.equal(f.acquire(admin,0,2,at).lock.owner,admin.email);
});

test('Rejected requests need a fresh decision. A removed duty sponsor no longer confers planning rights',t=>{
  const f=fixture(t);
  const request=()=>f.call(author,'request',{sponsor:officer.email}).requests[0];
  const old=request();
  f.call(officer,'decide',{id:old.id,decision:'reject'});
  const next=request();
  assert.notEqual(next.id,old.id);
  assert.throws(()=>f.call(admin,'decide',{id:old.id,decision:'approve'}),conflict);
  f.call(admin,'decide',{id:next.id,decision:'approve'});
  const session=f.acquire(author);
  writeRoster(f.sql,{...f.data,onDuty:{[date]:[another.email]}});
  assert.throws(()=>f.call(author,'renew',command(session)),denied);
  assert.equal(f.call(officer).requests.length,0);
  const view=f.call(author);
  assert.equal(view.canRequest,true);
  assert.equal(view.requests[0].status,'expired');
  assert.deepEqual(view.lessons,[]);
});

test('Validate before saving. No hidden fields, unknown teachers, clashes or stale writes',t=>{
  const f=fixture(t), start=f.acquire();
  const send=(action,lessons)=>f.call(officer,action,{...command(start),lessons});
  const row=start.lessons[0];
  for (const patch of [{periods:'40'},{teachers:['private_1']},{teachers:[...row.teachers,...row.teachers]},
    {note:'private'},{suspended:'no'},{subject:''},{id:'not a valid ID'}])
    assert.throws(()=>send('save',[{...row,...patch}]),{status:400});
  assert.throws(()=>send('validate',[row,{...row,id:'l2',periods:'2'}]),/already timetabled/);
  const next=[{...row,suspended:true},{...row,id:'l2',subject:'Math',periods:'2'}];
  const preview=send('validate',next);
  assert.deepEqual(preview.preview,next);
  assert.equal(preview.version,0);
  const saved=send('save',next);
  assert.equal(saved.version,1);
  assert.throws(()=>send('save',next),conflict);
  assert.deepEqual(readRoster(f.sql).days,f.data.days);
  const edited=structuredClone(f.data);
  edited.days[date].lessons[0].venue='New venue';
  writeRoster(f.sql,edited);
  assert.equal(f.call(officer).stale,true);
  assert.throws(()=>f.call(officer,'confirm',{...command(saved,start.token),revision:2},now,2),conflict);
  const reviewed=f.call(officer,'save',{...command(saved,start.token),revision:2,lessons:next},now,2);
  assert.equal(reviewed.stale,false);
  assert.equal(reviewed.baseline[0].venue,'New venue');
});

test('RO03 saves an independent plan. Applying preserves absence, history and baseline for reversal',t=>{
  const f=fixture(t);
  guardStapler(f.sql,f.data,f.data);
  const cmd=confirm(f);
  assert.equal(cmd.version,2);
  assert.throws(()=>f.activate(officer,cmd,f.data,2),conflict);
  const activated=f.activate(officer,cmd);
  assert.deepEqual(activated.days[date].absences,f.data.days[date].absences);
  assert.deepEqual(activated.days[date].staff,f.data.days[date].staff);
  assert.equal(activated.days[date].lessons[0].venue,'Room B');
  assert.deepEqual(activated.days[date].lessons[0].teachers,['private_0']);
  assert.deepEqual(activated.days[other],f.data.days[other]);
  assert.deepEqual(activated.published,{});
  assert.throws(()=>f.activate(officer,cmd),conflict);
  assert.throws(()=>guardStapler(f.sql,activated,f.data),conflict);
  guardStapler(f.sql,activated,{...activated,visibility:{}});
  const open=f.acquire(officer,2,2);
  assert.equal(open.stale,false);
  assert.equal(open.appliedVersion,2);
  assert.equal(open.baseline[0].venue,'Hall');
  const restore={...command(open),targetVersion:0};
  assert.equal(f.call(officer,'preview',restore,now,2).preview[0].venue,'Hall');
  const draft=f.call(officer,'revert',restore,now,2);
  assert.equal(draft.version,3);
  assert.equal(draft.appliedVersion,2);
  assert.equal(draft.confirmedVersion,2);
  assert.equal(readRoster(f.sql).days[date].lessons[0].venue,'Room B');
  assert.throws(()=>f.activate(officer,command(draft,open.token),activated,2),conflict);
  const confirmed=f.call(officer,'confirm',command(draft,open.token),now,2);
  const restored=f.activate(officer,command(confirmed,open.token),activated,2);
  assert.equal(restored.days[date].lessons[0].venue,'Hall');
  assert.equal(f.call(officer).baseline[0].venue,'Hall');
  assert.deepEqual(f.call(officer).history.map(r=>r.kind),['confirm','revert','confirm','save']);
  // Once applied, a deleted import or source day is not needed to recover
  // the confirmed lesson grid or its original teacher labels.
  writeRoster(f.sql,{...restored,days:{[other]:restored.days[other]}});
  const past=f.call(admin);
  assert.equal(past.canEdit,false);
  assert.equal(past.lessons[0].venue,'Hall');
  assert.equal(past.staff.find(p=>p.id===past.lessons[0].teachers[0]).name,'First');
  const pruned=readRoster(f.sql);
  guardStapler(f.sql,pruned,{...pruned,days:{[other]:timetable(other)}});
  assert.throws(()=>guardStapler(f.sql,pruned,restored),conflict);
});

test('Applying refuses contested, started, stale, published or protected days, including hidden publications',t=>{
  const f=fixture(t), cmd=confirm(f);
  for (const patch of [{assignments:[{origin:'manual'}]}, {started:'1'}, {manualNoCover:['lesson']},
    {peerReservations:[{status:'pending'}]}, {lessons:[]}]) {
    const changed=structuredClone(f.data);
    Object.assign(changed.days[date],patch);
    assert.throws(()=>f.activate(officer,cmd,changed),conflict);
  }
  for (const patch of [{published:{[date]:[]}}, {archive:[{date}]},
    {exchange:{requests:[{date,status:'pending'}]}},{exchange:{notes:[{date}]}}])
    assert.throws(()=>f.activate(officer,cmd,{...f.data,...patch}),conflict);
  assert.throws(()=>f.activate(officer,cmd,{...f.data,onDuty:{}}),denied);
  assert.equal(f.sql.exec('SELECT * FROM stapler_applied').length,0);
});

test('A multi-chunk failure rolls back the new plan and retains a usable fenced session',t=>{
  const f=fixture(t), start=f.acquire();
  const lessons=Array.from({length:1200},(_,i)=>({...start.lessons[0],id:'x'+i,
    venue:'🌿'.repeat(55),suspended:true}));
  const save=()=>f.call(officer,'save',{...command(start),lessons});
  f.sql.exec("CREATE TRIGGER fail BEFORE INSERT ON stapler_chunks WHEN NEW.seq=1 BEGIN SELECT RAISE(ABORT,'storage unavailable'); END");
  assert.throws(save,/storage unavailable/);
  assert.equal(f.call(officer).version,0);
  f.sql.exec('DROP TRIGGER fail');
  save();
  const stored=f.call(officer);
  assert.equal(stored.version,1);
  assert.deepEqual(stored.lessons,lessons);
  f.sql.exec('DELETE FROM stapler_chunks WHERE seq=1');
  assert.throws(()=>f.call(officer),conflict);
});

test('Suite.run authenticates, fences and audits STAPLER activation with the Roster revision',async t=>{
  const {Suite}=await import('../server/suite.mjs');
  const f=fixture(t);
  const suite=new Suite(f.sql,{ADMIN_EMAILS:admin.email+',second@gsps.edu.sg'});
  f.sql.exec('CREATE TABLE publications(data TEXT)');
  f.sql.exec('CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const run=(operation,body)=>f.transaction(()=>suite.run('roster',operation,admin,{expectedActor:admin.email,...body}));
  assert.throws(()=>run('stapler',{expectedActor:author.email,date,action:'read'}),denied);
  const open=run('stapler',{date,action:'acquire',version:0,revision:0});
  const saved=run('stapler',{...command(open),action:'save',lessons:[{...open.lessons[0],className:'5B'}]});
  const confirmed=run('stapler',{...command(saved,open.token),action:'confirm'});
  const apply={applyStapler:command(confirmed,open.token)};
  assert.throws(()=>run('save',{revision:0,data:{...apply,days:{}}}));
  f.sql.exec("CREATE TRIGGER fail_save BEFORE INSERT ON suite_history BEGIN SELECT RAISE(ABORT,'write failed'); END");
  assert.throws(()=>run('save',{revision:0,data:apply}),/write failed/);
  assert.equal(readRoster(f.sql).days[date].lessons[0].className,'4A');
  assert.equal(run('stapler',{date,action:'read'}).appliedVersion,null);
  f.sql.exec('DROP TRIGGER fail_save');
  const result=run('save',{revision:0,data:apply});
  assert.equal(result.revision,1);
  assert.equal(result.data.days[date].lessons[0].className,'5B');
  assert.match(f.sql.exec("SELECT action FROM suite_history WHERE module='roster'")[0].action,/STAPLER/);
  result.data.days[date].lessons=[];
  assert.throws(()=>run('save',{revision:1,data:result.data}),conflict);
  assert.equal(readRoster(f.sql).days[date].lessons[0].className,'5B');
});
