import test from 'node:test';
import { Suite } from '../server/suite.mjs';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { display, emptyDay, schedule } from '../public/suite-roster-policy.js';
import { publishedTimetable, saveTimetable } from '../server/roster-public-timetable.mjs';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import {setupDispatch} from '../server/wa.mjs';
import {preferences,savePreferences,setupOptions} from '../server/wa-settings.mjs';
import { stapler, applyStapler, guardStapler, originalGrid } from '../server/roster-stapler.mjs';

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
  const acquire=(user=officer,version=0,revision=1,at=now)=>call(user,'acquire',{version,revision,
    ...(!sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='stapler_versions'").length ||
      !sql.exec('SELECT 1 FROM stapler_versions WHERE day=?',date).length ? {copyLessons:true} : {})},at,revision);
  const activate=(user,command,source=data,revision=1,at=now)=>transaction(()=>{
    const next=applyStapler(sql,source,user,command,revision,at);
    writeRoster(sql,next);
    return next;
  });
  return {sql,data,call,acquire,activate,transaction};
}
function command(state,token=state.token) {
  return {date:state.date,version:state.version,revision:state.revision,token,reviewedStarts:state.schoolPeriodStarts};
}
function confirm(f,user=officer) {
  const start=f.acquire(user);
  const lessons=[{...start.lessons[0],venue:'Room B'}];
  const saved=f.call(user,'save',{...command(start),lessons});
  const confirmed=f.call(user,'confirm',command(saved,start.token));
  return command(confirmed,start.token);
}

test('A bell change without a roster revision requires a fresh STAPLER review',t=>{
  const f=fixture(t), start=f.acquire(admin);
  const cmd={...command(start),reviewedStarts:start.schoolPeriodStarts};
  setupDispatch(f.sql);
  const settings=preferences(f.sql);
  settings.timing.periodStarts[2]='08:05';
  savePreferences(f.sql,settings);
  const fresh=f.call(admin);
  assert.equal(fresh.revision,start.revision);
  assert.equal(fresh.schoolPeriodStarts[2],'08:05');
  assert.equal(start.schoolPeriodStarts[2],'08:00');
  assert.equal(f.call(author).schoolPeriodStarts,undefined);
  for (const action of ['validate','save','confirm'])
    assert.throws(()=>f.call(admin,action,{...cmd,lessons:start.lessons}),/School times changed/);
  assert.equal(f.call(admin).version,start.version);
  const saved=f.call(admin,'save',{...cmd,reviewedStarts:fresh.schoolPeriodStarts,lessons:start.lessons});
  assert.equal(saved.version,start.version+1);
  assert.deepEqual(saved.schoolPeriodStarts,fresh.schoolPeriodStarts);
});

test('Apply checks the school clock reviewed with the confirmed plan',t=>{
  const f=fixture(t), cmd=confirm(f,admin);
  const reviewedStarts=f.call(admin).schoolPeriodStarts;
  setupDispatch(f.sql);
  const settings=preferences(f.sql);
  settings.timing.periodStarts[2]='08:05';
  savePreferences(f.sql,settings);
  const {reviewedStarts:omitted,...olderTab}=cmd;
  assert.throws(()=>f.activate(admin,olderTab),/Refresh Roster/);
  assert.throws(()=>f.activate(admin,{...cmd,reviewedStarts}),/School times changed/);
  assert.equal(f.call(admin).appliedVersion,null);
});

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
  assert.throws(()=>f.call(officer,'save',{...command(b),version:1,lessons:b.lessons},at,2),conflict);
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
    {note:'private'},{suspended:'no'},{subject:null},{id:'not a valid ID'}])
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
  const frozen=f.call(officer);
  assert.equal(frozen.startLessons[0].venue,'Hall');
  assert.deepEqual(frozen.lessons,next);
  // A new operational revision cannot mutate or stall a saved plan.
  const confirmed=f.call(officer,'confirm',command(saved,start.token),now,2);
  assert.equal(confirmed.confirmedVersion,2);
  assert.equal(confirmed.revision,2);
  assert.equal(confirmed.startLessons[0].venue,'Hall');
  assert.equal(confirmed.operational[0].venue,'New venue');
  const apply=command(confirmed,start.token);
  assert.throws(()=>f.activate(officer,{...apply,revision:1},edited,2),conflict);
  const activated=f.activate(officer,apply,edited,2);
  assert.equal(activated.days[date].lessons[0].venue,'Hall');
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
  assert.equal(open.initialised,true);
  assert.equal(open.appliedVersion,2);
  assert.equal(open.startLessons[0].venue,'Hall');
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
  assert.equal(f.call(officer).startLessons[0].venue,'Hall');
  assert.deepEqual(f.call(officer).history.map(r=>r.kind),['confirm','revert','confirm','save','Day timetable']);
  // Once applied, a deleted import or source day is not needed to recover
  // the confirmed lesson grid or its original teacher labels.
  writeRoster(f.sql,{...restored,days:{[other]:restored.days[other]}});
  const past=f.call(admin);
  assert.equal(past.canEdit,true);
  assert.equal(past.lessons[0].venue,'Hall');
  assert.equal(past.staff.find(p=>p.id===past.lessons[0].teachers[0]).name,'First');
  const pruned=readRoster(f.sql);
  guardStapler(f.sql,pruned,{...pruned,days:{[other]:timetable(other)}});
  assert.throws(()=>guardStapler(f.sql,pruned,restored),conflict);
});

test('Applying refuses contested, started, stale, published or protected days, including hidden publications',t=>{
  const f=fixture(t), cmd=confirm(f);
  for (const patch of [{assignments:[{origin:'manual'}]}, {started:'1'}, {manualNoCover:['lesson']},
    {assignments:[{origin:'peer',demandId:'l1_1:private_0',staffId:'private_1'}]},
    {peerReservations:[{status:'pending'}]}, {schoolDay:false}]) {
    const changed=structuredClone(f.data);
    Object.assign(changed.days[date],patch);
    assert.throws(()=>f.activate(officer,cmd,changed),conflict);
  }
  for (const patch of [{published:{[date]:[]}}, {archive:[{date}]},
    {exchange:{requests:[{date,status:'pending'}]}},{exchange:{requests:[{date,status:'accepted'}]}},
    {exchange:{notes:[{date}]}}])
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
  const open=run('stapler',{date,action:'acquire',version:0,revision:0,copyLessons:true});
  const room=crypto.randomUUID();
  const booking={id:crypto.randomUUID(),kind:'Booking',room,date,from:'08:00',to:'09:00',
    owner:author.email,status:'Confirmed',size:1,purpose:'Test'};
  f.sql.exec("INSERT INTO suite_documents VALUES ('venues',1,?)",JSON.stringify({
    rooms:[{id:room,unit:'A1',name:'Art room',buffer:0,enabled:true}],bookings:[booking]}));
  f.sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify({venues:[{id:room,unit:'A1',name:'Art room'}]}));
  const current=()=>suite.run('venues','state',admin).data.bookings[0];
  const saved=run('stapler',{...command(open),action:'save',lessons:[{...open.lessons[0],teachers:[open.staff[1].id],className:'5B',venue:'A1'}]});
  const confirmed=run('stapler',{...command(saved,open.token),action:'confirm'});
  const apply={applyStapler:{...command(confirmed,open.token),venueReview:confirmed.venueImpact}};
  assert.equal(confirmed.venueImpact.count,1);
  assert.throws(()=>run('save',{revision:0,data:{...apply,days:{}}}));
  f.sql.exec("CREATE TRIGGER fail_save BEFORE INSERT ON suite_history BEGIN SELECT RAISE(ABORT,'write failed'); END");
  assert.throws(()=>run('save',{revision:0,data:apply}),/write failed/);
  assert.equal(readRoster(f.sql).days[date].lessons[0].className,'4A');
  assert.equal(run('stapler',{date,action:'read'}).appliedVersion,null);
  assert.deepEqual(current(),booking);
  f.sql.exec('DROP TRIGGER fail_save');
  const result=run('save',{revision:0,data:apply});
  assert.equal(result.revision,1);
  assert.deepEqual(current(),{...booking,status:'Cancelled',timetableConflict:'suspended'});
  assert.equal(result.data.days[date].lessons[0].className,'5B');
  assert.match(f.sql.exec("SELECT action FROM suite_history WHERE module='roster'")[0].action,/STAPLER/);
  result.data.days[date].lessons=[];
  assert.throws(()=>run('save',{revision:1,data:result.data}),conflict);
  assert.equal(readRoster(f.sql).days[date].lessons[0].className,'5B');
});

function deploy(f) {
  f.sql.exec('CREATE TABLE publications(data TEXT)');
  f.sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify({revision:7,
    teachers:['Andrea','Frank'].map((ttbName,i)=>({
      id:'source_'+i,staffId:'permanent_'+i,ttbName,status:'Deploy',mobile:'88888888',email:'do-not-show@gsps.edu.sg',
    })),
  }));
}

const standalone={blank:true,standalone:true,name:'Science Day',version:0,revision:1};
test('linking a guest keeps their original instructions separate from the new identity',t=>{
  const f=fixture(t), day='2099-01-12';
  deploy(f);
  const start=f.call(admin,'acquire',{...standalone,date:day});
  const guest=f.call(admin,'configure',{...command(start),teacher:'Andrea (Music)'});
  const id=guest.staff[0].id;
  const duty={className:'4A',subject:'Duty',periods:'1',venue:'Hall',teachers:[id]};
  const worksheet={date:day,notes:['Plan only'],entries:[{...duty,ref:'R1',instruction:'Check piano'}]};
  const draft=f.call(admin,'save',{...command(guest,start.token),lessons:[{id:'gate',...duty}],worksheet});
  const linked=f.call(admin,'configure',{...command(draft,start.token),teacher:'Andrea',
    edition:draft.staffChoices.edition,guestAlias:id,link:true});
  assert.equal(linked.staff[0].id,id);
  assert.equal(linked.staff[0].name,'Andrea');
  assert.deepEqual(linked.lessons,draft.lessons);
  assert.deepEqual(linked.worksheet.entries,[]);
  assert.equal(linked.worksheet.notes[0],'Plan only');
  assert.match(linked.worksheet.notes[1],/R1.*Andrea \(Music\).*Duty.*Hall.*\nCheck piano/);
  assert.deepEqual(f.call(admin,'read',{date:day}).worksheet,linked.worksheet);
  const prior=f.call(admin,'preview',{...command(linked,start.token),targetVersion:draft.version});
  assert.deepEqual(prior.previewSetup.worksheet,worksheet);
});
function intervals(n,step=15) {
  const clock=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
  const times=Array.from({length:n+1},(_,i)=>clock(420+i*step));
  return {starts:times.slice(0,n),ends:times.slice(1),endOfDayMinutes:Math.max(480,420+n*step)};
}

test('A named standalone plan needs no staff and cannot apply until its teacher is linked',t=>{
  const f=fixture(t), day='2099-01-12';
  const start=f.call(admin,'acquire',{...standalone,date:day});
  assert.equal(start.name,standalone.name);
  assert.deepEqual(start.staff,[]);
  assert.deepEqual(start.lessons,[]);
  assert.equal(f.call(admin,'dates').dates.find(r=>r.date===day).name,start.name);
  assert.throws(()=>f.call(admin,'acquire',{...standalone,date:day}),conflict);
  const guest=f.call(admin,'configure',{...command(start),teacher:'Andrea'});
  const lesson={id:'art',className:'4A',periods:'1',subject:'Art',teachers:[guest.staff[0].id]};
  const draft=f.call(admin,'save',{...command(guest,start.token),lessons:[lesson]});
  const ready=f.call(admin,'confirm',command(draft,start.token));
  assert.throws(()=>f.activate(admin,command(ready,start.token)),/Link custom teachers/);
  assert.deepEqual(readRoster(f.sql).days,f.data.days);
  deploy(f);
  const linked=f.call(admin,'configure',{...command(ready,start.token),teacher:'Andrea',link:true});
  assert.equal(linked.staff[0].id,guest.staff[0].id);
  assert.throws(()=>f.activate(admin,command(ready,start.token)),conflict);
  const final=f.call(admin,'confirm',command(linked,start.token));
  const after=f.activate(admin,command(final,start.token));
  assert.deepEqual(after.days[day].lessons[0].teachers,['permanent_0']);
  assert.deepEqual(after.days[date],f.data.days[date]);
});

test('Only a manager can start a named standalone plan. The current timetable and Deploy stay separate',t=>{
  const f=fixture(t);
  deploy(f);
  const id=f.call(author,'request',{sponsor:officer.email}).requests[0].id;
  f.call(officer,'decide',{id,decision:'approve'});
  assert.throws(()=>f.call(author,'acquire',standalone),denied);
  for (const name of [undefined,'',' ','Bad\nname','x'.repeat(101)])
    assert.throws(()=>f.call(officer,'acquire',{...standalone,name}),{status:400});
  assert.throws(()=>f.call(officer,'acquire',{...standalone,revision:0}),conflict);
  assert.throws(()=>f.call(officer,'acquire',{...standalone,blank:false,copyLessons:true}),{status:400});
  assert.equal(f.call(officer).initialised,false);
  const start=f.call(officer,'acquire',standalone);
  assert.deepEqual(start.staff,[]);
  assert.deepEqual(start.startLessons,[]);
  assert.equal(start.operational.length,1);
  assert.doesNotMatch(JSON.stringify(f.call(author)),/First|Andrea|private_|medical/);
  assert.deepEqual(readRoster(f.sql).days,f.data.days);
});

test('A forty period draft keeps long suspension reasons, empty forms and its own hours through a move',t=>{
  const f=fixture(t), times=intervals(40);
  const start=f.call(officer,'acquire',{...standalone,...times});
  const reason='A'.repeat(240);
  const mat={id:'mat',className:'4A',mat:'class',teachers:[],suspended:true,periods:'39',subject:reason};
  const recess={id:'rest',className:'4A',recess:true,teachers:[],periods:'38',defaultPeriods:'37',subject:'Recess'};
  const save=lessons=>f.call(officer,'save',{...command(start),lessons});
  for (const patch of [{subject:reason+'x'},{subject:reason.slice(2)+'\n'},{periods:'40'}])
    assert.throws(()=>save([{...mat,...patch}]),{status:400});
  const saved=save([mat,recess]);
  assert.equal(saved.lessons[0].subject,reason);
  assert.deepEqual(saved.staff,[]);
  assert.throws(()=>f.call(officer,'confirm',command(saved,start.token)),/at least one lesson/);
  assert.throws(()=>f.call(officer,'configure',{...command(saved,start.token),starts:null}),/16/);
  f.call(officer,'release',command(saved,start.token));
  f.call(officer,'movePlan',{destination:other,version:saved.version,previousName:start.name});
  const moved=f.call(officer,'read',{date:other});
  assert.equal(moved.name,start.name);
  assert.deepEqual(moved.staff,[]);
  assert.equal(moved.lessons[0].subject,reason);
  for (const [key,value] of Object.entries(times)) assert.deepEqual(moved[key],value);
});

test('Out of order, incomplete and oversized standalone timing fails before any write',t=>{
  const f=fixture(t);
  for (const patch of [intervals(0),intervals(41),{starts:['08:00']},{ends:['08:00']},
    {starts:['07:00'],ends:['07:30']},{endOfDayMinutes:480},
    {...intervals(1),ends:['07:00']},{...intervals(2),ends:['07:16','07:30']},
    {...intervals(2),ends:['07:11']},{...intervals(1),endOfDayMinutes:450},
    {...intervals(6),endOfDayMinutes:480},{...intervals(1),endOfDayMinutes:1441}])
    assert.throws(()=>f.call(officer,'acquire',{...standalone,...patch}),{status:400});
  const prior=f.call(officer);
  assert.equal(prior.initialised,false);
  assert.equal(prior.name,'');
  assert.equal(prior.lock,null);
  const start=f.call(officer,'acquire',{...standalone,...intervals(1)});
  assert.equal(start.starts.length,1);
  const guest=f.call(officer,'configure',{...command(start),teacher:'Visitor'});
  assert.throws(()=>f.call(officer,'save',{...command(guest,start.token),lessons:[
    {id:'x',subject:'Math',className:'4A',teachers:[guest.staff[0].id],periods:'1'}]}),{status:400});
});

test('A manager may choose a name or hours independently on a blank school plan',t=>{
  const f=fixture(t), blank={blank:true,revision:1,version:0};
  const named=f.call(officer,'acquire',{...blank,name:'  Assembly  '});
  assert.equal(named.name,'Assembly');
  assert.equal(named.starts,undefined);
  assert.deepEqual(named.staff.map(r=>r.name),['First','Second']);
  const timed=f.call(officer,'acquire',{...blank,...intervals(1),date:other});
  assert.equal(timed.name,'');
  assert.deepEqual(timed.ends,['07:15']);
  assert.deepEqual(timed.staff.map(r=>r.name),['First','Second']);
  const empty=f.call(admin,'acquire',{...blank,date:'2099-01-12'});
  assert.equal(empty.initialised,true);
  assert.deepEqual(empty.staff,[]);
});

test('A manager may import, review and copy P39 lessons without applying them',t=>{
  const f=fixture(t), start=f.acquire(), times=intervals(40), reason='B'.repeat(240);
  const classImport={customClasses:[],emptyClasses:[],...times};
  const lesson={...start.lessons[0],periods:'39'};
  const mat={...lesson,id:'teacherMat',subject:reason,mat:'teacher',suspended:true};
  const proposal={...command(start),lessons:[lesson,mat]};
  assert.throws(()=>f.call(officer,'save',{...proposal,...times}),{status:400});
  const maximum={...lesson,subject:'M'.repeat(500),venue:'V'.repeat(500),className:'4A · '+'G'.repeat(500)};
  assert.deepEqual(f.call(officer,'validate',{...proposal,classImport,lessons:[maximum]}).preview,[maximum]);
  assert.throws(()=>f.call(officer,'save',{...proposal,classImport,lessons:[{...lesson,subject:'M'.repeat(501)}]}),{status:400});
  const preview=f.call(officer,'validate',{...proposal,classImport});
  assert.deepEqual(preview.previewSetup.ends,times.ends);
  assert.equal(preview.previewSetup.endOfDayMinutes,times.endOfDayMinutes);
  assert.equal(preview.preview[1].subject,reason);
  assert.equal(f.call(officer).starts,undefined);
  const saved=f.call(officer,'save',{...proposal,classImport});
  const ready=f.call(officer,'confirm',command(saved,start.token));
  assert.throws(()=>f.activate(officer,command(ready,start.token)),/Custom times/);
  const copied=f.call(officer,'acquire',{date:other,version:0,revision:1,copy:{date,version:ready.version}});
  for (const [key,value] of Object.entries(times)) assert.deepEqual(copied[key],value);
  assert.equal(copied.lessons[0].periods,'39');
  assert.equal(copied.lessons[1].subject,reason);
  assert.notEqual(copied.staff[0].id,start.staff[0].id);
  assert.deepEqual(readRoster(f.sql).days,f.data.days);
});

test('Apply checks explicit ends and end of day even when every start matches the school',t=>{
  const f=fixture(t), start=f.acquire(), standard=intervals(17,30);
  let state=start;
  for (const change of [{endOfDayMinutes:960},{ends:['07:20',...standard.ends.slice(1)]}]) {
    state=f.call(officer,'configure',{...command(state,start.token),...standard,...change});
    state=f.call(officer,'confirm',command(state,start.token));
    assert.match(state.blocked,/Custom times/);
    assert.throws(()=>f.activate(officer,command(state,start.token)),/Custom times/);
  }
  const normal=f.call(officer,'configure',{...command(state,start.token),...standard});
  const ready=f.call(officer,'confirm',command(normal,start.token));
  assert.equal(ready.blocked,'');
  const applied=f.activate(officer,command(ready,start.token));
  assert.equal(applied.days[date].staplerDate,date);
  assert.equal(applied.days[date].endOfDayMinutes,undefined);
});

test('Sponsored editors cannot import or restore different ends and end of day',t=>{
  const f=fixture(t), standard=intervals(17,30);
  const start=f.acquire();
  const id=f.call(author,'request',{sponsor:officer.email}).requests[0].id;
  f.call(officer,'decide',{id,decision:'approve'});
  const changed=f.call(officer,'configure',{...command(start),...standard,endOfDayMinutes:960});
  const normal=f.call(officer,'configure',{...command(changed,start.token),...standard});
  f.call(officer,'release',command(normal,start.token));
  const sponsored=f.acquire(author,normal.version);
  const target={...command(sponsored),targetVersion:changed.version};
  const preview=f.call(author,'preview',target);
  assert.equal(preview.previewSetup.endOfDayMinutes,960);
  assert.equal(preview.previewSetup.timesChanged,true);
  assert.equal(preview.previewSetup.canRestore,false);
  assert.throws(()=>f.call(author,'revert',target),denied);
  assert.throws(()=>f.call(author,'configure',{...command(sponsored),...intervals(40)}),denied);
  assert.throws(()=>f.call(author,'save',{...command(sponsored),lessons:[],classImport:
    {customClasses:[],emptyClasses:[],...intervals(40)}}),denied);
  assert.equal(f.call(officer).endOfDayMinutes,standard.endOfDayMinutes);
});

test('Start without a baseline, keep a complete date and roster, and activate only that day',async t=>{
  const {Suite}=await import('../server/suite.mjs');
  const f=fixture(t);
  const suite=new Suite(f.sql,{ADMIN_EMAILS:admin.email+',second@gsps.edu.sg'});
  f.sql.exec('CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  deploy(f);
  const initial={days:{[other]:f.data.days[other]},onDuty:f.data.onDuty,absenceCalendar:[]};
  writeRoster(f.sql,initial);
  const run=(operation,body)=>f.transaction(()=>suite.run('roster',operation,officer,
    {expectedActor:officer.email,...body}));
  const before=run('stapler',{date,action:'read'});
  assert.deepEqual(before.lessons,[]);
  assert.deepEqual(before.staff.map(p=>p.name),['Andrea','Frank']);
  assert.doesNotMatch(JSON.stringify(before),/permanent_|88888888|do-not-show|private_|medical|Other/);
  const request=f.call(author,'request',{sponsor:officer.email}).requests[0];
  f.call(officer,'decide',{id:request.id,decision:'approve'});
  const visitor=f.call(author);
  assert.equal(visitor.canEdit,false);
  assert.deepEqual(visitor.staff,[]);
  assert.throws(()=>f.acquire(author),denied);
  const open=run('stapler',{date,action:'acquire',version:0,revision:0,blank:true});
  const lessons=[{id:'x',periods:'3,5',subject:'Music',className:'5B',teachers:[open.staff[0].id]}];
  const saved=run('stapler',{...command(open),action:'save',lessons});
  assert.equal(saved.lessons.length,1);
  assert.deepEqual(f.call(author).staff,[]);
  assert.equal(f.call(author).requests[0].status,'expired');
  planGrant(f);
  assert.deepEqual(f.call(author).staff,saved.staff);
  assert.equal(readRoster(f.sql).days[date],undefined);
  const ready=run('stapler',{...command(saved,open.token),action:'confirm'});
  const body={revision:0,data:{applyStapler:command(ready,open.token)}};
  const result=run('save',body);
  assert.equal(result.revision,1);
  const after=readRoster(f.sql);
  assert.deepEqual(after.days[other],initial.days[other]);
  assert.deepEqual(after.published,{});
  assert.deepEqual(after.days[date].lessons[0].teachers,['permanent_0']);
  assert.equal(after.days[date].lessons[0].periods,'3,5');
  assert.deepEqual(after.days[date].staff.map(p=>[p.name,p.group,p.available,p.quota]),
    [['Andrea','EO','',''],['Frank','EO','','']]);
  assert.deepEqual(after.days[date].assignments,[]);
  assert.deepEqual(after.days[date].absences,[]);
  assert.equal(f.call(officer).appliedVersion,2);
});

test('Two independent dates can be planned, confirmed and applied with no original Roster days',t=>{
  const f=fixture(t);
  deploy(f);
  writeRoster(f.sql,{onDuty:f.data.onDuty});
  const create=day=>f.call(admin,'acquire',{date:day,version:0,revision:1,blank:true});
  const one=create(date),two=create(other);
  assert.notEqual(one.staff[0].id,two.staff[0].id);
  const assign=(s,subject,teacher=s.staff[0].id)=>f.call(admin,'save',{...command(s),lessons:[
    {id:'lesson',periods:'2',subject,className:'1G',teachers:[teacher]},
  ]});
  assert.throws(()=>assign(one,'Music',two.staff[0].id),{status:400});
  const a=assign(one,'Music'),b=assign(two,'Art');
  const c1=f.call(admin,'confirm',command(a,one.token));
  const c2=f.call(admin,'confirm',command(b,two.token));
  const first=f.activate(admin,command(c1,one.token),{onDuty:f.data.onDuty});
  assert.equal(first.days[other],undefined);
  const second=f.activate(admin,{...command(c2,two.token),revision:2},first,2);
  assert.equal(second.days[date].lessons[0].subject,'Music');
  assert.equal(second.days[other].lessons[0].subject,'Art');
  assert.equal(f.call(admin).lessons[0].subject,'Music');
  assert.equal(f.call(admin,'read',{date:other}).lessons[0].subject,'Art');
  assert.equal(f.sql.exec('SELECT * FROM stapler_versions').length,6);
});

test('A blank day uses no old lessons. Earlier working changes and deleted source dates cannot retarget saved aliases',t=>{
  const f=fixture(t);
  const open=f.call(admin,'acquire',{date,blank:true,revision:1,version:0});
  assert.deepEqual(open.lessons,[]);
  assert.equal(open.operational[0].subject,'Art');
  assert.deepEqual(open.startLessons,[]);
  const lessons=[{id:'one',className:'6A',subject:'STEM',periods:'1',teachers:[open.staff[1].id]}];
  const saved=f.call(admin,'save',{...command(open),lessons});
  writeRoster(f.sql,{days:{[other]:f.data.days[other]},onDuty:f.data.onDuty});
  const fresh=f.call(admin);
  assert.deepEqual(fresh.lessons,saved.lessons);
  assert.deepEqual(fresh.staff,saved.staff);
  assert.deepEqual(fresh.startLessons,[]);
  assert.equal(fresh.canEdit,true);
  const c=f.call(admin,'confirm',command(saved,open.token),now,2);
  const result=f.activate(admin,command(c,open.token),readRoster(f.sql),2);
  assert.deepEqual(result.days[date].lessons[0].teachers,['private_1']);
  assert.equal(result.days[date].lessons.length,1);
  assert.deepEqual(result.days[date].staff.map(p=>p.name),['First','Second']);
  assert.doesNotMatch(JSON.stringify(result.days[date]),/Private reason|80000000|hidden@|medical/);
});

test('Only managers of both dates can copy a confirmed plan. Copies use fresh aliases and lesson IDs',t=>{
  const f=fixture(t);
  const from=confirm(f);
  const copy={date,version:from.version};
  const into=(user=officer,extra={})=>f.call(user,'acquire',{date:other,version:0,revision:1,copy,...extra});
  assert.deepEqual(f.call(officer,'read',{date:other}).copies.map(row=>({...row})),[copy]);
  assert.throws(()=>into(officer,{copy:{date,version:1}}),conflict);
  assert.throws(()=>into(officer,{copy:{date:other,version:2}}),conflict);
  const request=f.call(author,'request',{date:other,sponsor:officer.email}).requests[0];
  f.call(officer,'decide',{date:other,id:request.id,decision:'approve'});
  assert.equal(f.call(author,'read',{date:other}).copies,undefined);
  assert.throws(()=>into(author),denied);
  writeRoster(f.sql,{...f.data,onDuty:{[other]:[officer.email]}});
  assert.deepEqual(f.call(officer,'read',{date:other}).copies,[]);
  assert.throws(()=>into(),denied);
  writeRoster(f.sql,f.data);
  const target=into();
  const before=f.call(officer,'read',{date});
  assert.notEqual(target.staff[0].id,before.staff[0].id);
  assert.notEqual(target.lessons[0].id,before.lessons[0].id);
  assert.equal(target.lessons[0].teachers[0],target.staff[0].id);
  assert.equal(target.lessons[0].venue,'Room B');
  assert.doesNotMatch(JSON.stringify(target),/private_|medical|hidden@/);
  const edit=f.call(officer,'save',{...from,lessons:[{...before.lessons[0],venue:'Library'}]});
  f.call(officer,'confirm',command(edit,from.token));
  const saved=f.call(officer,'save',{...command(target),lessons:target.lessons});
  const ready=f.call(officer,'confirm',command(saved,target.token));
  const after=f.activate(officer,command(ready,target.token));
  assert.equal(after.days[other].lessons[0].venue,'Room B');
  assert.equal(originalGrid(f.sql,other),null,'a copy from another date is not the baseline');
  assert.equal(after.days[date].lessons[0].venue,'Hall');
  assert.equal(f.call(officer).lessons[0].venue,'Library');
  assert.throws(()=>into(officer,{version:ready.version}),conflict);
});

test('Comparing a plan is temporary. A blank start stores no comparison data, source date or lesson links',t=>{
  const f=fixture(t);
  const read=()=>f.call(admin);
  read();
  assert.equal(f.sql.exec('SELECT * FROM stapler_aliases').length,0);
  assert.equal(f.sql.exec('SELECT * FROM stapler_chunks').length,0);
  assert.throws(()=>f.call(admin,'acquire',{version:0,revision:1}),/starting point/);
  const start=f.call(admin,'acquire',{version:0,revision:1,blank:true});
  const stored=()=>f.sql.exec('SELECT content FROM stapler_chunks ORDER BY version,seq').map(row=>row.content).join('');
  const original=stored();
  assert.equal(start.history[0].version,0);
  assert.equal(start.history[0].kind,'Started blank');
  assert.deepEqual(JSON.parse(original).lessons,[]);
  assert.doesNotMatch(original,/Art|Hall|4A|medical|hidden@|note|baseline|2099|private_2/);
  const operational=structuredClone(f.data);
  operational.days[date].lessons[0].subject='Uncopied';
  operational.days[date].staff.push({id:'temporary',name:'Newcomer',group:'EO',available:'',quota:''});
  writeRoster(f.sql,operational);
  const comparison=read();
  assert.equal(comparison.operational[0].subject,'Uncopied');
  assert.deepEqual(comparison.lessons,[]);
  assert.equal(comparison.staff.some(s=>s.name==='Newcomer'),false);
  assert.equal(stored(),original);
  assert.equal(f.sql.exec('SELECT * FROM stapler_aliases').length,0);
});

test('Old versions can still be applied and restored. The next saved version omits its old comparison field',t=>{
  const f=fixture(t), current=f.call(admin);
  for (const [i,p] of current.staff.entries())
    f.sql.exec('INSERT INTO stapler_aliases VALUES(?,?,?)',date,'private_'+i,p.id);
  for (const [version,kind] of [[1,'save'],[2,'confirm']]) {
    const plan={staff:current.staff,baseline:current.lessons,lessons:[{...current.lessons[0],subject:'Music'}]};
    f.sql.exec('INSERT INTO stapler_versions VALUES(?,?,?,?,?,?)',date,version,admin.email,now,kind,null);
    f.sql.exec('INSERT INTO stapler_chunks VALUES(?,?,?,?)',date,version,0,JSON.stringify(plan));
  }
  const open=f.acquire(admin,2);
  assert.equal(open.startLessons[0].subject,'Art');
  // Historical drafts must also pass today's availability check.
  assert.throws(()=>f.activate(admin,command(open)),{status:409,message:/First · P1/});
  f.data.days[date].absences[0].periods='3';
  writeRoster(f.sql,f.data);
  const applied=f.activate(admin,command(open));
  assert.deepEqual(applied.days[date].lessons[0].teachers,['private_0']);
  assert.equal(applied.days[date].lessons[0].subject,'Music');
  const next=f.acquire(admin,2,2);
  assert.equal(f.call(admin,'preview',{...command(next),targetVersion:0},now,2).previewSetup.linkReviewUnavailable,true);
  const restored=f.call(admin,'revert',{...command(next),targetVersion:0},now,2);
  assert.equal(restored.lessons[0].subject,'Art');
  const stored=JSON.parse(f.sql.exec('SELECT content FROM stapler_chunks WHERE day=? AND version=3',date)[0].content);
  assert.equal(Object.hasOwn(stored,'baseline'),false);
});


test('Shared STAPLER preserves incomplete timetable labels and their periods on save and reopen',t=>{
  const f=fixture(t), start=f.acquire();
  const lessons=[{...start.lessons[0],subject:'',className:'',venue:'Hall'},
    {...start.lessons[0],id:'next',periods:'3',subject:'PD',className:'',venue:''}];
  f.call(officer,'save',{...command(start),lessons});
  assert.deepEqual(f.call(officer).lessons,lessons);
});

test('Suspension list excludes ordinary days and distinguishes version zero, confirmed, applied and later drafts',t=>{
  const f=fixture(t), list=(user=admin,at=now)=>f.call(user,'dates',{},at).dates;
  assert.deepEqual(list(),[]);
  assert.throws(()=>f.call(admin,'dates',{date:'2099-02-29'}),{status:400});
  assert.throws(()=>list({email:'outside@example.com',role:'admin'}),denied);
  const start=f.acquire();
  const row={date,name:'',editing:true,version:0,confirmedVersion:null,appliedVersion:null,initialised:true,
    canEdit:true,canApply:true,operational:false,requestStatus:null,pendingCount:0};
  assert.deepEqual(list(),[row]);
  assert.deepEqual(list(author),[]);
  const saved=f.call(officer,'save',{...command(start),lessons:start.lessons});
  const confirmed=f.call(officer,'confirm',command(saved,start.token));
  assert.deepEqual(list(officer),[{...row,version:2,confirmedVersion:2}]);
  f.activate(officer,command(confirmed,start.token));
  const next=f.acquire(officer,2,2);
  f.call(officer,'revert',{...command(next),targetVersion:0},now,2);
  const applied={...row,version:3,confirmedVersion:2,appliedVersion:2,operational:true};
  assert.deepEqual(list(),[applied]);
  assert.deepEqual(list(author),[]);
  const later=Date.parse(other+'T00:00:00+08:00');
  assert.deepEqual(list(officer,later),[{...applied,editing:false,canEdit:false,canApply:false,canPreviewUpload:true}]);
  assert.deepEqual(list(author,later),[]);
});

test('Suspension list shows current sponsored dates without exposing pending plan details or unrelated requests',t=>{
  const f=fixture(t), list=(user,at=now)=>f.call(user,'dates',{},at).dates;
  const id=f.call(author,'request',{sponsor:officer.email}).requests[0].id;
  const pending={date,name:'',editing:false,version:0,confirmedVersion:null,appliedVersion:null,initialised:false,
    canEdit:false,canApply:false,operational:false,requestStatus:'pending',pendingCount:0};
  assert.deepEqual(list(author),[pending]);
  assert.equal(list(admin)[0].pendingCount,1);
  assert.equal(list(officer)[0].pendingCount,1);
  assert.deepEqual(list(another),[]);
  confirm(f);
  assert.deepEqual(list(author),[{...pending,requestStatus:'expired'}]);
  assert.throws(()=>f.call(officer,'decide',{id,decision:'approve'}),conflict);
  const fresh=f.call(author,'request',{sponsor:officer.email}).requests[0];
  assert.deepEqual(list(author),[pending]);
  f.call(officer,'decide',{id:fresh.id,decision:'approve'});
  assert.deepEqual(list(author),[{...pending,editing:true,initialised:true,version:2,confirmedVersion:2,
    requestStatus:'approved',canEdit:true}]);
  assert.equal(list(officer)[0].pendingCount,0);
  assert.deepEqual(list(author,Date.parse(other+'T00:00:00+08:00')),[]);
  writeRoster(f.sql,{...f.data,onDuty:{[date]:[another.email]}});
  assert.deepEqual(list(author),[{...pending,requestStatus:'expired'}]);
  assert.deepEqual(list(officer),[]);
  assert.equal(list(another)[0].version,2);
});

test('Operational suspensions are scoped by duty on each date, including older manifests',t=>{
  const f=fixture(t), list=user=>f.call(user,'dates').dates;
  f.data.days[other].lessons[0].suspended=true;
  writeRoster(f.sql,f.data);
  f.acquire();
  const adminDates=list(admin);
  assert.deepEqual(adminDates.map(d=>[d.date,d.initialised,d.operational]),[[other,false,true],[date,true,false]]);
  assert.deepEqual(list(another),adminDates.slice(1));
  assert.deepEqual(list(author),[]);
  f.sql.exec(`UPDATE suite_roster_data SET content=json_remove(content,'$.noticeIndex.suspendedDates',
    '$.noticeIndex.planningStaffDates') WHERE part='index'`);
  assert.deepEqual(list(admin),adminDates);
  assert.deepEqual(list(officer),adminDates);
  assert.deepEqual(list(another),adminDates.slice(1));
  assert.deepEqual(list(author),[]);
});

test('Plan names require an active manager lock, respect sponsorship and leave past drafts read only',t=>{
  const f=fixture(t), start=f.acquire();
  const rename={...command(start),name:'Sports Day',previousName:''};
  assert.throws(()=>f.call(officer,'rename',{...rename,name:'  '}),{status:400});
  assert.throws(()=>f.call(admin,'rename',rename),conflict);
  const renamed=f.call(officer,'rename',rename);
  assert.equal(renamed.name,rename.name);
  assert.equal(renamed.version,0);
  assert.throws(()=>f.call(officer,'rename',rename),conflict);
  const id=f.call(author,'request',{sponsor:officer.email}).requests[0].id;
  assert.equal(f.call(author,'dates').dates[0].name,'');
  assert.equal(f.call(author).name,undefined);
  f.call(officer,'decide',{id,decision:'approve'});
  f.call(officer,'release',command(start));
  assert.equal(f.call(author,'dates').dates[0].name,rename.name);
  const editor=f.acquire(author);
  assert.throws(()=>f.call(author,'rename',{...rename,token:editor.token,previousName:rename.name}),denied);
  const saved=f.call(author,'save',{...command(editor),lessons:editor.lessons});
  const later=Date.parse(other+'T00:00:00+08:00');
  const past=f.call(officer,'read',{},later);
  assert.equal(past.canViewPast,true);
  assert.equal(past.canEdit,false);
  assert.equal(past.name,rename.name);
  assert.equal(past.startLinksVerified,true);
  assert.deepEqual(past.initialClasses,start.initialClasses);
  assert.equal(past.canApply,false);
  assert.equal(past.canConfirm,false);
  assert.equal(past.currentAbsences,undefined);
  assert.equal(past.operational,undefined);
  assert.equal(past.weeklyLoad,undefined);
  assert.equal(f.call(author,'read',{},later).startLinksVerified,undefined);
  assert.deepEqual(past.lessons,saved.lessons);
  assert.throws(()=>f.acquire(officer,saved.version,1,later),denied);
  assert.throws(()=>f.call(officer,'rename',rename,later),denied);
  assert.throws(()=>f.call(author,'request',{sponsor:officer.email},later),denied);
  assert.equal(f.call(author,'read',{},later).name,undefined);
});

test('STAPLER lifecycle retains revisions, invalidates confirmations and respects date locks',t=>{
  const f=fixture(t), saved=confirm(f);
  const input={version:saved.version,previousName:''};
  assert.throws(()=>f.call(admin,'deletePlan',input),conflict);
  f.call(officer,'release',saved);
  assert.throws(()=>f.call(author,'deletePlan',input),denied);
  assert.throws(()=>f.call(officer,'movePlan',{...input,destination:'2099-01-07'}),denied);
  f.call(admin,'movePlan',{...input,destination:other});
  assert.throws(()=>f.call(admin,'read'),conflict);
  const list=f.call(admin,'dates');
  assert.equal(list.deleted.length,1);
  assert.equal(list.dates.find(r=>r.date===other).confirmedVersion,null);
  assert.equal(f.call(admin,'read',{date:other}).lessons[0].venue,'Room B');
  const restored=f.call(admin,'restorePlan',{...input,version:saved.version+1});
  assert.equal(f.call(admin).confirmedVersion,null);
  assert.throws(()=>f.call(admin,'resetPlan',input),conflict);
  const reset=f.call(admin,'resetPlan',{...input,version:restored.version});
  assert.equal(f.call(admin).lessons.length,0);
  const review={previousName:'',targetVersion:restored.version,version:reset.version};
  const preview=f.call(admin,'reviewReset',review);
  assert.equal(preview.lessons[0].venue,'Room B');
  assert.deepEqual(preview.current,{staff:f.call(admin).staff,lessons:[]});
  assert.doesNotMatch(JSON.stringify(preview),/permanent_|88888888|do-not-show|private_|members/);
  assert.equal(preview.date,date);
  assert.equal(preview.targetVersion,restored.version);
  assert.equal(preview.version,reset.version);
  assert.throws(()=>f.call(admin,'recoverPlan',review),conflict);
  assert.equal(f.call(admin).version,reset.version);
  f.call(admin,'recoverPlan',{...review,reviewedArchive:true});
  assert.equal(f.call(admin).lessons[0].venue,'Room B');
  assert.equal(f.call(admin,'dates').resets.length,2);
  assert.equal(readRoster(f.sql).days[date].lessons[0].venue,'Hall');
});

test('Pit cards persist, reserve no periods and never enter operational lessons',t=>{
  const f=fixture(t), start=f.acquire();
  const pit={...start.lessons[0],id:'parked',pit:true,periods:''};
  const saved=f.call(officer,'save',{...command(start),lessons:[...start.lessons,pit]});
  assert.equal(saved.lessons[1].pit,true);
  const confirmed=f.call(officer,'confirm',command(saved,start.token));
  const applied=f.activate(officer,command(confirmed,start.token));
  assert.equal(applied.days[date].lessons.length,1);
  assert.throws(()=>f.call(admin,'deletePlan',{version:confirmed.version,previousName:''}),conflict);
});

test('only the date manager can add planning staff or custom hours, and apply checks them again',t=>{
  const f=fixture(t), start=f.acquire(), auth=command(start);
  const guest=f.call(officer,'configure',{...auth,teacher:'Guest speaker',link:false});
  assert.equal(guest.staff.at(-1).guest,true);
  assert.throws(()=>f.call(officer,'configure',{...command(guest,start.token),teacher:'Guest  Speaker'}),/already/);
  const early=Array.from({length:17},(_,i)=>'06:'+String(i).padStart(2,'0'));
  assert.throws(()=>f.call(officer,'configure',{...command(guest,start.token),starts:early}),/07:30/);
  assert.throws(()=>f.call(officer,'configure',{...command(guest,start.token),starts:['09:00']}));
  const starts=Array.from({length:17},(_,i)=>String(8+Math.floor(i/2)).padStart(2,'0')+':'+(i%2?'30':'00'));
  const timed=f.call(officer,'configure',{...command(guest,start.token),starts});
  assert.deepEqual(timed.starts,starts);
  const approved=f.call(officer,'confirm',command(timed,start.token));
  assert.throws(()=>f.activate(officer,command(approved,start.token)),/Custom times/);
  const reset=f.call(officer,'configure',{...command(approved,start.token),starts:null});
  const lessons=[{...start.lessons[0],teachers:[guest.staff.at(-1).id]}];
  const draft=f.call(officer,'save',{...command(reset,start.token),lessons});
  const final=f.call(officer,'confirm',command(draft,start.token));
  assert.throws(()=>f.activate(officer,command(final,start.token)),/Link custom teachers/);
  assert.equal(readRoster(f.sql).days[date].staff.length,3);
});

test('A partial class suspension leaves other periods, with no mat or Pit card in Roster',async t=>{
  const {suspendCards}=await import('../public/roster-stapler-cards.js');
  const f=fixture(t), start=f.acquire();
  const lessons=suspendCards(start.lessons,'class','4A',2,3,'Assembly');
  assert.equal(lessons[0].periods,'1');
  assert.equal(lessons[1].pit,true);
  assert.equal(lessons[1].periods,'2');
  assert.equal(lessons[2].mat,'class');
  const draft=f.call(officer,'save',{...command(start),lessons});
  const final=f.call(officer,'confirm',command(draft,start.token));
  const live=f.activate(officer,command(final,start.token));
  assert.deepEqual(live.days[date].lessons.map(l=>l.periods),['1']);
});

const customStarts=Array.from({length:17},(_,i)=>String(7+Math.floor(i/2)).padStart(2,'0')+':'+(i%2?'30':'00'));

test('A sponsored editor may restore lessons but cannot revert staff, links or period times',t=>{
  const f=fixture(t), start=f.acquire();
  deploy(f);
  const guest=f.call(officer,'configure',{...command(start),teacher:'Andrea'});
  const {id}=f.call(author,'request',{sponsor:officer.email}).requests[0];
  f.call(officer,'decide',{id,decision:'approve'});
  const linked=f.call(officer,'configure',{...command(guest,start.token),teacher:'Andrea',link:true});
  f.call(officer,'release',command(linked,start.token));
  const authorLock=f.acquire(author,linked.version);
  const staffOnly={...command(authorLock),targetVersion:guest.version};
  assert.throws(()=>f.call(author,'revert',staffOnly),denied);
  assert.throws(()=>f.call(author,'configure',{...command(authorLock),teacher:'Another'}),denied);
  f.call(author,'release',command(authorLock));
  const managerLock=f.acquire(officer,linked.version);
  const timed=f.call(officer,'configure',{...command(managerLock),starts:customStarts});
  const latest=f.call(officer,'save',{...command(timed,managerLock.token),lessons:[{...timed.lessons[0],venue:'Room C'}]});
  f.call(officer,'release',command(latest,managerLock.token));
  const editor=f.acquire(author,latest.version);
  const target=version=>({...command(editor),targetVersion:version});
  for (const snapshot of [start,guest,linked]) {
    assert.throws(()=>f.call(author,'revert',target(snapshot.version)),denied);
    const preview=f.call(author,'preview',target(snapshot.version));
    assert.deepEqual(preview.previewSetup,{staff:snapshot.staff,starts:null,
      staffChanged:snapshot!==linked,timesChanged:true,canRestore:false,
      ...(snapshot===guest ? {changedLinks:[guest.staff.at(-1).id]} : {})});
    assert.equal(preview.version,latest.version);
    assert.doesNotMatch(JSON.stringify(preview),/permanent_|88888888|do-not-show|private_/);
  }
  const same=f.call(author,'preview',target(timed.version));
  assert.deepEqual(same.previewSetup,{staff:timed.staff,starts:customStarts,staffChanged:false,timesChanged:false,canRestore:true});
  const restored=f.call(author,'revert',target(timed.version));
  assert.deepEqual(restored.starts,customStarts);
  assert.equal(restored.lessons[0].venue,'Hall');
  f.call(author,'release',command(restored,editor.token));
  const manager=f.acquire(officer,restored.version);
  const rollback={...command(manager),targetVersion:guest.version};
  assert.equal(f.call(officer,'preview',rollback).previewSetup.canRestore,true);
  const result=f.call(officer,'revert',rollback);
  assert.deepEqual(result.staff,guest.staff);
  assert.equal(result.starts,undefined);
  assert.equal(result.confirmedVersion,null);
  assert.deepEqual(readRoster(f.sql).days,f.data.days);
});

test('Reset recovery previews custom staff and hours and refuses a stale or unauthorised restore',t=>{
  const f=fixture(t), start=f.acquire();
  const guest=f.call(officer,'configure',{...command(start),teacher:'Guest'});
  const timed=f.call(officer,'configure',{...command(guest,start.token),starts:customStarts});
  f.call(officer,'release',command(timed,start.token));
  const reset=f.call(officer,'resetPlan',{version:timed.version,previousName:''});
  const open=f.acquire(officer,reset.version);
  const normal=f.call(officer,'configure',{...command(open),starts:null});
  f.call(officer,'release',command(normal,open.token));
  const commandBody={version:normal.version,previousName:'',targetVersion:timed.version};
  for (const action of ['reviewReset','recoverPlan']) {
    assert.throws(()=>f.call(author,action,commandBody),denied);
    assert.throws(()=>f.call(officer,action,{...commandBody,version:reset.version}),conflict);
  }
  const review=f.call(officer,'reviewReset',commandBody);
  assert.deepEqual(review.previewSetup,{staff:guest.staff,starts:customStarts,staffChanged:false,timesChanged:true,canRestore:true});
  f.call(officer,'recoverPlan',{...commandBody,reviewedArchive:true});
  assert.throws(()=>f.call(officer,'recoverPlan',{...commandBody,reviewedArchive:true}),conflict);
  const restored=f.call(officer);
  assert.deepEqual(restored.starts,customStarts);
  assert.deepEqual(restored.staff,guest.staff);
  assert.equal(restored.confirmedVersion,null);
  assert.deepEqual(readRoster(f.sql).days,f.data.days);
});

test('Recess plans round trip through revisions and copies without allocating teachers or disclosing planning cards',t=>{
  const f=fixture(t), start=f.acquire();
  const recess={id:'break',recess:true,periods:'3,4',defaultPeriods:'4,5',className:'4A',subject:'Recess',
    venue:'Canteen',teachers:[],suspended:false};
  const pit={...start.lessons[0],id:'pit',pit:true,subject:'Private plan'};
  const mat={...start.lessons[0],id:'mat',mat:'class',teachers:[],suspended:true,subject:'Private reason'};
  const save=rows=>f.call(officer,'save',{...command(start),lessons:rows});
  for (const patch of [{periods:'3,17'},{defaultPeriods:'4,17'},{defaultPeriods:'3'},{className:''},
    {teachers:pit.teachers},{subject:'Math'},{suspended:true},{pit:true,periods:''},{pit:true,suspended:true},{periods:'2,3'},{defaultPeriods:'3,5'},{periods:'4,6'}])
    assert.throws(()=>save([...start.lessons,{...recess,...patch}]),{status:400});
  const grouped={...start.lessons[0],className:'4A · Group 1',periods:'3'};
  for (const cards of [[recess,grouped],[grouped,recess]]) assert.throws(()=>save(cards),/Recess overlaps/);
  assert.throws(()=>save([recess,{...recess,id:'overlap'}]),{status:400});
  assert.throws(()=>save([recess,{...recess,id:'repeat',periods:'6,7'}]),{status:400});
  for (const card of [start.lessons[0],pit,mat])
    assert.throws(()=>save([{...card,periods:'16-17'}]),{status:400});
  assert.throws(()=>save([recess,{...recess,id:'parkedDuplicate',pit:true}]),{status:400});
  const parked={...recess,pit:true};
  const review=f.call(officer,'validate',{...command(start),lessons:[grouped,parked]});
  assert.deepEqual(review.preview[1],parked);
  const draft=save([recess]);
  assert.throws(()=>f.call(officer,'confirm',command(draft,start.token)),/at least one lesson/);
  const saved=f.call(officer,'save',{...command(draft,start.token),lessons:[...start.lessons,recess,pit,mat]});
  const ready=f.call(officer,'confirm',command(saved,start.token));
  assert.deepEqual(ready.lessons[1],recess);
  const copy=f.call(officer,'acquire',{date:other,version:0,revision:1,copy:{date,version:ready.version}});
  assert.deepEqual(copy.lessons[1],{...recess,id:copy.lessons[1].id});
  const savedCopy=f.call(officer,'save',{...command(copy),lessons:copy.lessons});
  const confirmed=f.call(officer,'confirm',command(savedCopy,copy.token));
  const live=f.activate(officer,command(confirmed,copy.token));
  assert.equal(live.days[other].lessons.length,1);
  assert.equal(originalGrid(f.sql,other),null);
  f.activate(officer,command(ready,start.token),live);
  assert.deepEqual(originalGrid(f.sql,date).lessons,start.lessons);
});

test('Moving a date expires its grants and never borrows access or overwrites an occupied date',t=>{
  const f=fixture(t), open=f.acquire();
  const guest=f.call(officer,'configure',{...command(open),teacher:'Visiting artist'});
  const renamed=f.call(officer,'rename',{...command(guest,open.token),name:'Arts',previousName:''});
  f.call(officer,'release',command(renamed,open.token));
  const {id}=f.call(author,'request',{sponsor:officer.email}).requests[0];
  f.call(officer,'decide',{id,decision:'approve'});
  const move={destination:other,version:guest.version,previousName:'Arts'};
  assert.throws(()=>f.call(author,'movePlan',move),denied);
  assert.throws(()=>f.call(officer,'movePlan',{...move,previousName:''}),conflict);
  const pending=f.call(author,'request',{date:other,sponsor:officer.email}).requests[0];
  assert.throws(()=>f.call(officer,'movePlan',move),conflict);
  f.call(officer,'decide',{date:other,id:pending.id,decision:'reject'});
  const protectedDay='2099-01-07';
  const published={...f.data,published:{[protectedDay]:[]},archive:[{date:protectedDay,id:'protected',rows:[]}]};
  writeRoster(f.sql,published);
  assert.throws(()=>f.call(admin,'movePlan',{...move,destination:protectedDay}),conflict);
  assert.equal(f.call(author).canEdit,true);
  assert.equal(f.call(officer,'read',{date:other}).initialised,false);
  const moved=f.call(officer,'movePlan',move);
  const result=f.call(officer,'read',{date:other});
  assert.equal(result.name,'Arts');
  assert.equal(result.staff.at(-1).guest,true);
  assert.notEqual(result.staff.at(-1).id,guest.staff.at(-1).id);
  assert.equal(f.call(author,'read',{date:other}).canEdit,false);
  f.call(officer,'restorePlan',{version:moved.version,previousName:'Arts'});
  assert.equal(f.call(author).canRequest,true);
  assert.equal(f.call(author).canEdit,false);
  assert.deepEqual(f.call(officer).staff,guest.staff);
  assert.deepEqual(readRoster(f.sql).days,f.data.days);
});

for (const status of ['pending','approved']) test('A move expires a destination’s '+status+' request only after its sponsor loses duty',t=>{
  const f=fixture(t), ready=confirm(f);
  f.call(officer,'release',ready);
  const {id}=f.call(author,'request',{date:other,sponsor:officer.email}).requests[0];
  if (status==='approved') f.call(officer,'decide',{date:other,id,decision:'approve'});
  const move=()=>f.call(admin,'movePlan',{destination:other,version:ready.version,previousName:''});
  const request=()=>f.sql.exec('SELECT status FROM stapler_requests WHERE id=?',id)[0].status;
  assert.throws(move,conflict);
  assert.equal(request(),status);
  writeRoster(f.sql,{...f.data,onDuty:{[date]:[officer.email]}});
  assert.equal(f.call(author,'read',{date:other}).requests[0].status,'expired');
  assert.equal(f.call(admin,'dates').dates.some(row=>row.date===other),false);
  assert.equal(move().kind,'Moved');
  assert.equal(request(),'expired');
  writeRoster(f.sql,f.data);
  const access=f.call(author,'read',{date:other});
  assert.equal(access.canEdit,false);
  assert.equal(access.canRequest,true);
  assert.deepEqual(access.lessons,[]);
  assert.throws(()=>f.call(officer,'decide',{date:other,id,decision:'approve'}),conflict);
  assert.throws(()=>f.call(author,'acquire',{date:other,version:0,revision:1}),denied);
  assert.equal(f.call(officer,'read',{date:other}).initialised,true);
});

test('Another active sponsor still blocks a move and leaves all requests unchanged',t=>{
  const f=fixture(t), ready=confirm(f);
  f.call(officer,'release',ready);
  f.call(author,'request',{date:other,sponsor:officer.email});
  const {id}=f.call(person('applicant'),'request',{date:other,sponsor:admin.email}).requests[0];
  f.call(admin,'decide',{date:other,id,decision:'approve'});
  writeRoster(f.sql,{...f.data,onDuty:{[date]:[another.email],[other]:[another.email]}});
  assert.equal(f.call(another,'read',{date:other}).requests.length,0);
  assert.throws(()=>f.call(another,'movePlan',{destination:other,version:ready.version,previousName:''}),conflict);
  assert.deepEqual(f.sql.exec('SELECT status FROM stapler_requests WHERE day=? ORDER BY rowid',other)
    .map(row=>row.status),['pending','approved']);
  assert.equal(f.call(another).confirmedVersion,ready.version);
  assert.equal(f.call(another,'read',{date:other}).initialised,false);
});

test('Dated sponsor comments are optional, bounded and private to the decision',t=>{
  const f=fixture(t);
  const {id}=f.call(author,'request',{sponsor:officer.email}).requests[0];
  const decision={id,decision:'approve'};
  for(const comment of [23,'x'.repeat(501),'name\nprivate'])
    assert.throws(()=>f.call(officer,'decide',{...decision,comment}),{status:400});
  assert.equal(f.call(author).requests[0].status,'pending');
  f.call(officer,'decide',{...decision,comment:'  Check the hall first.  '});
  assert.equal(f.call(author).requests[0].comment,'Check the hall first.');
  assert.equal(f.call(admin).requests[0].comment,'Check the hall first.');
  assert.doesNotMatch(JSON.stringify(f.call(another)),/Check the hall/);
  assert.doesNotMatch(JSON.stringify(f.call(author,'read',{date:other})),/Check the hall/);
  assert.doesNotMatch(JSON.stringify(f.call(author,'dates')),/Check the hall/);
  f.call(admin,'decide',{id,decision:'revoke',comment:'Duty changed.'});
  assert.equal(f.call(author).requests[0].comment,'Duty changed.');
  assert.equal(f.call(author).canEdit,false);
});

test('Only admins can review and release the exact abandoned lock without changing a revision',t=>{
  const f=fixture(t), start=f.acquire();
  const review=()=>f.call(admin,'reviewLock',{version:0});
  const release=lock=>f.call(admin,'releaseAbandoned',{version:0,lock},now+1);
  const {lock}=review();
  assert.equal(lock.owner,officer.email);
  assert.doesNotMatch(JSON.stringify(review()),new RegExp(start.token+'|lessons|staff'));
  for (const action of ['reviewLock','releaseAbandoned'])
    assert.throws(()=>f.call(officer,action,{version:0,lock}),denied);
  f.call(officer,'renew',command(start),now+1);
  assert.throws(()=>release(lock),conflict);
  const renewed=review().lock;
  f.call(officer,'release',command(start),now+1);
  const second=f.acquire(officer,0,1,now+1);
  assert.throws(()=>release(renewed),conflict);
  assert.throws(()=>release({...review().lock,owner:another.email}),conflict);
  assert.deepEqual(release(review().lock),{released:true,date,version:0});
  assert.throws(()=>release(renewed),conflict);
  assert.throws(()=>f.call(officer,'renew',command(second),now+2),conflict);
  assert.deepEqual(f.call(admin).lessons,start.lessons);
});

test('Imported cover keeps original aliases through draft, history and copy but applies only the new teachers',t=>{
  const f=fixture(t);
  f.data.days[date].staff[2].group='EO';
  writeRoster(f.sql,f.data);
  const start=f.acquire(), [first,second,third]=start.staff.map(p=>p.id);
  const team={...start.lessons[0],teachers:[third,second],coverFor:[first,second]};
  const parked={...team,id:'waiting',pit:true,teachers:[second],coverFor:[first],periods:''};
  const cards=[team,parked];
  const saved=f.call(officer,'save',{...command(start),lessons:cards});
  assert.deepEqual(saved.lessons,cards);
  const confirmed=f.call(officer,'confirm',command(saved,start.token));
  const history=f.call(officer,'preview',{...command(confirmed,start.token),targetVersion:saved.version});
  assert.deepEqual(history.preview,cards);
  const copy=f.call(officer,'acquire',{date:other,version:0,revision:1,copy:{date,version:confirmed.version}});
  const [a,b,c]=copy.staff.map(p=>p.id);
  assert.deepEqual(copy.lessons[0].teachers,[c,b]);
  assert.deepEqual(copy.lessons[0].coverFor,[a,b]);
  assert.deepEqual(copy.lessons[1].coverFor,[a]);
  assert.doesNotMatch(JSON.stringify(copy.lessons),new RegExp([first,second,third,'private_'].join('|')));
  const applied=f.activate(officer,command(confirmed,start.token));
  const day=applied.days[date];
  assert.equal(day.lessons.length,1);
  assert.deepEqual(day.lessons[0].teachers,['private_2','private_1']);
  assert.deepEqual(day.absences,f.data.days[date].absences);
  assert.deepEqual(day.assignments,[]);
  assert.doesNotMatch(JSON.stringify(day),/coverFor/);
  assert.doesNotMatch(JSON.stringify(f.call(officer).operational),/coverFor/);
  assert.deepEqual(f.call(officer).lessons,cards);
  const rows=display(day);
  const published={...applied,archive:[{date,id:'synthetic',rows}],published:{[date]:rows},visibility:{[date]:true}};
  saveTimetable(f.sql,applied,published);
  writeRoster(f.sql,published);
  const visible=publishedTimetable(f.sql,date).day;
  assert.deepEqual(visible.staff.map(p=>p.name),['Second','Other']);
  assert.doesNotMatch(JSON.stringify(visible),/coverFor|private_|waiting/);
});

test('Cover references are unique local aliases aligned to each teacher, with no links on planning markers',t=>{
  const f=fixture(t), start=f.acquire(), [first,second]=start.staff.map(p=>p.id);
  const row=start.lessons[0];
  const save=change=>f.call(officer,'save',{...command(start),lessons:[{...row,...change}]});
  for (const coverFor of [null,first,[],[second,first],['private_1'],['Private note'],[{}]])
    assert.throws(()=>save({coverFor}),{status:400});
  for (const change of [
    {teachers:[first,second],coverFor:[second,second]},
    {mat:'teacher',suspended:true,coverFor:[second]},
    {mat:'class',suspended:true,teachers:[],coverFor:[]},
    {recess:true,teachers:[],coverFor:[],subject:'Recess',venue:'',defaultPeriods:'1,2'},
  ]) assert.throws(()=>save(change),{status:400});
  const held={...row,suspended:true,coverFor:[second]};
  assert.deepEqual(f.call(officer,'validate',{...command(start),lessons:[held]}).preview,[held]);
  const same=save({coverFor:[first]});
  assert.deepEqual(same.lessons,start.lessons);
  assert.deepEqual(f.call(officer).lessons,start.lessons);
});

test('Custom classes have protected revisions, retain group membership and copy independently',t=>{
  const f=fixture(t), first=f.acquire();
  const edit=(state,classEdit)=>f.call(officer,'configure',{...command(state,first.token),classEdit});
  assert.throws(()=>edit(first,{action:'delete',name:'4A'}),/custom/);
  const added=edit(first,{action:'add',name:'4B'});
  assert.deepEqual(added.customClasses,['4B']);
  const draft=f.call(officer,'save',{...command(added,first.token),lessons:added.lessons.map(l=>({...l,className:'4B · Group 1'}))});
  const renamed=edit(draft,{action:'rename',name:'4B',next:'4C'});
  assert.equal(renamed.lessons[0].className,'4C · Group 1');
  const ready=f.call(officer,'confirm',command(renamed,first.token));
  const copy=f.call(officer,'acquire',{date:other,version:0,revision:1,copy:{date,version:ready.version}});
  assert.deepEqual(copy.customClasses,['4C']);
  const deleted=edit(ready,{action:'delete',name:'4C'});
  assert.ok(deleted.lessons[0].pit);
  assert.equal(deleted.lessons[0].periods,'1-2');
  assert.equal(deleted.lessons[0].className,'Group 1');
  assert.equal(deleted.lessons[0].groupOnly,true);
  const preview=f.call(officer,'preview',{...command(deleted,first.token),targetVersion:ready.version});
  assert.deepEqual(preview.previewSetup.customClasses,['4C']);
  assert.deepEqual(readRoster(f.sql).days,f.data.days);
});

test('Native class setup saves only with manager rights and keeps its revision history',t=>{
  const f=fixture(t), first=f.acquire();
  const lessons=[{...first.lessons[0],className:'4A, Band · Blue'}];
  const classImport={customClasses:['4A','Band','Empty'],emptyClasses:['Other']};
  const changes={...command(first),lessons,classImport};
  const preview=f.call(officer,'validate',changes);
  assert.deepEqual(preview.previewSetup.customClasses,classImport.customClasses);
  assert.equal(f.call(officer).customClasses,undefined);
  assert.throws(()=>f.call(officer,'save',{...changes,classImport:{...classImport,emptyClasses:['P4A']}}),/class/i);
  const marker={id:'break',className:'Band',recess:true,subject:'Recess',venue:'',periods:'1',defaultPeriods:'1',teachers:[]};
  assert.throws(()=>f.call(officer,'save',{...changes,lessons:[...lessons,marker]}),/recess/i);
  const saved=f.call(officer,'save',changes);
  assert.deepEqual(saved.customClasses,classImport.customClasses);
  assert.deepEqual(saved.emptyClasses,['Other']);
  assert.throws(()=>f.call(officer,'save',{...command(saved,first.token),lessons,
    classImport:{...classImport,emptyClasses:[]}}),/cannot remove/);
  const ready=f.call(officer,'confirm',command(saved,first.token));
  const copy=f.call(officer,'acquire',{date:other,version:0,revision:1,copy:{date,version:ready.version}});
  assert.deepEqual(copy.emptyClasses,['Other']);
  f.call(officer,'release',command(ready,first.token));
  const request=f.call(author,'request',{sponsor:officer.email}).requests[0];
  f.call(officer,'decide',{id:request.id,decision:'approve'});
  const editor=f.acquire(author,ready.version);
  const changed={...command(editor),lessons,classImport:{customClasses:[],emptyClasses:[]}};
  for (const action of ['validate','save']) assert.throws(()=>f.call(author,action,changed),denied);
  assert.equal(f.call(author,'preview',{...command(editor),targetVersion:0}).previewSetup.canRestore,false);
  assert.deepEqual(readRoster(f.sql).days,f.data.days);
});

test('Validate and save a shared group suspension without losing membership or changing Roster',async t=>{
  const {nativePlan,restorePlan}=await import('../public/roster-stapler-native.js');
  const {suspendCards,planBulkEdit}=await import('../public/roster-stapler-cards.js');
  const starts=Array.from({length:17},(_,i)=>String(7+Math.floor(i/2)).padStart(2,'0')+':'+(i%2?'30':'00'));
  const f=fixture(t), first=f.acquire();
  const card={...first.lessons[0],className:'4A,4B · Blue'};
  const lessons=suspendCards([card],'class','4A,4B · Blue',1,2,'Assembly');
  assert.equal(lessons[0].pit,true);
  for (const className of ['4A,','4A, 4a','4A · Blue · Red']) {
    assert.throws(()=>f.call(officer,'validate',{...command(first),lessons:[{...card,className}]}),/class membership/);
    assert.throws(()=>planBulkEdit([card],{group:'4B',action:'update',values:{className}}),/distinct classes/);
  }
  const preview=f.call(officer,'validate',{...command(first),lessons});
  const saved=f.call(officer,'save',{...command(first),lessons:preview.preview});
  const file=nativePlan({...saved,date,starts});
  assert.deepEqual(restorePlan(file,{...saved,date,starts}).lessons,saved.lessons);
  assert.deepEqual(readRoster(f.sql).days,f.data.days);
});

test('STAPLER keeps group only lessons distinct from a named class through apply and restoration',t=>{
  const f=fixture(t);
  f.data.days[date].lessons[0].groupOnly=true;
  writeRoster(f.sql,f.data);
  const start=f.acquire(), group=start.lessons[0];
  assert.equal(group.groupOnly,true);
  const recess={id:'recess',className:'4A',subject:'Recess',recess:true,periods:'1',defaultPeriods:'1',teachers:[],venue:'',suspended:false};
  for (const invalid of [{...group,groupOnly:'yes'},{...group,className:''},{...recess,groupOnly:true}])
    assert.throws(()=>f.call(officer,'validate',{...command(start),lessons:[invalid]}));
  const saved=f.call(officer,'save',{...command(start),lessons:[group,recess]});
  const confirmed=f.call(officer,'confirm',command(saved,start.token));
  const next=f.activate(officer,command(confirmed,start.token));
  assert.equal(next.days[date].lessons.length,1);
  assert.equal(next.days[date].lessons[0].groupOnly,true);
  assert.equal(originalGrid(f.sql,date).lessons[0].groupOnly,true);
});

test('Linked cover survives a new revision and a dated copy without sharing card IDs or operational metadata',t=>{
  const f=fixture(t), start=f.acquire();
  const [first,second]=start.staff.map(p=>p.id);
  const base={...start.lessons[0],periods:'1'};
  const replacement={...base,teachers:[second],coverFor:[first],coverRefs:[{period:1,displaced:'other'}]};
  const displaced={...base,id:'other',className:'5B',teachers:[second],subject:'Music',pit:true};
  const save=refs=>f.call(officer,'save',{...command(start),lessons:[{...replacement,coverRefs:refs},displaced]});
  for (const refs of [null,[],[null],[{period:1,displaced:'missing'}],[{period:1,displaced:'other',note:'private'}],
    [{period:2,original:'other'}],[{period:1,displaced:replacement.id}]])
    assert.throws(()=>save(refs),{status:400});
  const saved=save(replacement.coverRefs);
  const ready=f.call(officer,'confirm',command(saved,start.token));
  assert.deepEqual(ready.lessons[0].coverRefs,replacement.coverRefs);
  const copy=f.call(officer,'acquire',{version:0,date:other,revision:1,copy:{date,version:ready.version}});
  assert.notEqual(copy.lessons[1].id,'other');
  assert.equal(copy.lessons[0].coverRefs[0].displaced,copy.lessons[1].id);
  assert.doesNotMatch(JSON.stringify(copy.lessons),/private_|"other"/);
  const copied=f.call(officer,'save',{...command(copy),lessons:copy.lessons});
  assert.deepEqual(copied.lessons,copy.lessons);
  const live=f.activate(officer,command(ready,start.token));
  assert.deepEqual(live.days[date].lessons.map(r=>r.teachers),[['private_1']]);
  assert.doesNotMatch(JSON.stringify(live.days[date].lessons),/coverRefs|coverFor|displaced|other/);
});

test('Linked original must be a unique placed card in the correct slot',t=>{
  const f=fixture(t), start=f.acquire();
  const [first,second]=start.staff.map(p=>p.id);
  const original={...start.lessons[0],periods:'1'};
  const cover={...original,id:'replacement',teachers:[second],pit:true,coverFor:[first],
    coverRefs:[{period:1,original:original.id}]};
  const validate=row=>f.call(officer,'validate',{...command(start),lessons:[row,cover]});
  assert.deepEqual(validate(original).preview[1],cover);
  for (const patch of [{periods:'2'},{pit:true},{suspended:true},{className:'4B'},{teachers:[second]},{groupOnly:true}])
    assert.throws(()=>validate({...original,...patch}),{status:400});
});

test('Workbook review receives just the imported week for the selected date, including an override',t=>{
  const f=fixture(t);
  f.sql.exec('CREATE TABLE roster_baselines(id TEXT,start TEXT,finish TEXT,saved INTEGER,sources TEXT)');
  f.sql.exec('INSERT INTO roster_baselines VALUES(?,?,?,?,?)','older',date,other,1,JSON.stringify([{date,week:'odd'}]));
  f.sql.exec('INSERT INTO roster_baselines VALUES(?,?,?,?,?)','new',date,other,2,
    JSON.stringify([{date,week:'even'},{date:other,week:'odd'}]));
  const plan=f.acquire(officer);
  assert.equal(plan.parity,'even');
  assert.ok(!('sources' in plan));
  assert.equal(f.call(officer,'read').parity,'even');
  assert.ok(!('parity' in f.call(author,'read')));
});

test('Manager reviews and restores native guests and times with the cards in one reversible revision',t=>{
  const f=fixture(t), start=f.acquire(), auth=command(start);
  const guest={id:'guest_'+crypto.randomUUID(),name:'Drama teacher'};
  const starts=Array.from({length:17},(_,p)=>String(8+Math.floor(p/2)).padStart(2,'0')+':'+(p%2?'30':'00'));
  const classImport={customClasses:['Stage'],emptyClasses:[],guests:[guest],starts};
  const lessons=[{...start.lessons[0],className:'Stage',teachers:[guest.id]}];
  const props={...auth,lessons,classImport};
  const preview=f.call(officer,'validate',props);
  assert.equal(preview.previewSetup.staffChanged,true);
  assert.equal(preview.previewSetup.timesChanged,true);
  assert.deepEqual(preview.previewSetup.staff,[...start.staff,{...guest,guest:true}]);
  assert.deepEqual(preview.previewSetup.starts,starts);
  assert.match(preview.blocked,/Custom times/);
  assert.equal(preview.version,0);
  assert.deepEqual(f.call(officer).staff,start.staff);
  assert.equal(f.call(officer).starts,undefined);
  const saved=f.call(officer,'save',props);
  assert.equal(saved.version,1);
  assert.deepEqual(saved.staff,preview.previewSetup.staff);
  assert.deepEqual(saved.lessons,lessons);
  assert.deepEqual(f.call(officer).starts,starts);
  assert.throws(()=>f.call(officer,'save',props),conflict);
  const standard=f.call(officer,'configure',{...command(saved,start.token),starts:null});
  assert.match(standard.blocked,/Link custom teachers/);
  const confirmed=f.call(officer,'confirm',command(standard,start.token));
  assert.throws(()=>f.activate(officer,command(confirmed,start.token)),/Link custom teachers/);
  const restored=f.call(officer,'revert',{...command(confirmed,start.token),targetVersion:0});
  assert.deepEqual(restored.staff,start.staff);
  assert.equal(restored.starts,undefined);
  assert.deepEqual(readRoster(f.sql).days,f.data.days);
});

test('Native setup cannot replace staff, link visitors, import private data or bypass sponsorship',t=>{
  const f=fixture(t), start=f.acquire(), guest={id:'guest_'+crypto.randomUUID(),name:'New staff'};
  const base={customClasses:[],emptyClasses:[],guests:[guest]};
  for (const invalid of [{staff:[guest]},{members:[]},{confirmed:true},{starts:null},{starts:['12:30']},
      {guests:[{...guest,email:'other@gsps.edu.sg'}]},{guests:[{...guest,link:true}]},
      {guests:[{...guest,id:start.staff[0].id}]},{guests:[guest,{...guest,name:'Other'}]},
      {guests:[{...guest,name:'  FIRST  '}]},{guests:[guest,{...guest,id:'guest_'+crypto.randomUUID()}]}]) {
    assert.throws(()=>f.call(officer,'save',{...command(start),classImport:{...base,...invalid},lessons:start.lessons}),{status:400});
  }
  assert.equal(f.call(officer).version,0);
  const request=f.call(author,'request',{sponsor:officer.email}).requests[0];
  f.call(officer,'decide',{id:request.id,decision:'approve'});
  f.call(officer,'release',command(start));
  const editor=f.acquire(author);
  for (const action of ['validate','save']) assert.throws(()=>f.call(author,action,
    {...command(editor),classImport:base,lessons:start.lessons}),denied);
  assert.deepEqual(f.call(officer).staff,start.staff);
});

function followRecess(f) {
  const day=f.data.days[date];
  day.recess={baseName:'Break',activations:[{id:'follow',from:date,to:date,
    levels:[4],periodsByLevel:{},followLevels:[4]}]};
  day.formClasses=[{name:'4A',level:4,venue:'Room A',suffix:'Apple'},{name:'4B',level:4}];
  day.baselineRecess={4:[6]};
  writeRoster(f.sql,f.data);
  return day;
}
const breakCard=(name,period)=>({id:'break_'+name,className:name,recess:true,periods:String(period),
  defaultPeriods:'6',teachers:[],subject:'Recess',suspended:false,venue:'Private planning label'});
const duties=day=>schedule(day).demands.filter(d=>d.recessGroup)
  .map(d=>[d.classId,d.period,d.venueId,d.recessGroup]);

test('Only Apply changes dated recess duties. A new version restores defaults and keeps explicit rules',t=>{
  const f=fixture(t), day=followRecess(f);
  day.recess.activations.push({id:'extra',from:date,to:date,levels:[4],periodsByLevel:{4:[8]}});
  writeRoster(f.sql,f.data);
  const start=f.acquire(), token=start.token;
  const lessons=[...start.lessons.filter(r=>!r.recess),breakCard('4A',8)];
  const saved=f.call(officer,'save',{...command(start),lessons});
  const ready=f.call(officer,'confirm',command(saved,token));
  assert.deepEqual(duties(readRoster(f.sql).days[date]),duties(day));
  assert.equal(ready.recessReview.before.length,4);
  assert.equal(ready.recessReview.after.length,3);
  assert.equal(ready.recessReview.after[0].sources.length,2);
  const a=f.activate(officer,command(ready,token));
  assert.deepEqual(duties(a.days[date]),[['4B',6,'','Break B'],['4A',8,'Room A','Break Apple'],['4B',8,'','Break B']]);
  const applied=a.days[date].appliedRecess;
  assert.equal(applied.version,ready.version);
  assert.doesNotMatch(JSON.stringify(applied),/Private|teacher|break_4A|medical|@|note/);
  assert.deepEqual(readRoster(f.sql).days[date].appliedRecess,applied);
  const again=f.acquire(officer,ready.version,2);
  const clean=f.call(officer,'save',{...command(again),lessons:lessons.filter(l=>!l.recess)},now,2);
  const reset=f.call(officer,'confirm',command(clean,again.token),now,2);
  assert.deepEqual(duties(readRoster(f.sql).days[date]),duties(a.days[date]));
  const b=f.activate(officer,command(reset,again.token),a,2);
  assert.deepEqual(duties(b.days[date]),duties(day));
  assert.equal(b.days[date].appliedRecess.version,reset.version);
  assert.deepEqual(b.days[date].appliedRecess.breaks,[]);
});

test('An older day keeps its original form duties when a lesson is parked, suspended or removed',t=>{
  const f=fixture(t), day=f.data.days[date];
  day.recess={baseName:'Break',activations:[{id:'fixed',from:date,to:date,levels:[4],periodsByLevel:{4:[6]}}]};
  day.lessons.push({...day.lessons[0],id:'b',teachers:['private_1'],className:'4B'});
  writeRoster(f.sql,f.data);
  const expected=[['4A',6,'','Break A'],['4B',6,'','Break B']];
  assert.deepEqual(duties(day),expected);
  let source=f.data, version=0, revision=1;
  for (const change of [{pit:true},{suspended:true},null]) {
    const start=f.acquire(officer,version,revision), token=start.token;
    const lessons=start.startLessons.flatMap(row=>row.id!=='b' ? [row] : change ? [{...row,...change}] : []);
    const validated=f.call(officer,'validate',{...command(start),lessons},now,revision);
    const saved=f.call(officer,'save',{...command(start),lessons},now,revision);
    const ready=f.call(officer,'confirm',command(saved,token),now,revision);
    for (const review of [validated,saved,ready]) {
      assert.equal(review.blocked,'');
      assert.deepEqual(review.recessReview.after,review.recessReview.before);
    }
    source=f.activate(officer,command(ready,token),source,revision++);
    version=ready.version;
    const applied=readRoster(f.sql).days[date];
    assert.deepEqual(applied.appliedRecess.forms.map(form=>form.name),['4A','4B']);
    assert.deepEqual(duties(applied),expected);
    assert.equal(applied.formClasses,undefined);
    assert.doesNotMatch(JSON.stringify(applied.appliedRecess),/Private|Hall|@|medical|teacher/);
  }
});

test('Recreating a recess marker cannot lengthen a verified one period break on Apply',async t=>{
  const {placeRecess}=await import('../public/stapler-board.js');
  const f=fixture(t), day=followRecess(f), start=f.acquire(), token=start.token;
  const rest=start.lessons.filter(row=>!row.recess || row.className!=='4A');
  const lessons=placeRecess(rest,['4A'],7,8);
  const checked=f.call(officer,'validate',{...command(start),lessons});
  const saved=f.call(officer,'save',{...command(start),lessons});
  const ready=f.call(officer,'confirm',command(saved,token));
  for (const result of [checked,saved,ready]) assert.match(result.blocked,/4A.*period count/i);
  assert.throws(()=>f.activate(officer,command(ready,token)),{status:409,message:/4A.*period count/i});
  assert.deepEqual(readRoster(f.sql).days[date],day);
  const corrected=f.call(officer,'save',{...command(ready,token),lessons:placeRecess(rest,['4A'],7,7)});
  const confirmed=f.call(officer,'confirm',command(corrected,token));
  const after=f.activate(officer,command(confirmed,token)).days[date];
  assert.deepEqual(duties(after).map(row=>row.slice(0,2)),[['4B',6],['4A',7]]);
});

test('Classes without baseline timing can have explicit standalone breaks',async t=>{
  const {placeRecess}=await import('../public/stapler-board.js');
  const f=fixture(t), day=followRecess(f);
  delete day.baselineRecess;
  writeRoster(f.sql,f.data);
  const start=f.acquire(), token=start.token;
  const lessons=placeRecess(start.lessons,['4A','4B'],7,8);
  const saved=f.call(officer,'save',{...command(start),lessons});
  const ready=f.call(officer,'confirm',command(saved,token));
  assert.equal(ready.blocked,'');
  assert.deepEqual(duties(f.activate(officer,command(ready,token)).days[date]).map(row=>row.slice(0,2)),
    [['4A',7],['4B',7],['4A',8],['4B',8]]);
});

for (const catalogue of [true,false]) test('A custom class with lessons cannot create supervision '+(catalogue?'with':'without')+' a form catalogue',t=>{
  const f=fixture(t), day=followRecess(f);
  if (!catalogue) {
    delete day.formClasses;
    day.lessons.push({...day.lessons[0],id:'real',className:'4B',teachers:['private_1']});
    writeRoster(f.sql,f.data);
  }
  const start=f.acquire(), token=start.token;
  const setup=f.call(officer,'configure',{...command(start),classEdit:{action:'add',name:'4Z'}});
  const lessons=[...setup.lessons,{...setup.lessons[0],id:'art',periods:'3',className:'4Z'}];
  const checked=f.call(officer,'validate',{...command(setup,token),lessons});
  const saved=f.call(officer,'save',{...command(setup,token),lessons});
  const ready=f.call(officer,'confirm',command(saved,token));
  for (const result of [checked,saved,ready])
    assert.deepEqual(result.recessReview.after.map(s=>s.className),['4A','4B']);
  const after=f.activate(officer,command(ready,token)).days[date];
  assert.deepEqual(after.appliedRecess.forms.map(s=>s.name),['4A','4B']);
  assert.deepEqual(duties(after),duties(day));
  assert.ok(after.lessons.some(row=>row.className==='4Z'));
});

test('Missing break information stops the entire application and keeps the lease',t=>{
  const f=fixture(t), day=followRecess(f);
  delete day.baselineRecess;
  writeRoster(f.sql,f.data);
  const start=f.acquire(),token=start.token;
  const saved=f.call(officer,'save',{...command(start),lessons:[...start.lessons,breakCard('4A',8)]});
  const ready=f.call(officer,'confirm',command(saved,token));
  assert.match(ready.blocked,/4B.*timing/);
  assert.throws(()=>f.activate(officer,command(ready,token)),{status:409,message:/4B.*timing/});
  assert.equal(f.call(officer).lock.owner,officer.email);
  assert.equal(f.call(officer).appliedVersion,null);
  assert.deepEqual(readRoster(f.sql).days,f.data.days);
  const fixed=f.call(officer,'save',{...command(ready,token),lessons:[...ready.lessons,breakCard('4B',6)]});
  const complete=f.call(officer,'confirm',command(fixed,token));
  const result=f.activate(officer,command(complete,token));
  assert.equal(duties(result.days[date]).length,2);
});

test('Ordinary saves cannot add or amend the applied break evidence or the verified baseline',t=>{
  const f=fixture(t);
  const day=followRecess(f);
  for (const patch of [{appliedRecess:{version:5}},{formClasses:[]},{baselineRecess:{4:[3]}}])
    assert.throws(()=>guardStapler(f.sql,f.data,{days:{[date]:{...day,...patch}}}),conflict);
  const result=f.activate(officer,confirm(f));
  const after=result.days[date];
  assert.throws(()=>guardStapler(f.sql,result,{days:{[date]:{...after,appliedRecess:undefined}}}),conflict);
  assert.deepEqual(duties(day),duties(after));
});

test('Starting from lessons seeds only evidenced recesses and never parks a real lesson automatically',t=>{
  const f=fixture(t), day=followRecess(f);
  day.formClasses.push({name:'4C',level:4});
  day.lessons.push({...day.lessons[0],id:'busy',periods:'6',className:'P4C'});
  writeRoster(f.sql,f.data);
  const start=f.acquire();
  assert.deepEqual(start.lessons.filter(l=>l.recess).map(l=>[l.className,l.periods,l.defaultPeriods]),
    [['4A','6','6'],['4B','6','6']]);
  assert.ok(start.lessons.some(l=>l.id==='busy' && !l.pit));
  assert.match(start.blocked,/4C.*P6/);
  assert.deepEqual(readRoster(f.sql).days[date],day);
  const cards=[...start.lessons,breakCard('4C',8),breakCard('4Z',9)];
  const saved=f.call(officer,'save',{...command(start),lessons:cards});
  const ready=f.call(officer,'confirm',command(saved,start.token));
  const result=f.activate(officer,command(ready,start.token));
  assert.deepEqual(duties(result.days[date]).map(d=>d.slice(0,2)),[['4A',6],['4B',6],['4C',8]]);
  assert.ok(!result.days[date].appliedRecess.forms.some(f=>f.name==='4Z'));
  assert.deepEqual(originalGrid(f.sql,date).lessons,start.lessons.filter(l=>!l.recess));
});

test('Two aliases for the same class cannot carry competing break markers',t=>{
  const f=fixture(t), start=f.acquire();
  assert.throws(()=>f.call(officer,'save',{...command(start),lessons:[
    ...start.lessons,breakCard('4A',5),breakCard('P4A',7),
  ]}),/recess/i);
});

test('A shared lesson blocks recess markers for either form while group punctuation stays separate',t=>{
  const f=fixture(t), day=f.data.days[date];
  day.lessons[0].className='4A/4B;4C · TG/4D';
  day.formClasses=['4A','4B','4C','4D'].map(name=>({name,level:4}));
  day.baselineRecess={4:[1]};
  writeRoster(f.sql,f.data);
  const start=f.acquire();
  assert.deepEqual(start.lessons.filter(r=>r.recess).map(r=>r.className),['4D']);
  for (const action of ['validate','save']) for (const name of ['4A','4B','4C'])
    assert.throws(()=>f.call(officer,action,{...command(start),lessons:[...start.lessons,breakCard(name,1)]}),/overlaps.*P1/);
  assert.equal(f.call(officer).version,0);
});

test('A copied timetable retains verified empty form rows even without a recess period',t=>{
  const {data,sql,acquire,call}=fixture(t);
  const day=data.days[date];
  day.formClasses=[{name:'4A',level:4},{name:'4B',level:4}];
  day.baselineRecess={4:[]};
  writeRoster(sql,data);
  const draft=acquire();
  assert.deepEqual(draft.emptyClasses,['4A','4B']);
  assert.equal(draft.lessons.length,1);
  assert.deepEqual(call(officer).emptyClasses,['4A','4B']);
  assert.equal(call(author).emptyClasses,undefined);
  assert.equal(readRoster(sql).days[date].lessons.length,1);
});

test('Deleting the only lesson and both recess markers preserves the dated form catalogue',t=>{
  const {data,sql,acquire,call}=fixture(t);
  data.days[date].formClasses=[{name:'Pri 4A',level:4},{name:'4B',level:4}];
  data.days[date].baselineRecess={4:[6]};
  writeRoster(sql,data);
  const draft=acquire();
  assert.equal(draft.lessons.filter(r=>r.recess).length,2);
  const saved=call(officer,'save',{...command(draft),lessons:[]});
  assert.equal(draft.lessons.find(row=>!row.recess).className,'4A');
  assert.deepEqual(saved.emptyClasses,['Pri 4A','4B']);
  assert.equal(saved.lessons.length,0);
  assert.equal(readRoster(sql).days[date].lessons.length,1);
});

test('A retimed plan compares exact starts and ends against the original school snapshot',async t=>{
  const {originalSlots,alignIntervals,cardStatus}=await import('../public/stapler-comparison.js');
  const {clock,minute}=await import('../public/stapler-times.js');
  const f=fixture(t), initial=f.acquire();
  const {starts}=initial.initialTiming;
  assert.equal(starts.length,17);
  const shifted=starts.map(s=>clock(minute(s)+5));
  const late=f.call(officer,'configure',{...command(initial),starts:shifted});
  assert.deepEqual(late.initialTiming,initial.initialTiming);
  assert.deepEqual(f.call(officer).initialTiming,initial.initialTiming);
  assert.deepEqual(late.lessons,initial.lessons);
  const names=new Map(late.staff.map(x=>[x.id,x.name]));
  const times=alignIntervals(late.initialTiming,late);
  const original=originalSlots(late.startLessons,late.lessons,names,times);
  assert.equal(original.count,2);
  assert.equal(original.unmatched.length,2);
  assert.ok(original.unmatched[0].includes(starts[1]));
  assert.equal(original.teacher.size,0);
  assert.equal(cardStatus(late.startLessons,times)(late.lessons[0],1),'Edited');
  assert.match(late.blocked,/times/);
});

test('Renumbering unchanged intervals does not invent a change. A shorter lesson does.',async()=>{
  const {originalSlots,alignIntervals,cardStatus}=await import('../public/stapler-comparison.js');
  const before={starts:['08:00'],ends:['08:30']};
  const after={starts:['07:15','08:00'],ends:['07:45','08:30']};
  const row={id:'card',teachers:['a'],subject:'Art',className:'1A',periods:'0'};
  const next={...row,periods:'1'};
  for (const [end,changed] of [['08:30',false],['08:25',true]]) {
    const clock=alignIntervals(before,{...after,ends:['07:45',end]});
    assert.equal(cardStatus([row],clock)(next,1),changed?'Edited':'Original');
    assert.equal(originalSlots([row],[next],new Map(),clock).count,Number(changed));
  }
});

test('older school timing outside the planning day leaves review accessible with a specific warning',async()=>{
  const {usesSchoolDay,schoolTimingIssue}=await import('../public/stapler-timing-editor.js');
  const {defaultPeriodStarts}=await import('../server/wa-roster.mjs');
  const school={periodStarts:defaultPeriodStarts};
  assert.equal(usesSchoolDay({starts:defaultPeriodStarts},school),true);
  assert.equal(schoolTimingIssue(school),'');
  const late={...defaultPeriodStarts,16:'23:50'};
  assert.equal(usesSchoolDay({starts:late},{periodStarts:late}),true);
  assert.equal(schoolTimingIssue({periodStarts:late}),'');
  for (const starts of [{...defaultPeriodStarts,16:'24:00'},
      Array.from({length:17},(_,n)=>'06:'+String(2*n).padStart(2,'0'))]) {
    const ctx={periodStarts:starts};
    assert.equal(usesSchoolDay({starts},ctx),false);
    assert.match(schoolTimingIssue(ctx),/^Check Roster school times/);
  }
});

test('Operational comparison pairs only unique replacements with an unchanged lesson and teacher IDs',async()=>{
  const {rosterChanges}=await import('../public/stapler-comparison.js');
  const old={id:'prior',className:'3A',subject:'Math',teachers:['first'],periods:'3',venue:'Room'};
  const next={...old,id:'next',suspended:false};
  const delta=[[undefined,next],[old,null]];
  assert.deepEqual(rosterChanges([old],[next],delta),{links:[[old,next]],changes:[]});
  for (const change of [{teachers:['second']},{periods:'4'},{coverFor:['another']},
    {groupOnly:true},{suspended:true},{className:'3B'},{subject:'Art'},{venue:'Lab'}]) {
    const changed={...next,...change};
    const different=[[undefined,changed],[old,null]];
    assert.deepEqual(rosterChanges([old],[changed],different),{links:[],changes:different});
  }
  const copy={...old,id:'copy'};
  for (const [before,after] of [[[old,copy],[next]],[[old],[next,copy]]])
    assert.deepEqual(rosterChanges(before,after,delta),{links:[],changes:delta});
  assert.deepEqual(rosterChanges([old],[next],[[old,next]]),{links:[],changes:[[old,next]]});
});

test('the version review explains parked periods, changed reset targets and links without exposing keys',async()=>{
  const {comparisonLabels}=await import('../public/stapler-comparison.js');
  const names=new Map([['private_1','One'],['private_2','Two'],['private_3','One']]);
  const card={id:'private_M',pit:true,periods:'2',subject:'Music',venue:'Hall',className:'4A',teachers:['private_1']};
  const revised={...card,periods:'3'};
  const recess={...card,id:'break',teachers:[],recess:true,pit:false,subject:'Recess',defaultPeriods:'4'};
  const reset={...recess,defaultPeriods:'5'};
  const cover={...card,id:'relief',pit:false,teachers:['private_2'],
    coverFor:['private_1'],coverRefs:[{period:2,displaced:card.id}]};
  const next={...cover,coverRefs:[{period:2,original:card.id}]};
  const show=comparisonLabels([card,recess,cover],[revised,reset,next],names);
  const outputs=[show([card,revised]),show([recess,reset]),show([cover,next]),show([card,{...card,teachers:['private_3']}])];
  assert.match(outputs[0][0],/Card Pit.*From P2/);
  assert.match(outputs[0][1],/From P3/);
  assert.match(outputs[1][0],/Reset to P4/);
  assert.match(outputs[1][1],/Reset to P5/);
  assert.match(outputs[2][0],/Two P2 displaces 4A · Music/);
  assert.match(outputs[2][1],/Two P2 covers 4A · Music/);
  assert.match(outputs[3][1],/Teacher identity changed/);
  assert.doesNotMatch(JSON.stringify(outputs),/private_/);
});

test('Parked recess retains a reset block in saved plans and copies without cancelling fixed or following supervision',t=>{
  const f=fixture(t), day=followRecess(f);
  day.recess.activations.push({id:'fixed',from:date,to:date,levels:[4],periodsByLevel:{4:[8]}});
  writeRoster(f.sql,f.data);
  const before=duties(day), start=f.acquire();
  const marker={...breakCard('4A',7),pit:true};
  const mat={id:'suspended',className:'4A',mat:'class',teachers:[],periods:'6-8',subject:'Assembly',venue:'',suspended:true};
  const lessons=[...start.lessons.filter(r=>!r.recess),marker,mat];
  const saved=f.call(officer,'save',{...command(start),lessons});
  const ready=f.call(officer,'confirm',command(saved,start.token));
  for (const result of [saved,ready,f.call(officer)]) {
    assert.deepEqual(result.lessons.find(r=>r.recess),marker);
    assert.equal(result.blocked,'');
    assert.deepEqual(result.recessReview.after.map(r=>[r.className,r.period]),
      result.recessReview.before.map(r=>[r.className,r.period]));
  }
  const copy=f.call(officer,'acquire',{date:other,version:0,revision:1,copy:{date,version:ready.version}});
  const copied=copy.lessons.find(r=>r.recess);
  assert.deepEqual(copied,{...marker,id:copied.id});
  assert.notEqual(copied.id,marker.id);
  assert.deepEqual(duties(readRoster(f.sql).days[date]),before);
  const applied=f.activate(officer,command(ready,start.token)).days[date];
  assert.deepEqual(duties(applied),before);
  assert.deepEqual(applied.appliedRecess.breaks,[]);
  assert.equal(applied.lessons.some(r=>r.recess || r.mat || r.pit),false);
  assert.doesNotMatch(JSON.stringify(applied.appliedRecess),/Private planning label|Assembly/);
});

test('A class setup import keeps dated form names and the original spelling on shared cards',t=>{
  const {data,sql,acquire,call}=fixture(t);
  const day=data.days[date];
  day.formClasses=[{name:'Pri 4A',level:4},{name:'4B',level:4}];
  day.baselineRecess={4:[6]};
  writeRoster(sql,data);
  const draft=acquire();
  const shared={...draft.lessons[0],id:'team',periods:'3',subject:'Music',className:'P4A / 4B · Blue'};
  const classImport={customClasses:['Choir'],emptyClasses:draft.emptyClasses};
  const changes={...command(draft),lessons:[shared,...draft.lessons],classImport};
  assert.equal(call(officer,'validate',changes).validated,true);
  const saved=call(officer,'save',changes);
  assert.deepEqual(saved.emptyClasses,['Pri 4A','4B']);
  assert.deepEqual(saved.customClasses,['Choir']);
  assert.deepEqual(saved.lessons.map(row=>row.className),['P4A / 4B · Blue','4A','Pri 4A','4B']);
  assert.equal(readRoster(sql).days[date].lessons.length,1);
});

test('Only an active planner gets published subject and venue labels for a blank plan',t=>{
  const f=fixture(t);
  deploy(f);
  const data=JSON.parse([...f.sql.exec('SELECT data FROM publications')][0].data);
  data.subjects=[{id:'private1',name:'Science',short:'SCI',note:'not for display'}, {id:'private2',name:'Music'}];
  data.venues=[{id:'private3',name:'Maker space',contact:'private address'}, {name:'  Maker space  '},{name:'private@example.test'},{name:'Room\nB'}];
  f.sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify(data));
  assert.equal(f.call(author).lessonCatalogue,undefined);
  assert.equal(f.call(officer).lessonCatalogue,undefined);
  const state=f.call(officer,'acquire',standalone);
  assert.deepEqual(state.lessonCatalogue,{subjects:['Science','SCI','Music'],venues:['Maker space']});
  assert.equal(f.call(admin).lessonCatalogue,undefined);
  assert.equal(f.call(another).lessonCatalogue,undefined);
  assert.equal(f.call(officer,'release',command(state)).lessonCatalogue,undefined);
});

test('Teacher impact verifies day start links privately and only for authorised editors',t=>{
  const f=fixture(t),open=f.acquire();
  assert.equal(open.startLinksVerified,true);
  assert.ok(Array.isArray(open.initialClasses));
  assert.equal(f.call(author).initialClasses,undefined);
  assert.equal(f.call(author).startLinksVerified,undefined);
  const {id}=f.call(author,'request',{sponsor:officer.email}).requests[0];
  f.call(officer,'decide',{id,decision:'approve'});
  const saved=f.call(officer,'save',{...command(open),lessons:open.lessons});
  const approved=f.call(author);
  assert.equal(approved.startLinksVerified,true);
  assert.equal(approved.operational,undefined);
  assert.equal(approved.operationalStaff,undefined);
  assert.doesNotMatch(JSON.stringify(approved),/private_|medical|Private|members/);
  assert.equal(saved.operationalStaff[0].id,open.staff[0].id);
  const original=JSON.parse(f.sql.exec('SELECT content FROM stapler_chunks WHERE day=? AND version=0',date)[0].content);
  for (const patch of [
    {members:undefined},
    {members:original.members.slice(1)},
    {members:[...original.members,{...original.members[0],alias:'stale'}]},
    {staff:[...original.staff,original.staff[0]]},
    {members:original.members.map(m=>({...m,id:'changed_'+m.id}))},
    {staff:original.staff.map(p=>({...p,name:'Prior name'}))},
  ]) {
    f.sql.exec('UPDATE stapler_chunks SET content=? WHERE day=? AND version=0',JSON.stringify({...original,...patch}),date);
    const response=f.call(author);
    assert.equal(response.startLinksVerified,false);
    assert.doesNotMatch(JSON.stringify(response),/private_|Prior name|medical|Private|members/);
  }
  f.call(officer,'decide',{id,decision:'revoke'});
  assert.equal(f.call(author).startLinksVerified,undefined);
});

test('A namesake class conversion survives save and deleting a shared custom class preserves the whole parked block',async t=>{
  const {planBulkEdit}=await import('../public/roster-stapler-cards.js');
  const {moveCard}=await import('../public/stapler-board.js');
  const f=fixture(t), start=f.acquire();
  const call=(state,action,body)=>f.call(officer,action,{...command(state,start.token),...body});
  const added=call(start,'configure',{classEdit:{action:'add',name:'Band'}});
  const base=added.lessons[0];
  const original=call(added,'save',{lessons:[
    {...base,periods:'0',groupOnly:true},
    {...base,id:'shared',periods:'1,3,4',className:'Band, 4A · Red',teachers:added.staff.slice(0,2).map(t=>t.id)},
  ]});
  const changed=planBulkEdit(original.lessons,{action:'update',teacher:base.teachers[0],slots:[0],values:{className:'4A',group:''}});
  const converted=call(original,'save',{lessons:changed.rows});
  assert.equal(converted.lessons[0].groupOnly,undefined);
  assert.equal(converted.lessons[0].className,'4A');
  const deleted=call(converted,'configure',{classEdit:{action:'delete',name:'Band'}});
  const rows=f.call(officer).lessons;
  assert.deepEqual(rows[1],{...converted.lessons[1],pit:true,className:'4A · Red'});
  const moved=moveCard(rows,rows[1],null,null,{axis:'class',key:'4A',period:5});
  const saved=call(deleted,'save',{lessons:moved});
  assert.equal(saved.lessons[1].periods,'5,7,8');
  assert.equal(saved.lessons[1].teachers.length,2);
  const preview=call(saved,'preview',{targetVersion:original.version});
  assert.deepEqual(preview.previewSetup.customClasses,['Band']);
  assert.deepEqual(readRoster(f.sql).days,f.data.days);
});

test('A dated plan freezes form levels and keeps them in a confirmed copy',async t=>{
  const {moveRecess}=await import('../public/stapler-board.js');
  const f=fixture(t),day=f.data.days[date];
  const formLevels=[{name:'4A',level:4},{name:'Orchid',level:4}];
  day.formClasses=formLevels.map(f=>({...f,venue:'Private form room'}));
  day.baselineRecess={4:[4,5]};
  writeRoster(f.sql,f.data);
  const start=f.acquire();
  assert.deepEqual(start.formLevels,formLevels);
  assert.equal(f.call(author).formLevels,undefined);
  const marker=start.lessons.find(row=>row.className==='Orchid');
  const lessons=moveRecess(start.lessons,marker,6,true,undefined,undefined,start);
  assert.deepEqual(lessons.filter(row=>row.recess).map(row=>row.periods),['6,7','6,7']);
  const saved=f.call(officer,'save',{...command(start),lessons});
  assert.deepEqual(saved.formLevels,formLevels);
  const confirmed=f.call(officer,'confirm',command(saved,start.token));
  const copy=f.call(officer,'acquire',{date:other,version:0,revision:1,copy:{date,version:confirmed.version}});
  assert.deepEqual(copy.formLevels,formLevels);
  assert.deepEqual(readRoster(f.sql).days,f.data.days);
  day.formClasses[1].level=6;
  writeRoster(f.sql,f.data);
  assert.deepEqual(f.call(officer).formLevels,formLevels);
});

test('Only reviewed setup can introduce form levels and it cannot replace or relabel an existing form',t=>{
  const f=fixture(t),start=f.acquire();
  const formLevels=[{name:'4A',level:4},{name:'Orchid',level:4}];
  const classImport={emptyClasses:['4A','Orchid'],customClasses:['4 Dance'],formLevels};
  const props={...command(start),lessons:start.lessons,classImport};
  const preview=f.call(officer,'validate',props);
  assert.deepEqual(preview.previewSetup.formLevels,formLevels);
  assert.equal(f.call(officer).formLevels,undefined);
  const saved=f.call(officer,'save',props);
  assert.deepEqual(saved.formLevels,formLevels);
  for (const forms of [null,[],[{name:'4A',level:4}], [{name:'4A',level:6},formLevels[1]],
    [...formLevels,{name:'4 Dance',level:4}],[...formLevels,{name:'Hidden',level:7}],
    [...formLevels,{name:'4B',level:4}],[...formLevels,{name:'P4A',level:4}],
    [{...formLevels[0],private:'ignore'},formLevels[1]]])
    assert.throws(()=>f.call(officer,'save',{...command(saved,start.token),lessons:saved.lessons,
      classImport:{...classImport,formLevels:forms}}),/form level/i);
  assert.equal(f.call(officer).version,saved.version);
  f.call(officer,'release',command(saved,start.token));
  const request=f.call(author,'request',{sponsor:officer.email}).requests[0];
  f.call(officer,'decide',{id:request.id,decision:'approve'});
  const editor=f.acquire(author,saved.version);
  assert.equal(f.call(author,'preview',{...command(editor),targetVersion:0}).previewSetup.canRestore,false);
  assert.throws(()=>f.call(author,'save',{...command(editor),lessons:saved.lessons,classImport}),denied);
  assert.deepEqual(readRoster(f.sql).days,f.data.days);
});

test('A confirmed or applied preview reads exactly its own cards and cannot switch to a later draft',t=>{
  const f=fixture(t), cmd=confirm(f);
  f.activate(officer,cmd);
  const open=f.acquire(officer,2,2);
  const next=f.call(officer,'save',{...command(open),lessons:[{...open.lessons[0],venue:'Other room'}]},now,2);
  assert.equal(next.version,3);
  const preview={snapshot:'confirmed',version:2};
  const result=f.call(admin,'read',preview,now,2);
  assert.equal(result.version,2);
  assert.equal(result.savedVersion,3);
  assert.equal(result.lessons[0].venue,'Room B');
  assert.equal(result.canEdit,false);
  assert.equal(result.canConfirm,false);
  assert.equal(result.token,undefined);
  assert.equal(f.call(author,'read',preview).initialised,false);
  assert.throws(()=>f.call(admin,'read',{...preview,version:3}),conflict);
  assert.throws(()=>f.call(admin,'read',{...preview,snapshot:'draft'}));
  assert.throws(()=>f.call(officer,'acquire',preview));
  const updated=f.call(officer,'confirm',command(next,open.token),now,2);
  assert.equal(updated.version,4);
  assert.throws(()=>f.call(admin,'read',preview),conflict);
  const applied=f.call(admin,'read',{snapshot:'applied',version:2},now,2);
  assert.equal(applied.lessons[0].venue,'Room B');
  assert.equal(applied.savedVersion,4);
  assert.equal(applied.confirmedVersion,4);
  assert.equal(f.call(admin).lessons[0].venue,'Other room');
});

test('A lost date action can be verified only against its own revision, actor and selected plan',t=>{
  const f=fixture(t), start=confirm(f);
  const change={version:2,previousName:'',operation:'movePlan',destination:other,requestId:crypto.randomUUID()};
  assert.throws(()=>f.call(admin,'prepareDateChange',change),conflict);
  f.call(officer,'release',start);
  assert.deepEqual(f.call(admin,'prepareDateChange',change),{date,version:2,operation:'movePlan'});
  const review=(extra={},user=admin)=>f.call(user,'checkDateChange',{...change,...extra});
  assert.deepEqual(review(),{recorded:false});
  assert.throws(()=>review({},author),denied);
  const moved=f.call(admin,'movePlan',change);
  assert.deepEqual(review(),{recorded:true,...moved});
  assert.deepEqual(review({},officer),{recorded:false});
  for(const patch of [{destination:'2099-01-08'},{requestId:crypto.randomUUID()},{operation:'deletePlan'}])
    assert.deepEqual(review(patch),{recorded:false});
  const restore={version:3,previousName:'',requestId:crypto.randomUUID()};
  f.call(admin,'restorePlan',restore);
  assert.deepEqual(review(),{recorded:true,...moved});
  const restored=f.call(admin);
  assert.ok(!JSON.stringify(restored).includes(restore.requestId));
  assert.ok(!JSON.stringify(f.call(admin,'read',{date:other})).includes(change.requestId));
  assert.throws(()=>f.call(admin,'movePlan',change),conflict);
  const reset=f.call(admin,'resetPlan',{...restore,requestId:crypto.randomUUID(),version:4});
  const recover={...restore,version:reset.version,targetVersion:4,reviewedArchive:true,requestId:crypto.randomUUID(),operation:'recoverPlan'};
  const receipt=f.call(admin,'recoverPlan',recover);
  assert.deepEqual(review(recover),{recorded:true,...receipt});
  assert.deepEqual(review({...recover,targetVersion:3}),{recorded:false});
  assert.equal(f.call(admin).lessons[0].venue,'Room B');
  assert.equal(readRoster(f.sql).days[date].lessons[0].venue,'Hall');
});

test('Planning remains possible on an explicitly unverified date. Apply must wait for calendar and timetable checks',t=>{
  const f=fixture(t);
  f.data.days[date].verified=false;
  writeRoster(f.sql,f.data);
  const cmd=confirm(f);
  assert.match(f.call(officer).blocked,/Verify the school calendar and dated timetable/);
  assert.throws(()=>f.activate(officer,cmd),{status:409,message:/Verify the school calendar/});
  assert.equal(f.call(officer).appliedVersion,null);
  assert.equal(f.call(officer).confirmedVersion,cmd.version);
});

test('Manager inspects original lessons without changing a different editor’s lease or plan',t=>{
  const f=fixture(t), cmd=confirm(f);
  const before=f.call(admin);
  const args={version:cmd.version,revision:cmd.revision,targetVersion:0};
  const result=f.call(admin,'reviewHistory',args);
  assert.equal(result.lessons[0].venue,'Hall');
  assert.equal(result.previewSetup.viewOnly,true);
  assert.equal(result.previewSetup.canRestore,false);
  assert.doesNotMatch(JSON.stringify(result),/private_|mobile|token|members|Private reason/);
  assert.throws(()=>f.call(admin,'reviewHistory',{...args,targetVersion:cmd.version}),conflict);
  assert.throws(()=>f.call(admin,'reviewHistory',{...args,version:0}),conflict);
  assert.throws(()=>f.call(author,'reviewHistory',args),denied);
  assert.deepEqual(f.call(admin),before);
  f.call(officer,'release',cmd);
});

test('Reset history distinguishes a confirmed archive from its later draft without reinstating approval',t=>{
  const f=fixture(t), cmd=confirm(f);
  f.call(officer,'release',cmd);
  const reset=f.call(officer,'resetPlan',{version:cmd.version,previousName:''});
  const [prior]=f.call(officer,'dates').resets;
  assert.equal(prior.targetVersion,cmd.version);
  assert.equal(prior.originallyConfirmed,true);
  f.call(officer,'recoverPlan',{previousName:'',version:reset.version,targetVersion:cmd.version,reviewedArchive:true});
  const current=f.call(officer);
  assert.equal(current.confirmedVersion,null);
  assert.deepEqual(f.call(officer,'dates').resets.map(row=>row.originallyConfirmed),[false,true]);
});

test('An invalid school clock cannot strand a moved date or replace valid custom times',t=>{
  const f=fixture(t);
  const confirmed=confirm(f,admin);
  f.call(admin,'release',confirmed);
  setupDispatch(f.sql);
  const settings=preferences(f.sql);
  for (let p=0;p<17;p++) settings.timing.periodStarts[p]='06:'+String(p*2).padStart(2,'0');
  savePreferences(f.sql,settings);
  const before=f.call(admin);
  assert.throws(()=>f.call(admin,'movePlan',{destination:other,version:before.version,previousName:''}),/07:30/);
  assert.equal(f.call(admin).confirmedVersion,before.confirmedVersion);
  assert.equal(f.call(admin,'read',{date:other}).initialised,false);
  const acquired=f.acquire(admin,before.version);
  const fixed=f.call(admin,'configure',{...command(acquired),starts:['08:00','08:30','09:00'],
    ends:['08:30','09:00','09:30'],endOfDayMinutes:570});
  assert.throws(()=>f.call(admin,'configure',{...command(fixed,acquired.token),starts:null}),/07:30/);
  const current=f.call(admin);
  assert.equal(current.version,fixed.version);
  assert.deepEqual(current.starts,fixed.starts);
});

test('A parked half hour can use two short school periods without changing another form or the reset time',t=>{
  const f=fixture(t), day=followRecess(f);
  setupDispatch(f.sql);
  const settings=preferences(f.sql);
  settings.timing.periodStarts[9]='11:15';
  settings.timing.periodStarts[10]='11:30';
  savePreferences(f.sql,settings);
  const before=duties(day), start=f.acquire(), token=start.token;
  const change=periods=>start.lessons.map(row=>row.recess && row.className==='4A' ? {...row,periods} : row);
  assert.throws(()=>f.call(officer,'save',{...command(start),lessons:change('8,9,10')}),/recess/);
  const lessons=change('8,9');
  const saved=f.call(officer,'save',{...command(start),lessons});
  const confirmed=f.call(officer,'confirm',command(saved,token));
  assert.equal(confirmed.blocked,'');
  assert.deepEqual(f.call(officer).lessons,lessons);
  assert.deepEqual(duties(readRoster(f.sql).days[date]),before);
  const result=f.activate(officer,command(confirmed,token)).days[date];
  assert.deepEqual(duties(result).map(row=>row[1]).sort(),[6,8,9]);
  assert.deepEqual(result.appliedRecess.breaks.find(row=>row.className==='4A').defaultPeriods,[6]);
});

test('Follow recess keeps a short P16 ending at midnight and rejects a longer replacement',t=>{
  const f=fixture(t), day=followRecess(f);
  day.policy.reliefPeriods=[...Array.from({length:13},(_,i)=>i),16];
  day.baselineRecess={4:[16]};
  writeRoster(f.sql,f.data);
  setupDispatch(f.sql);
  const settings=preferences(f.sql);
  settings.timing.periodStarts[16]='23:50';
  savePreferences(f.sql,settings);
  const start=f.acquire(), token=start.token;
  assert.deepEqual(start.recessReview.priorIssues,[]);
  const moved=start.lessons.map(row=>row.recess ? {...row,periods:'6'} : row);
  const preview=f.call(officer,'validate',{...command(start),lessons:moved});
  assert.match(preview.blocked,/changed recess duration/);
  const saved=f.call(officer,'save',{...command(start),lessons:start.lessons});
  const confirmed=f.call(officer,'confirm',command(saved,token));
  assert.equal(confirmed.blocked,'');
  assert.deepEqual(confirmed.recessReview.after.map(slot=>slot.period),[16,16]);
  const result=f.activate(officer,command(confirmed,token));
  assert.deepEqual(duties(result.days[date]).map(row=>row[1]),[16,16]);
});

for (const target of [[8],[]]) test('Change date protects a recorded recess default against '+(target.length?'a different period':'explicit None'),t=>{
  const f=fixture(t);
  followRecess(f);
  f.data.days[other].baselineRecess={4:target};
  writeRoster(f.sql,f.data);
  const start=f.acquire();
  const ready=f.call(officer,'save',{...command(start),lessons:start.lessons});
  const confirmed=f.call(officer,'confirm',command(ready,start.token));
  f.call(officer,'release',command(confirmed,start.token));
  const before=f.call(officer);
  const changes=()=>f.sql.exec('SELECT total_changes() AS n')[0].n;
  const prior=changes();
  assert.throws(()=>f.call(officer,'movePlan',{destination:other,version:confirmed.version,previousName:''}),
    {status:409,message:/4A.*recess.*[Cc]hoose/});
  assert.equal(changes(),prior);
  assert.deepEqual(f.call(officer),before);
  assert.equal(f.call(officer,'read',{date:other}).initialised,false);
  const copy=f.call(officer,'acquire',{date:other,version:0,revision:1,copy:{date,version:confirmed.version}});
  assert.equal(copy.lessons.find(row=>row.recess).defaultPeriods,'6');
  assert.equal(copy.confirmedVersion,null);
});

test('Change date keeps a planned break when the recorded default agrees or is missing',t=>{
  for (const target of [{4:[6],5:[8]},{5:[8]}]) {
    const f=fixture(t), day=followRecess(f);
    day.baselineRecess[5]=[7];
    f.data.days[other].baselineRecess=target;
    writeRoster(f.sql,f.data);
    const start=f.acquire();
    const lessons=start.lessons.map(row=>row.recess ? {...row,periods:'8'} : row);
    const saved=f.call(officer,'save',{...command(start),lessons});
    f.call(officer,'release',command(saved,start.token));
    f.call(officer,'movePlan',{destination:other,version:saved.version,previousName:''});
    const moved=f.call(officer,'read',{date:other});
    const marker=moved.lessons.find(row=>row.recess);
    assert.equal(marker.periods,'8');
    assert.equal(marker.defaultPeriods,'6');
    assert.equal(moved.confirmedVersion,null);
    assert.deepEqual(readRoster(f.sql).days,f.data.days);
  }
});

test('Change date checks a parked alias before expiring a destination request',t=>{
  const f=fixture(t);
  followRecess(f);
  f.data.days[other].baselineRecess={4:[7,8]};
  f.data.days[other].lessons[0].className='Primary 4A';
  writeRoster(f.sql,f.data);
  const start=f.acquire();
  const lessons=start.lessons.map(row=>row.recess ? {...row,pit:true} : row);
  const saved=f.call(officer,'save',{...command(start),lessons});
  f.call(officer,'release',command(saved,start.token));
  const {id}=f.call(author,'request',{date:other,sponsor:officer.email}).requests[0];
  writeRoster(f.sql,{...f.data,onDuty:{[date]:[officer.email]}});
  // SQLite counts even writes that roll back. The guard must precede expiry.
  const changes=()=>f.sql.exec('SELECT total_changes() AS n')[0].n;
  const before=changes();
  assert.throws(()=>f.call(admin,'movePlan',{destination:other,version:saved.version,previousName:''}),
    {status:409,message:/4A.*recess.*P7, P8.*P6/});
  assert.equal(changes(),before);
  assert.equal(f.sql.exec('SELECT status FROM stapler_requests WHERE id=?',id)[0].status,'pending');
});

test('Change date accepts a recreated break with the destination reset periods',t=>{
  const f=fixture(t);
  followRecess(f);
  f.data.days[other].baselineRecess={4:[8]};
  writeRoster(f.sql,f.data);
  const start=f.acquire();
  const lessons=start.lessons.map(row=>row.recess && row.className==='4A'
    ? {...row,id:'rebuilt',defaultPeriods:'8',periods:'9'} : row);
  const saved=f.call(officer,'save',{...command(start),lessons});
  f.call(officer,'release',command(saved,start.token));
  f.call(officer,'movePlan',{destination:other,version:saved.version,previousName:''});
  const marker=f.call(officer,'read',{date:other}).lessons.find(row=>row.recess && row.className==='4A');
  assert.equal(marker.defaultPeriods,'8');
  assert.equal(marker.periods,'9');
});
test('Moving from one SMC sponsor to another requires a fresh decision and fresh editing access',t=>{
  const f=fixture(t);
  const first=f.call(author,'request',{sponsor:officer.email}).requests[0];
  assert.throws(()=>f.call(author,'request',{sponsor:another.email}),denied);
  f.call(officer,'decide',{id:first.id,decision:'approve'});
  const started=f.acquire(author);
  const draft=started.lessons.map(row=>({...row,subject:'Drama'}));
  assert.throws(()=>f.call(another,'decide',{id:first.id,decision:'revoke'}),denied);
  assert.equal(f.call(author).lock.owner,author.email);
  f.call(officer,'decide',{id:first.id,decision:'revoke'});
  assert.equal(f.call(admin).lock,null);
  assert.deepEqual(f.call(author).lessons,[]);
  const second=f.call(author,'request',{sponsor:another.email}).requests[0];
  assert.equal(second.status,'pending');
  assert.throws(()=>f.acquire(author),denied);
  f.call(another,'decide',{id:second.id,decision:'approve'});
  assert.equal(f.call(author).canApply,false);
  assert.throws(()=>f.call(author,'validate',{...command(started),lessons:draft}),conflict);
  const acquired=f.acquire(author);
  const review=f.call(author,'validate',{...command(acquired),lessons:draft});
  assert.equal(review.preview[0].subject,'Drama');
  assert.equal(f.call(author).lessons[0].subject,'Art');
  assert.deepEqual(f.call(author).requests.map(r=>r.status),['approved','revoked']);
  assert.throws(()=>f.call(officer,'decide',{id:second.id,decision:'revoke'}),denied);
  assert.equal(f.call(author).lock.owner,author.email);
});

test('Revoking a prior grant does not strand the new independent duty manager’s draft',async t=>{
  const {retireDutyRequests}=await import('../server/roster-stapler.mjs');
  const f=fixture(t);
  f.call(officer,'release',command(f.acquire(officer)));
  const first=f.call(author,'request',{sponsor:officer.email}).requests[0];
  f.call(officer,'decide',{id:first.id,decision:'approve'});
  const duty={...f.data,onDuty:{...f.data.onDuty,[date]:[officer.email,another.email,author.email]}};
  f.transaction(()=>{
    retireDutyRequests(f.sql,f.data,duty,admin.email,now);
    writeRoster(f.sql,duty);
  });
  const manager=f.acquire(author);
  assert.equal(manager.canApply,true);
  f.call(officer,'decide',{id:first.id,decision:'revoke'});
  const live=f.call(author);
  assert.equal(live.canApply,true);
  assert.equal(live.requests.find(r=>r.id===first.id).status,'revoked');
  assert.equal(live.lock?.owner,author.email);
  const draft=manager.lessons.map(row=>({...row,subject:'Drama'}));
  assert.equal(f.call(author,'validate',{...command(manager),lessons:draft}).preview[0].subject,'Drama');
  assert.equal(f.call(author).lessons[0].subject,'Art');
});

test('A later visit cannot save an obsolete instruction by omitting the worksheet',t=>{
  const f=fixture(t), start=f.acquire(admin);
  const {className,subject,venue,teachers}=start.lessons[0];
  const worksheet={date,notes:['Day note'],entries:[{ref:'A4',instruction:'Collect slips',className,subject,venue,teachers,periods:'1'}]};
  const saved=f.call(admin,'save',{...command(start),lessons:start.lessons,worksheet});
  const cmd=command(saved,start.token);
  const changed=saved.lessons.map((row,i)=>i ? row : {...row,venue:'Studio'});
  for(const action of ['validate','save']) {
    assert.throws(()=>f.call(admin,action,{...cmd,lessons:changed}),/Instruction A4.*no longer matches/);
    assert.equal(f.call(admin).version,saved.version);
  }
  assert.deepEqual(f.call(admin,'validate',{...cmd,lessons:saved.lessons}).previewWorksheet,worksheet);
  const kept=f.call(admin,'save',{...cmd,lessons:saved.lessons});
  assert.deepEqual(kept.worksheet,worksheet);
  const reviewed={...worksheet,entries:[{...worksheet.entries[0],venue:'Studio',instruction:'Bring forms to the studio'}]};
  const fixed=f.call(admin,'save',{...command(kept,start.token),lessons:changed,worksheet:reviewed});
  assert.deepEqual(fixed.worksheet,reviewed);
});

test('Class revisions keep old duty text separate from changed lessons and preserve history',t=>{
  for (const action of ['rename','delete']) {
    const f=fixture(t), start=f.acquire(admin);
    const added=f.call(admin,'configure',{...command(start),classEdit:{action:'add',name:'4B'}});
    const lessons=added.lessons.map((r,i)=>i ? r : {...r,className:'4B · Group 1'});
    const {className,subject,venue,teachers}=lessons[0];
    const worksheet={date,notes:['Day note'],entries:[{ref:'A4',instruction:'Collect slips',className,subject,venue,teachers,periods:'1'}]};
    const saved=f.call(admin,'save',{...command(added,start.token),lessons,worksheet});
    const extra=f.call(admin,'configure',{...command(saved,start.token),classEdit:{action:'add',name:'4D'}});
    const otherClass=f.call(admin,'configure',{...command(extra,start.token),classEdit:{action:'rename',name:'4D',next:'4E'}});
    assert.deepEqual(otherClass.worksheet,worksheet);
    const next=f.call(admin,'configure',{...command(otherClass,start.token),classEdit:{action,name:'4B',...(action==='rename'?{next:'4C'}:{})}});
    assert.deepEqual(next.worksheet.entries,[]);
    assert.equal(next.worksheet.notes[0],'Day note');
    assert.match(next.worksheet.notes[1],/A4.*P1.*4B · Group 1.*\nCollect slips/);
    assert.deepEqual(f.call(admin,'preview',{...command(next,start.token),targetVersion:saved.version}).previewSetup.worksheet,worksheet);
  }
});

test('Dated instructions follow the exact reviewed revision and never enter a working day',t=>{
  const f=fixture(t), start=f.acquire(admin);
  const first=start.lessons[0];
  const worksheet={date,notes:['Plan team only'],entries:[{
    ref:'A4',instruction:'Collect slips',className:first.className,subject:first.subject,venue:first.venue,
    teachers:first.teachers,periods:'1',
  }]};
  const cmd={...command(start),lessons:start.lessons,worksheet};
  for(const invalid of [{...worksheet,date:other},{...worksheet,notes:[{}]},
    {...worksheet,entries:[{...worksheet.entries[0],teachers:[start.staff[1].id]}]},
    {...worksheet,entries:[{...worksheet.entries[0],periods:'5'}]},
    {...worksheet,entries:[...worksheet.entries,...worksheet.entries]}])
    assert.throws(()=>f.call(admin,'save',{...cmd,worksheet:invalid}));
  assert.equal(f.call(admin).version,0);
  const preview=f.call(admin,'validate',cmd);
  assert.deepEqual(preview.previewWorksheet,worksheet);
  assert.equal(preview.worksheet,undefined);
  const saved=f.call(admin,'save',cmd);
  assert.deepEqual(saved.worksheet,worksheet);
  assert.deepEqual(f.call(admin).worksheet,worksheet);
  assert.throws(()=>f.call(admin,'save',cmd),conflict);
  const confirmed=f.call(admin,'confirm',command(saved,start.token));
  assert.deepEqual(confirmed.worksheet,worksheet);
  const result=f.activate(admin,command(confirmed,start.token));
  assert.doesNotMatch(JSON.stringify(result),/Plan team only|Collect slips|worksheet/);
});
function planGrant(f,teacher=author,sponsor=officer) {
  const {id}=f.call(teacher,'request',{sponsor:sponsor.email}).requests[0];
  f.call(sponsor,'decide',{id,decision:'approve'});
  return id;
}

test('A new grant after reset starts at the cleared plan and never restores the old grid',t=>{
  const f=fixture(t), confirmed=confirm(f);
  f.call(officer,'release',confirmed);
  const old=planGrant(f);
  const pending=f.call(person('guest'),'request',{sponsor:officer.email}).requests[0];
  const reset=f.call(officer,'resetPlan',{version:confirmed.version,previousName:''});
  const view=f.call(author);
  assert.equal(view.canEdit,false);
  assert.equal(view.requests.find(r=>r.id===old).status,'expired');
  assert.throws(()=>f.call(officer,'decide',{id:pending.id,decision:'approve'}),conflict);
  assert.equal(f.call(author,'dates').dates[0].initialised,false);
  const fresh=planGrant(f);
  const start=f.acquire(author,reset.version);
  assert.deepEqual(start.startLessons,[]);
  assert.deepEqual(start.history.map(r=>r.version),[reset.version]);
  assert.equal(start.history[0].source,null);
  assert.doesNotMatch(JSON.stringify(start),/Room B|"Hall"/);
  assert.equal(start.planGrant,fresh);
  for(const action of ['preview','revert']) for(const targetVersion of [0,1,2])
    assert.throws(()=>f.call(author,action,{...command(start),targetVersion}),denied);
  const saved=f.call(author,'save',{...command(start),lessons:[]});
  assert.equal(saved.planGrant,fresh);
  assert.deepEqual(saved.history.map(r=>r.version),[saved.version,reset.version]);
  f.call(author,'release',command(saved,start.token));
  f.call(officer,'recoverPlan',{version:saved.version,targetVersion:confirmed.version,previousName:'',reviewedArchive:true});
  assert.equal(f.call(author).canEdit,false);
  assert.deepEqual(f.call(author).lessons,[]);
  assert.equal(f.call(officer).lessons[0].venue,'Room B');
});

test('A grant to start a date does not follow another planner into an independent draft',t=>{
  const f=fixture(t);
  planGrant(f);
  const started=f.call(officer,'acquire',{version:0,revision:1,blank:true,name:'Different meeting'});
  assert.equal(started.initialised,true);
  assert.equal(f.call(author).canEdit,false);
  assert.equal(f.call(author).canRequest,true);
  assert.doesNotMatch(JSON.stringify(f.call(author,'dates')),/Different meeting/);
  assert.equal(f.call(author).requests[0].status,'expired');
});

test('A removed administrator cannot revive a grant on reinstatement or keep an obsolete lease',t=>{
  const f=fixture(t);
  for(const name of ['third','fourth'])
    f.sql.exec("INSERT INTO module_members VALUES('roster',?,'admin')",person(name).email);
  const suite=new Suite(f.sql,{ADMIN_EMAILS:admin.email+',second@gsps.edu.sg'});
  const actor=person('third','admin');
  const change=role=>f.transaction(()=>suite.run('roster','members',actor,{
    expectedActor:actor.email,revision:suite.members.get('roster').read().revision,
    operation:'change',emails:admin.email,role,
  }));
  const id=planGrant(f,author,admin);
  const start=f.acquire(author);
  change('power');
  assert.equal(f.call(author).canEdit,false);
  assert.equal(f.call(officer).lock,null);
  change('admin');
  assert.equal(f.call(author).requests[0].status,'expired');
  assert.equal(f.call(author).canEdit,false);
  assert.throws(()=>f.call(author,'renew',command(start)),denied);
  const fresh=planGrant(f,author,admin);
  assert.notEqual(fresh,id);
  assert.throws(()=>f.call(author,'renew',command(start)),conflict);
  const grant=f.sql.exec('SELECT approvedBy,approvedAt FROM stapler_grants WHERE request=?',id)[0];
  assert.equal(grant.approvedBy,admin.email);
  assert.equal(grant.approvedAt,now);
});
test('An older approval with no plan evidence requires a fresh grant and a fresh token',t=>{
  const f=fixture(t);
  const id=planGrant(f);
  const session=f.acquire(author);
  f.sql.exec('DELETE FROM stapler_grants WHERE request=?',id);
  assert.equal(f.call(author).canEdit,false);
  assert.equal(f.call(author,'dates').dates[0].requestStatus,'expired');
  assert.throws(()=>f.call(author,'renew',command(session)),denied);
  assert.notEqual(planGrant(f),id);
  assert.throws(()=>f.call(author,'renew',command(session)),conflict);
  assert.notEqual(f.acquire(author).token,session.token);
});

test('A sponsor who remains on dated duty retains just that authority after losing admin',async t=>{
  const {retireMemberRequests}=await import('../server/roster-stapler.mjs');
  const f=fixture(t);
  f.sql.exec("INSERT INTO module_members VALUES('roster',?,'admin')",officer.email);
  const id=planGrant(f);
  const session=f.acquire(author);
  f.sql.exec("DELETE FROM module_members WHERE module='roster' AND email=?",officer.email);
  retireMemberRequests(f.sql,[officer.email],admin.email,now,true);
  assert.equal(f.call(author,'renew',command(session)).planGrant,id);
  assert.equal(f.call(author,'read',{date:other}).canEdit,false);
});
function sponsoredSuite(t,{conflict=false}={}) {
  const f=fixture(t);
  const suite=new Suite(f.sql,{ADMIN_EMAILS:admin.email+',second@gsps.edu.sg'});
  f.sql.exec('CREATE TABLE publications(data TEXT)');
  f.sql.exec('CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const run=(actor,operation,body)=>f.transaction(()=>suite.run('roster',operation,actor,{expectedActor:actor.email,...body}));
  const plan=(actor,action,extra={})=>run(actor,'stapler',{date,action,...extra});
  const {id}=plan(author,'request',{sponsor:officer.email}).requests[0];
  plan(officer,'decide',{id,decision:'approve',allowApply:true});
  const start=plan(author,'acquire',{version:0,revision:0,copyLessons:true});
  const room=crypto.randomUUID();
  const booking={id:crypto.randomUUID(),kind:'Booking',room,date,from:'08:00',to:'09:00',
    owner:another.email,status:'Confirmed',size:1,purpose:'Private meeting'};
  f.sql.exec("INSERT INTO suite_documents VALUES ('venues',1,?)",JSON.stringify({
    rooms:[{id:room,unit:'A1',name:'Art room',buffer:0,enabled:true}],bookings:[booking]}));
  const status=()=>suite.run('venues','state',admin).data.bookings[0].status;
  const lessons=[{...start.lessons[0],teachers:[start.staff[conflict ? 0 : 1].id],className:'5B',venue:'A1'}];
  const saved=plan(author,'save',{...command(start),lessons});
  const ready=plan(author,'confirm',command(saved,start.token));
  const apply={...command(ready,start.token),planGrant:id,venueReview:ready.venueImpact};
  const send=(patch={},person=author)=>run(person,'save',{revision:0,data:{applyStapler:{...apply,...patch}}});
  return {...f,id,plan,run,start,saved,ready,apply,send,status};
}

test('Approved planner applies the confirmed plan with a reviewed count and no general roster rights',t=>{
  const f=sponsoredSuite(t);
  assert.equal(f.ready.canApply,false);
  assert.equal(f.ready.canApplyPlan,true);
  assert.equal(f.ready.venueImpact.count,1);
  for (const key of ['staffChoices','operational','operationalStaff','currentAbsences','weeklyLoad','copies'])
    assert.equal(f.ready[key],undefined);
  assert.doesNotMatch(JSON.stringify(f.ready),/Private meeting|private_|medical|80000000/);
  assert.throws(()=>f.plan(author,'absences',{version:2}),denied);
  assert.throws(()=>f.plan(author,'configure',{...f.apply,...intervals(17)}),denied);
  assert.throws(()=>f.send({date:other}),denied);
  assert.throws(()=>f.send({planGrant:'other'}),denied);
  assert.throws(()=>f.send({},person('unrelated')),denied);
  assert.throws(()=>f.send({version:1}),conflict);
  assert.throws(()=>f.send({token:'expired'}),conflict);
  assert.throws(()=>f.send({actor:admin.email}));
  assert.throws(()=>f.send({venueReview:undefined}),conflict);
  assert.throws(()=>f.send({venueReview:{...f.apply.venueReview,revision:0}}),conflict);
  assert.throws(()=>f.run(author,'save',{revision:0,data:{applyStapler:f.apply,onDuty:{}}}));
  assert.throws(()=>f.run(author,'save',{revision:0,data:{...f.data}}));
  assert.equal(f.status(),'Confirmed');
  const actions=()=>f.sql.exec('SELECT * FROM stapler_sponsored_actions ORDER BY rowid').toArray();
  assert.deepEqual(actions().map(row=>row.kind),['confirm']);
  const result=f.send();
  assert.equal(result.revision,1);
  assert.equal(f.status(),'Cancelled');
  assert.doesNotMatch(JSON.stringify(result),/Private reason|Private meeting|80000000|medical/);
  assert.equal(result.data.days,undefined);
  const data=readRoster(f.sql);
  assert.equal(data.days[date].lessons[0].className,'5B');
  assert.deepEqual(data.days[date].absences,f.data.days[date].absences);
  assert.deepEqual(data.days[other],f.data.days[other]);
  assert.deepEqual(data.onDuty,f.data.onDuty);
  assert.deepEqual(data.published,{});
  assert.throws(()=>f.send(),conflict);
  assert.deepEqual(actions().map(r=>[r.request,r.actor,r.kind,r.day,r.version]),
    ['confirm','apply'].map(kind=>[f.id,author.email,kind,date,2]));
  assert.equal(f.sql.exec("SELECT count(*) n FROM module_members WHERE email=?",author.email)[0].n,0);
});

test('Revocation and placement conflicts block a sponsored activation without disclosing the absence',t=>{
  const f=sponsoredSuite(t,{conflict:true});
  assert.match(f.ready.blocked,/duty officer/);
  assert.doesNotMatch(f.ready.blocked,/First|P1|absen/i);
  assert.throws(()=>f.send({venueReview:{date,version:2,count:0}}),
    e=>e.status===409 && /duty officer/.test(e.message) && !/First|P1|absen/i.test(e.message));
  f.plan(officer,'decide',{id:f.id,decision:'revoke'});
  assert.throws(()=>f.send(),denied);
  assert.equal(f.status(),'Confirmed');
  assert.equal(f.plan(officer,'read').appliedVersion,null);
});

test('Manager applying an approved teacher confirmation retains the actual decision provenance',t=>{
  const f=sponsoredSuite(t);
  f.plan(author,'release',{token:f.start.token});
  const manager=f.plan(officer,'acquire',{version:2,revision:0});
  f.run(officer,'save',{revision:0,data:{applyStapler:{...command(manager),venueReview:manager.venueImpact}}});
  const rows=f.sql.exec('SELECT kind,request,actor FROM stapler_sponsored_actions ORDER BY rowid');
  assert.deepEqual(rows.map(r=>[r.kind,r.request,r.actor]),[
    ['confirm',f.id,author.email],['apply',f.id,officer.email]]);
});

test('Sponsored Apply rolls back the timetable, booking, audit and lease together on a failed receipt',t=>{
  const f=sponsoredSuite(t);
  f.sql.exec("CREATE TRIGGER stop_receipt BEFORE INSERT ON suite_history WHEN NEW.module='roster' BEGIN SELECT RAISE(ABORT,'receipt failed'); END");
  assert.throws(()=>f.send(),/receipt failed/);
  assert.equal(f.status(),'Confirmed');
  assert.equal(readRoster(f.sql).days[date].lessons[0].className,'4A');
  assert.equal(f.plan(author,'read').lock.owner,author.email);
  assert.equal(f.plan(officer,'read').appliedVersion,null);
  assert.equal(f.sql.exec("SELECT COUNT(*) n FROM stapler_sponsored_actions WHERE kind='apply'")[0].n,0);
  f.sql.exec('DROP TRIGGER stop_receipt');
  assert.equal(f.send().revision,1);
  assert.equal(f.status(),'Cancelled');
});

test('A scoped approval without explicit Apply authority never acquires it from browser input',t=>{
  const f=fixture(t), id=planGrant(f);
  const confirmed=confirm(f,author);
  assert.equal(f.call(author).canApplyPlan,undefined);
  assert.throws(()=>f.activate(author,{...confirmed,planGrant:id,canApplyPlan:true,
    venueReview:{date,version:2,count:0}}),denied);
  assert.equal(f.call(author).appliedVersion,null);
});
test('A saved date retains baseline labels, empty forms and recess defaults while operational R stays current',t=>{
  const f=fixture(t), day=followRecess(f);
  const start=f.acquire(officer);
  const saved=f.call(officer,'save',{...command(start),lessons:start.lessons.filter(r=>!r.recess)});
  const confirmed=f.call(officer,'confirm',command(saved,start.token));
  const original=structuredClone(day);
  day.staff[0].name='Later label';
  day.staff[0].quota='9';
  day.formClasses=[{name:'4Z',level:4}];
  day.baselineRecess={4:[9]};
  writeRoster(f.sql,f.data);
  const reopened=f.call(officer);
  assert.deepEqual(reopened.staff,start.staff);
  assert.deepEqual(reopened.recessReview.after,confirmed.recessReview.after);
  const activated=f.activate(officer,command(confirmed,start.token));
  const applied=activated.days[date];
  assert.equal(applied.staff[0].name,original.staff[0].name);
  assert.equal(applied.staff[0].quota,'9');
  assert.deepEqual(applied.appliedRecess.defaults,original.baselineRecess);
  assert.deepEqual(applied.appliedRecess.forms.map(r=>r.name),['4A','4B']);
  assert.deepEqual(duties(applied),duties(original));
  assert.equal(publishedTimetable(f.sql,date).day.staff[0].name,original.staff[0].name);
  const changed=structuredClone(activated);
  changed.days[date].staff[0].name='After activation';
  assert.throws(()=>guardStapler(f.sql,activated,changed),conflict);
  changed.days[date].staff[0].name=original.staff[0].name;
  changed.days[date].staff[0].quota='3';
  assert.doesNotThrow(()=>guardStapler(f.sql,activated,changed));
  assert.deepEqual(activated.days[other],f.data.days[other]);
  assert.equal(day.staff[0].name,'Later label');
});

test('A verified starting assignment still needs cover after its baseline lesson disappears',t=>{
  const f=fixture(t), open=f.acquire();
  const lessons=open.lessons.map(l=>({...l,venue:'Outdoor event'}));
  const draft=f.call(officer,'save',{...command(open),lessons});
  const day=f.data.days[date];
  day.lessons=[];
  writeRoster(f.sql,f.data);
  const approved=f.call(officer,'confirm',command(draft,open.token));
  assert.equal(approved.blocked,'');
  const updated=f.activate(officer,command(approved,open.token)).days[date];
  assert.equal(updated.lessons[0].venue,'Outdoor event');
  assert.equal(schedule(updated).demands.filter(d=>d.period===1).length,1);
  assert.deepEqual(updated.absences,day.absences);
});

test('An independent copy from another date cannot assign a new class to an absent teacher',t=>{
  const f=fixture(t);
  const source=confirm(f);
  f.call(officer,'release',source);
  f.data.days[other].lessons=[];
  writeRoster(f.sql,f.data);
  const opened=f.call(officer,'acquire',{date:other,revision:1,version:0,copy:{date,version:source.version}});
  const saved=f.call(officer,'save',{...command(opened),lessons:opened.lessons});
  const ready=f.call(officer,'confirm',command(saved,opened.token));
  assert.match(ready.blocked,/Reassign new lessons/);
  assert.throws(()=>f.activate(officer,command(ready,opened.token)),conflict);
});
test('A later catalogue or default cannot fill a gap in the original evidence',t=>{
  const f=fixture(t), ready=confirm(f);
  const changed=f.data.days[date];
  changed.formClasses=[{name:'4Z',level:4}];
  changed.baselineRecess={4:[9]};
  changed.lessons=[{...changed.lessons[0],className:'4Z'}];
  writeRoster(f.sql,f.data);
  const applied=f.activate(officer,ready).days[date];
  assert.equal(applied.appliedRecess.defaults,undefined);
  assert.deepEqual(applied.appliedRecess.forms.map(row=>row.name),['4A']);
  assert.deepEqual(applied.appliedRecess.originalForms,['4A']);
  assert.deepEqual(originalGrid(f.sql,date).formClasses,[]);
  assert.equal(f.call(officer).classSource,undefined);
});

test('A changed lesson for an absent teacher cannot inherit the starting slot',t=>{
  const f=fixture(t), open=f.acquire(), day=f.data.days[date];
  day.lessons=[];
  writeRoster(f.sql,f.data);
  const lessons=open.lessons.map(l=>({...l,subject:'Music'}));
  const saved=f.call(officer,'save',{...command(open),lessons});
  const ready=f.call(officer,'confirm',command(saved,open.token));
  assert.match(ready.blocked,/Reassign new lessons/);
  assert.throws(()=>f.activate(officer,command(ready,open.token)),conflict);
});

test('Earlier snapshots without recorded forms still use their existing Apply rules',t=>{
  const f=fixture(t), day=followRecess(f), ready=confirm(f);
  f.sql.exec("UPDATE stapler_chunks SET content=json_remove(content,'$.classSource') WHERE version=0");
  const activated=f.activate(officer,ready);
  const applied=activated.days[date];
  assert.deepEqual(applied.appliedRecess.defaults,day.baselineRecess);
  assert.deepEqual(applied.appliedRecess.forms.map(row=>row.name),['4A','4B']);
  assert.equal(originalGrid(f.sql,date).formClasses,undefined);
});
test('A planning teacher still needs review when a verified teacher covers the lesson',t=>{
  const f=fixture(t), start=f.acquire(), auth=command(start);
  const guest={id:'guest_'+crypto.randomUUID(),name:'Unresolved visitor'};
  const lessons=[{...start.lessons[0],coverFor:[guest.id],teachers:[start.staff[1].id]}];
  const classImport={customClasses:[],emptyClasses:[],guests:[guest]};
  const saved=f.call(officer,'save',{...auth,lessons,classImport});
  assert.match(saved.blocked || '',/Link custom teachers/);
  const confirmed=f.call(officer,'confirm',command(saved,start.token));
  assert.throws(()=>f.activate(officer,command(confirmed,start.token)),/Link custom teachers/);
  assert.deepEqual(readRoster(f.sql).days,f.data.days);
});
