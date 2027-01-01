import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { readRoster } from '../server/suite-roster-storage.mjs';
import { startWeek } from '../public/roster-baselines.js';

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec(query,...args){
    const result=db.prepare(query).all(...args);
    result.toArray=()=>result.slice();
    return result;
  }};
  const admin={role:'admin',email:'admin@gsps.edu.sg'};
  const staff={role:'user',email:'staff@gsps.edu.sg'};
  const suite=new Suite(sql,{ADMIN_EMAILS:admin.email+',second@gsps.edu.sg'});
  db.exec('CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  function publish(revision,ttbName,staffId='teacher') {
    sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify({
      revision,teachers:[{id:'T',staffId,ttbName,status:'Deploy'}],
    }));
  }
  publish(3,'School name');
  const list=(user=admin)=>suite.run('roster','saved-baselines',user,{action:'list',expectedActor:user.email}).items;
  const save=(data,revision=1,user=admin)=>{
    db.exec('BEGIN');
    try {
      const r=suite.run('roster','save',user,{expectedActor:user.email,revision,data});
      db.exec('COMMIT');
      return r;
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  };
  const date='2027-01-08', through='2027-01-11';
  const days=[date,through].map((date,i)=>({date,week:i?'even':'odd',lessons:[
    {id:'asc_0_1',subject:i?'EL':'Math',periods:'1',className:'1A',teachers:['teacher']},
  ]}));
  const revision=()=>suite.run('roster','state',admin).quotaInputs.revision;
  const original={deployRevision:revision(),importBaseline:{date,through,week:'odd',staffIds:['teacher'],days}};
  const reuse=id=>({deployRevision:revision(),reuseBaseline:{id,date:'2027-01-22',through:'2027-01-25',week:'odd',
    links:[{date:'2027-01-22',source:date},{date:'2027-01-25',source:through}]}});
  const manage=(action,values={},user=admin)=>suite.run('roster','saved-baselines',user,{action,expectedActor:user.email,...values});
  return {staff,list,save,sql,publish,original,reuse,db,revision,manage};
}

test('An administrator reuses the original timetable with current Deploy names and no operational edits',t=>{
  const {staff,list,save,sql,publish,original,reuse,revision}=fixture(t);
  assert.deepEqual(list(),[]);
  save(original,0);
  const [pattern]=list();
  assert.deepEqual(pattern.sources.map(r=>r.week),['odd','even']);
  assert.equal(startWeek(pattern,'2027-01-15'),'even');
  assert.equal(startWeek(pattern,'2027-01-22'),'odd');
  assert.equal(startWeek({...pattern,week:'single'},'2027-01-15'),'single');
  assert(!JSON.stringify(pattern).includes('School name'));
  const command=reuse(pattern.id);
  assert.throws(()=>list(staff),{status:403});
  assert.throws(()=>save(command,1,staff),{status:403});
  assert.throws(()=>save(command,0),{status:409});
  publish(4,'Updated name');
  assert.throws(()=>save(command),/Deploy changed/);
  command.deployRevision=revision();
  const before=readRoster(sql);
  assert.equal(save(command).revision,2);
  const after=readRoster(sql);
  assert.deepEqual(after.days['2027-01-08'],before.days['2027-01-08']);
  assert.equal(after.days['2027-01-22'].staff[0].name,'Updated name');
  assert.equal(after.days['2027-01-22'].lessons[0].subject,'Math');
  assert.equal(after.days['2027-01-25'].lessons[0].subject,'EL');
  assert.deepEqual(after.days['2027-01-25'].assignments,[]);
  assert.equal(list().length,1);
  assert.throws(()=>save(command,2),/unused date/);
  assert.match(sql.exec('SELECT action FROM suite_history WHERE revision=2')[0].action,/Reused timetable.*2027-01-22, 2027-01-25/);
});

test('Reuse rejects unmatched weekdays, wrong weeks, extra operations, a removed teacher and duplicate dates',t=>{
  const {list,save,sql,publish,original,reuse,revision}=fixture(t);
  save(original,0);
  const [pattern]=list();
  const command=reuse(pattern.id);
  const submit=patch=>save({...command,reuseBaseline:{...command.reuseBaseline,...patch}});
  const [first,second]=command.reuseBaseline.links;
  assert.throws(()=>submit({links:[]}),/Review/);
  assert.throws(()=>submit({week:'even'}),/matching/);
  assert.throws(()=>submit({links:[first,first]}),/duplicate/);
  assert.throws(()=>submit({links:[{...first,source:second.source}]}),/matching/);
  assert.throws(()=>submit({date:'2027-01-21',links:[{...first,date:'2027-01-21'}]}),/matching/);
  assert.throws(()=>submit({date:'2027-02-31'}));
  // Two valid source links cannot stretch reuse across three school weeks.
  assert.throws(()=>submit({through:'2027-02-01'}),/through 2027-01-29/);
  assert.throws(()=>save({...command,days:{}}),/Review/);
  publish(4,'Replacement','new-teacher');
  assert.throws(()=>save({...command,deployRevision:revision()}),/published Deploy/);
  assert.equal(Object.keys(readRoster(sql).days).length,2);
});

test('Failed imports leave no template. An omitted first week still alternates for single day reuse',t=>{
  const {list,save,sql,original,reuse,db}=fixture(t);
  list();
  db.exec("CREATE TRIGGER stop BEFORE INSERT ON roster_baseline_parts BEGIN SELECT RAISE(ABORT,'interrupted'); END");
  assert.throws(()=>save(original,0),/interrupted/);
  db.exec('DROP TRIGGER stop');
  assert.deepEqual(list(),[]);
  assert.deepEqual(readRoster(sql),{});
  save(original,0);
  const command=reuse(list()[0].id);
  command.reuseBaseline.links.shift();
  save(command);
  assert.equal(readRoster(sql).days['2027-01-22'],undefined);
  assert.equal(readRoster(sql).days['2027-01-25'].lessons[0].subject,'EL');
  const next=reuse(list()[0].id);
  next.reuseBaseline.through=next.reuseBaseline.date;
  next.reuseBaseline.links.pop();
  assert.equal(save(next,2).revision,3);
});

test('Import and reuse require the exact publication reviewed when two plans share a revision',t=>{
  const {original,revision,publish,save,sql,list,reuse}=fixture(t);
  const initial=revision();
  publish(3,'Revised name');
  assert.throws(()=>save(original,0),{status:409});
  assert.deepEqual(readRoster(sql),{});
  assert.deepEqual(list(),[]);
  assert.notEqual(initial,revision());
  save({...original,deployRevision:revision()},0);
  const command=reuse(list()[0].id);
  const before=readRoster(sql);
  publish(3,'Another name');
  assert.throws(()=>save(command),{status:409});
  assert.deepEqual(readRoster(sql),before);
  save({...command,deployRevision:revision()});
  const after=readRoster(sql);
  assert.equal(after.days['2027-01-08'].staff[0].name,'Revised name');
  assert.equal(after.days['2027-01-22'].staff[0].name,'Another name');
});

test('Reuse validates a reviewed week independently when the first week is skipped',t=>{
  const {save,sql,original,reuse,list}=fixture(t);
  original.importBaseline.weekParity={'2027-01-11':'odd'};
  original.importBaseline.days[1].week='odd';
  save(original,0);
  const [pattern]=list();
  assert.deepEqual(pattern.sources.map(r=>r.week),['odd','odd']);
  const command=reuse(pattern.id);
  command.reuseBaseline.links.shift();
  assert.throws(()=>save(command),/matching/);
  command.reuseBaseline.weekParity={'2027-01-25':'odd'};
  assert.equal(save(command).revision,2);
  const saved=readRoster(sql).days;
  assert.equal(saved['2027-01-22'],undefined);
  assert.equal(saved['2027-01-25'].lessons[0].subject,'EL');
});

test('Saved timetable metadata is audited and revision protected, preserving operational days and original export',t=>{
  const {staff,list,save,sql,publish,original,reuse,manage}=fixture(t);
  save(original,0);
  const [source]=list(), {id,revision}=source;
  assert.equal(source.teachers,1);
  assert.equal(source.pruned,false);
  const previous=readRoster(sql);
  const changes={id,revision,name:'  Trial  ',start:'2027-02-01',finish:'2027-02-28'};
  for (const action of ['list','save','prune','restore','export'])
    assert.throws(()=>manage(action,changes,staff),{status:403});
  for (const patch of [{name:''},{name:'x'.repeat(161)},{name:'A\nB'},{start:'2027-02-29'},
    {start:'2027-03-01'},{finish:null},{revision:-1},{revision:undefined}])
    assert.throws(()=>manage('save',{...changes,...patch}),{status:400});
  const {item}=manage('save',changes);
  assert.deepEqual(item,{...source,name:'Trial',start:changes.start,finish:changes.finish,revision:1});
  assert.deepEqual(list(),[item]);
  for (const action of ['save','prune','export']) assert.throws(()=>manage(action,changes),{status:409});
  const stale=reuse(id);
  assert.throws(()=>save(stale),{status:409});
  const pruned=manage('prune',{id,revision:1}).item;
  assert.equal(pruned.pruned,true);
  assert.deepEqual(list(),[]);
  assert.deepEqual(manage('list',{showPruned:true}).items,[pruned]);
  stale.reuseBaseline.sourceRevision=pruned.revision;
  assert.throws(()=>save(stale),/Restore/);
  publish(4,'Updated');
  const workbook=manage('export',{id,revision:2});
  assert.deepEqual(workbook.staff,[{id:'teacher',name:'School name'}]);
  assert.deepEqual(workbook.days.map(d=>d.date),source.sources.map(s=>s.date));
  assert.equal(workbook.days[0].lessons[0].subject,'Math');
  assert.doesNotMatch(JSON.stringify(workbook),/admin@|assignments|absences|quota|available/);
  const restored=manage('restore',{id,revision:2}).item;
  assert.equal(restored.revision,3);
  assert.equal(restored.pruned,false);
  assert.deepEqual(readRoster(sql),previous);
  assert.equal(sql.exec('SELECT count(*) AS n FROM roster_baseline_versions WHERE id=?',id)[0].n,4);
  const current=reuse(id);
  current.reuseBaseline.sourceRevision=restored.revision;
  assert.equal(save(current).revision,2);
});

test('Legacy saved timetables retain counts and resolve display names only by stable ID',t=>{
  const {list,save,sql,publish,original,manage}=fixture(t);
  save(original,0);
  sql.exec('DROP TABLE roster_baseline_versions');
  sql.exec("UPDATE roster_baseline_parts SET content=json_remove(content,'$.names')");
  const [{id,teachers,revision}]=list();
  assert.equal(teachers,1);
  assert.equal(revision,0);
  publish(5,'Renamed');
  assert.equal(manage('export',{id,revision}).staff[0].name,'Renamed');
  publish(6,'Renamed','someoneElse');
  assert.equal(manage('export',{id,revision}).staff[0].name,'teacher');
  assert.equal(manage('prune',{id,revision}).item.pruned,true);
});

test('Reuse honours the recorded override when starting in the middle of a saved week',()=>{
  const record={start:'2027-01-04',week:'odd',sources:[{date:'2027-01-14',week:'odd'}]};
  assert.equal(startWeek(record,'2027-01-12'),'odd');
  assert.equal(startWeek(record,'2027-01-22'),'odd');
});
