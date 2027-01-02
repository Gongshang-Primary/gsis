import test from 'node:test';
import assert from 'node:assert/strict';
import { writeRoster } from '../server/suite-roster-storage.mjs';
import { reportedAway } from '../public/roster-confirm.js';
import { defaultPeriodStarts } from '../server/wa-roster.mjs';
import { date, until, actor, absent, fixture } from './reconciliation-school.mjs';

test('bridge keeps both contributors, separate authors, instructions and one receipt after a lost reply',t=>{
  const f=fixture(t);
  f.submit(absent([1,2],{generalNote:'Private note'}));
  f.submit(absent([5,6]),'admin');
  const old=f.rows();
  const proposed=absent([2,3,4,5]);
  const preview=f.preview(proposed);
  assert.deepEqual(preview.changes[0].existing,[1,2,5,6]);
  assert.deepEqual(preview.changes[0].added,[3,4]);
  assert.deepEqual(preview.changes[0].effective,[1,2,3,4,5,6]);
  assert.deepEqual(f.rows(),old);
  const entry={...proposed,reconcile:preview.review};
  const requestId=crypto.randomUUID();
  const saved=f.submit(entry,'a',{requestId});
  assert.equal(f.submit(entry,'a',{requestId}).applied,saved.applied);
  assert.throws(()=>f.submit({...entry,periods:[3]},'a',{requestId}),/different report/);
  assert.equal(f.run('a','report-receipts',{pending:requestId}).matched,saved.applied);
  assert.deepEqual(f.rows().slice(0,2),old);
  assert.equal(f.rows().length,3);
  assert.deepEqual(f.away(),[{staffId:'ida',periods:[1,2,3,4,5,6]}]);
  assert.equal(f.preview(proposed).unchanged,true);
  const before=f.rows()[2], cancel={id:before.id,cancel:true};
  const result=f.preview(cancel,'a',before);
  assert.deepEqual(result.changes[0].removed,[3,4]);
  f.submit({...cancel,reconcile:result.review},'a',{before});
  assert.deepEqual(f.rows(),old);
  assert.deepEqual(f.away()[0].periods,[1,2,5,6]);
});

test('preview binds affected records, input, actor and calendar identity but tolerates an unrelated report',t=>{
  const f=fixture(t);
  f.submit(absent([1,2]));
  const input=absent([2,3]);
  const first=f.review(input);
  assert.throws(()=>f.submit({...first,periods:[2,4]}),/review/i);
  assert.throws(()=>f.submit(first,'admin'),/review/i);
  assert.throws(()=>f.preview({...input,alias:'b'}),/your own/);
  f.submit(absent([3]));
  assert.throws(()=>f.submit(first),/review/i);
  assert.equal(f.preview(input).unchanged,true);
  const next=f.review(absent([3,4]));
  f.submit(absent([4],{alias:'b'}),'b');
  f.submit(next);
  assert.deepEqual(f.away().find(r=>r.staffId==='ida').periods,[1,2,3,4]);
  const identity=f.review(absent([4,5]));
  f.sql.exec("UPDATE contact_profiles SET staff='new' WHERE staff='ida'");
  assert.throws(()=>f.submit(identity),/identity|review|Contacts/i);
  assert.equal(f.rows().length,4);
});

test('same day subset, extension and explicit correction preserve only the other contributions',t=>{
  const f=fixture(t);
  f.submit(absent([2,3,4]));
  assert.equal(f.preview(absent([3])).unchanged,true);
  assert.equal(f.preview(absent([1,2])).unchanged,false);
  const reduced=f.preview(absent([3],{reliefRequired:false}));
  assert.equal(reduced.changes[0].different,true);
  f.submit(f.review(absent([3,4,5,6])));
  const before=f.rows()[0], edit=absent([1,4],{id:before.id,reliefRequired:false});
  const impact=f.preview(edit,'a',before);
  assert.deepEqual(impact.changes[0].removed,[2]);
  assert.deepEqual(impact.changes[0].effective,[1,3,4,5,6]);
  f.submit({...edit,reconcile:impact.review},'a',{before});
  assert.deepEqual(f.away()[0].periods,[1,3,4,5,6]);
  assert.equal(f.rows()[0].reliefRequired,false);
  assert.equal(f.rows()[1].reliefRequired,undefined);
});

test('atomic cross week multi teacher submission skips covered dates and does not expose another calendar',t=>{
  const f=fixture(t);
  f.submit(absent([2,3]));
  f.submit(absent([3],{alias:'b',date:until}),'b');
  const input=absent([2,3],{aliases:['a','b'],until});
  assert.throws(()=>f.preview(input),/own/);
  const preview=f.preview(input,'admin');
  assert.equal(preview.changes.length,8);
  assert.equal(preview.changes.filter(r=>r.unchanged).length,1);
  const saved=f.submit({...input,reconcile:preview.review},'admin');
  assert.equal(saved.rows.length,9);
  assert.equal(f.run('a','state').data.absenceCalendar.length,4);
  assert.equal(f.run('b','state').data.absenceCalendar.length,5);
  assert.equal(f.run('c','state').data.absenceCalendar,undefined);
  assert.throws(()=>f.preview({...input,aliases:['a','A@gsps.edu.sg']},'admin'),/distinct|duplicate|once/i);
});

test('legacy clock intervals are half open, a touched bell does not mean full coverage',t=>{
  const f=fixture(t);
  const clock=(start,end)=>({date,alias:'a',start,end});
  f.submit(clock('07:34','07:42'));
  assert.equal(f.preview(clock('07:35','07:40')).unchanged,true);
  assert.equal(f.preview(clock('07:42','07:52')).changes[0].overlap,false);
  assert.equal(f.preview(absent([1])).unchanged,false);
  const full={date,alias:'a',start:'',end:''};
  const preview=f.preview(full);
  assert.equal(preview.unchanged,false);
  f.submit({...full,reconcile:preview.review});
  assert.equal(f.preview(absent([0,2,16])).unchanged,true);
  assert.equal(f.away()[0].periods.length,17);
});
for (const indexed of [false,true]) test('renamed and reassigned logins retain one permanent staff absence without disclosing private text '+indexed,t=>{
  const f=fixture(t);
  if(indexed) {
    const data=f.read();
    data.absenceCalendar=Array.from({length:520},(_,i)=>({id:crypto.randomUUID(),email:'old'+i+'@gsps.edu.sg',date:until,periods:[1]}));
    writeRoster(f.sql,data);
  }
  f.submit(absent([2,3],{generalNote:'Only for the original account'}));
  const row=f.rows().at(-1);
  assert.equal(row.reportedStaffId,'ida');
  f.sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email',?) WHERE staff='ida'",actor('new').email);
  f.sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email',?) WHERE staff='idb'",actor('a').email);
  for (const name of ['a','new']) {
    assert.equal(f.run(name,'state').data.absenceCalendar,undefined);
    assert.throws(()=>f.submit({id:row.id,cancel:true},name,{before:row}),/changed/i);
  }
  const directory=[{id:'ida',email:actor('new').email},{id:'idb',email:actor('a').email}];
  assert.deepEqual(reportedAway(f.read().days[date],f.rows(),directory,defaultPeriodStarts),
    [{staffId:'ida',periods:[2,3]}]);
  const subset=absent([3],{alias:'new'});
  assert.throws(()=>f.submit(subset,'new'),/review/i);
  const response=f.preview(subset,'new');
  assert.equal(response.unchanged,true);
  assert.deepEqual(response.changes[0].reports,[]);
  assert.ok(!JSON.stringify(response).includes('original account'));
  const more=f.review(absent([3,4],{alias:'new'}),'new');
  f.submit(more,'new');
  assert.deepEqual(reportedAway(f.read().days[date],f.rows(),directory,defaultPeriodStarts),
    [{staffId:'ida',periods:[2,3,4]}]);
  assert.equal(f.rows().find(r=>r.id===row.id).generalNote,'Only for the original account');
});

test('an intervening timetable change invalidates a reduction and leaves confirmed relief separate',t=>{
  const f=fixture(t);
  f.submit(absent([1,2,3]));
  const before=f.rows()[0];
  const correction=absent([1,3],{id:before.id});
  const checked=f.review(correction,'a',before);
  const data=f.read(),day=data.days[date];
  day.staplerDate=date;
  day.lessons[0].subject='SS';
  day.absences=[{id:'confirmed',periods:'2',staff:'ida'}];
  writeRoster(f.sql,data);
  assert.throws(()=>f.submit(checked,'a',{before}),/review/i);
  const next=f.preview(correction,'a',before);
  assert.deepEqual(next.changes[0].confirmed,[2]);
  assert.deepEqual(next.changes[0].removed,[2]);
  f.submit({...correction,reconcile:next.review},'a',{before});
  assert.deepEqual(f.read().days[date].absences,day.absences);
  assert.deepEqual(f.rows()[0].periods,[1,3]);
});
for (const local of [false,true]) test('a second contribution protects confirmed cover after cancellation, local ID '+local,t=>{
  const f=fixture(t),staffId=local ? 'plan_only' : 'ida';
  if (local) {
    const data=f.read(),day=data.days[date];
    day.staplerDate=date;
    day.staff[0].id=staffId;
    day.lessons[0].teachers=[staffId];
    writeRoster(f.sql,data);
  }
  const save=(revision,data)=>f.run('admin','save',{revision,data});
  const before=f.submit(absent([3])).rows[0];
  const input={id:before.id,cancel:true};
  const pending=f.review(input,'a',before);
  save(1,{confirmRelief:{date,id:before.id,staffId,periods:[3],confirmed:true}});
  assert.throws(()=>f.submit(pending,'a',{before}),/review/i);
  const extra=absent([3,4],{generalNote:'Another contributor'});
  const addition=f.preview(extra,'admin');
  assert.equal(addition.changes[0].different,true);
  const second=f.submit({...extra,reconcile:addition.review},'admin').rows.at(-1);
  save(3,{confirmRelief:{date,id:second.id,staffId,periods:[4],confirmed:true}});
  const preview=f.preview(input,'a',before);
  assert.deepEqual(preview.changes[0].confirmed,[3,4]);
  assert.deepEqual(preview.changes[0].removed,[]);
  f.submit({...input,reconcile:preview.review},'a',{before});
  const data=f.read(),id=data.days[date].absences[0].id;
  const held=f.run('admin','state').timetableAbsences.find(row=>row.id===id);
  assert.deepEqual(held.retained,[3]);
  assert.deepEqual(held.periods,[]);
  const release={releaseAbsence:{id,date,periods:[3],confirmed:true}};
  assert.throws(()=>save(5,release),/Another absence report/);
  assert.deepEqual(f.read(),data);
  f.submit({id:second.id,cancel:true},'a',{before:second});
  save(6,release);
  assert.deepEqual(f.read().days[date].absences.map(a=>a.periods),['4']);
});
