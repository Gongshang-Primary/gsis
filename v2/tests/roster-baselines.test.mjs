import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { startWeek } from '../public/roster-baselines.js';
import { sourceWeeks } from '../server/roster-baselines.mjs';
import { teacherPattern } from '../server/roster-public-timetable.mjs';
import { stapler } from '../server/roster-stapler.mjs';
import { recessForms,reviewRecessDay } from '../public/roster-rules.js';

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
  return {admin,staff,list,save,sql,publish,original,reuse,db,revision,manage};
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

test('A saved import preserves the whole form catalogue and explicit recess choices through reuse and restore',t=>{
  const {save,sql,original,list,manage,reuse}=fixture(t);
  const baselineRecess={1:[0],2:[],3:[15,16]};
  const formClasses=[{name:'1A',level:1,suffix:'Apple',venue:'Room A'},{name:'2Bee',level:2},{name:'3C',level:3}];
  Object.assign(original.importBaseline,{baselineRecess,formClasses});
  save(original,0);
  let [item]=list();
  const action=kind=>manage(kind,{id:item.id,revision:item.revision});
  item=action('prune').item;
  item=action('restore').item;
  const exported=action('export');
  for (const source of exported.days) {
    assert.deepEqual(source.baselineRecess,baselineRecess);
    assert.deepEqual(source.formClasses,formClasses);
    assert.equal(source.baselineRecess[4],undefined);
  }
  const command=reuse(item.id);
  command.reuseBaseline.sourceRevision=item.revision;
  assert.throws(()=>save({...command,reuseBaseline:{...command.reuseBaseline,baselineRecess:{1:[7]}}}),/Review/);
  save(command);
  const {days}=readRoster(sql);
  assert.equal(Object.keys(days).length,4);
  for (const day of Object.values(days)) {
    assert.deepEqual(day.baselineRecess,baselineRecess);
    assert.deepEqual(day.formClasses,formClasses);
    assert.deepEqual(day.assignments,[]);
    assert.equal(day.appliedRecess,undefined);
  }
});

function importedBreak(t,labels) {
  const {save,sql,original}=fixture(t);
  const date='2099-01-05';
  const {days,staffIds}=original.importBaseline;
  const formClasses=['1A','1B','1C'].map(name=>({name,level:1}));
  const recess={baseName:'Break',activations:[{id:'follow',from:date,to:date,
    levels:[1],periodsByLevel:{},followLevels:[1]}]};
  const lessons=[{...days[0].lessons[0],...labels}];
  save({deployRevision:original.deployRevision,importBaseline:{date,week:'odd',
    staffIds,lessons,formClasses,baselineRecess:{1:[1]}}},0);
  return {day:readRoster(sql).days[date],recess,save,sql};
}

for (const separator of ['/',';',',']) test('Following recess checks both forms in a shared '+separator+' lesson and ignores TG punctuation',t=>{
  const {day,recess,save,sql}=importedBreak(t,{className:'1A'+separator+'1B · TG/1C;1D,1E'});
  assert.deepEqual(recessForms({lessons:day.lessons}).map(f=>f.name),['1A','1B']);
  const review=reviewRecessDay(recess,day,['07:00','07:30','08:00']);
  assert.deepEqual(review.issues.map(issue=>issue.split(' ')[0]),['1A','1B']);
  assert.throws(()=>save({recess}),/1A.*P1.*1B.*P1/);
  assert.deepEqual(readRoster(sql).days[day.date],day);
});

test('A teaching group alone cannot reserve a form during recess',t=>{
  const {day,recess,save}=importedBreak(t,{className:'1A/1B;1C,1D',groupOnly:true});
  assert.deepEqual(recessForms({lessons:day.lessons}),[]);
  assert.equal(save({recess}).revision,2);
});

test('Baseline metadata rejects alias collisions, forged fields, malformed levels and ambiguous timing atomically',t=>{
  const {save,original,list,sql}=fixture(t);
  for (const metadata of [
    {baselineRecess:{1:[1,3]}},{baselineRecess:{0:[]}},{baselineRecess:{2:[17]}},{baselineRecess:{1:null}},
    {formClasses:[{name:'1A',level:1},{name:'P1A',level:1}]},{formClasses:[{name:'2B',level:1}]},
    {formClasses:[{name:'1A',level:1,absences:['private']}]},{formClasses:[{name:'TG1',level:1}]},
    {formClasses:[{name:'1A',level:1,venue:['Hall']}]}])
    assert.throws(()=>save({...original,importBaseline:{...original.importBaseline,...metadata}},0));
  assert.deepEqual(list(),[]);
  assert.deepEqual(readRoster(sql).days ?? {},{});
});

test('Reuse points to the original pattern and both parities after pruning, with current staff names',t=>{
  const {list,save,sql,original,reuse,publish,manage,staff}=fixture(t);
  save(original,0);
  const [pattern]=list();
  const source=JSON.stringify(sourceWeeks(sql,'2027-01-08').load());
  publish(4,'Updated name');
  save(reuse(pattern.id));
  manage('prune',{id:pattern.id,revision:0});
  const dates=['2027-01-22','2027-01-25'];
  const admin={role:'admin',email:'admin@gsps.edu.sg'};
  for (const [i,date] of dates.entries()) {
    const mapping=sourceWeeks(sql,date);
    const parity=i?'even':'odd';
    assert.equal(mapping.sources.find(row=>row.date===date).week,parity);
    assert.equal(mapping.load().days.find(row=>row.date===date).lessons[0].subject,i?'EL':'Math');
    const result=teacherPattern(sql,admin,date,'Updated name');
    assert.equal(result.week,parity);
    assert.deepEqual(result.days.map(row=>row.date).sort(),dates);
    assert.deepEqual(result.days.map(row=>row.lessons[0].subject).sort(),['EL','Math']);
    assert.deepEqual(teacherPattern(sql,staff,date,'Updated name'),{days:[]});
  }
  assert.equal(JSON.stringify(sourceWeeks(sql,'2027-01-08').load()),source);
  assert.equal(sql.exec('SELECT count(*) AS n FROM roster_baselines')[0].n,1);
});

test('Single day reuse retains the other week without creating or exposing an operational date',t=>{
  const {list,save,sql,original,reuse}=fixture(t);
  save(original,0);
  const cmd=reuse(list()[0].id);
  cmd.reuseBaseline.through=cmd.reuseBaseline.date;
  cmd.reuseBaseline.links.pop();
  save(cmd);
  const {sources}=sourceWeeks(sql,'2027-01-22');
  assert.deepEqual(sources.filter(row=>row.fallbackOriginal).map(row=>row.date),['2027-01-11']);
  assert.deepEqual(sources.filter(row=>!row.fallbackOriginal).map(row=>row.date),['2027-01-22']);
  const result=teacherPattern(sql,{role:'admin'},'2027-01-22','School name');
  assert.equal(result.week,'odd');
  assert.deepEqual(result.days.map(row=>row.date).sort(),['2027-01-11','2027-01-22']);
  assert.equal(readRoster(sql).days['2027-01-25'],undefined);
  assert.equal(sourceWeeks(sql,'2027-01-25'),null);
});

test('New STAPLER copies use each selected source day’s original parity and break information',t=>{
  const {list,save,sql,original,reuse}=fixture(t);
  original.importBaseline.formClasses=[{name:'1A',level:1},{name:'2B',level:2}];
  original.importBaseline.days[0].baselineRecess={1:[6],2:[]};
  original.importBaseline.days[1].baselineRecess={1:[7],2:[4,5]};
  save(original,0);
  save(reuse(list()[0].id));
  const before=readRoster(sql);
  for (const [date,week,expected] of [
    ['2027-01-22','odd',[['1A','6']]],
    ['2027-01-25','even',[['1A','7'],['2B','4,5']]],
  ]) {
    const admin={role:'admin',email:'admin@gsps.edu.sg'};
    const opened=stapler(sql,admin,{action:'acquire',date,version:0,revision:2,copyLessons:true},2,Date.parse('2027-01-20'));
    assert.equal(opened.parity,week);
    assert.deepEqual(opened.lessons.filter(r=>r.recess).map(r=>[r.className,r.periods]),expected);
  }
  assert.deepEqual(readRoster(sql),before);
});

for (const id of ['teacher','replacement']) test('Skipping an occupied start uses reviewed names from the first imported date · '+id,async t=>{
  const {patternSheets}=await import('../public/roster-day-excel.js');
  const {list,save,sql,publish,original,revision,manage}=fixture(t);
  const {date,through,days,week,staffIds}=original.importBaseline;
  save({deployRevision:revision(),importBaseline:{...days[0],staffIds}},0);
  publish(4,'New timetable name',id);
  const lessons=days[1].lessons.map(l=>({...l,teachers:[id]}));
  save({deployRevision:revision(),importBaseline:{date,through,week,staffIds:[id],
    days:[{...days[1],lessons}],skipped:[date]}});
  const [record]=list();
  const exported=manage('export',{id:record.id,revision:0});
  assert.equal(readRoster(sql).days[date].staff[0].name,'School name');
  assert.deepEqual(sourceWeeks(sql,through).load().names,['New timetable name']);
  assert.deepEqual(exported.staff,[{id,name:'New timetable name'}]);
  assert.equal(patternSheets(exported)[1].rows[0].at(-1),'New timetable name');
  const admin={role:'admin'};
  assert.deepEqual(teacherPattern(sql,admin,through,undefined,'directory').names.teacher,['New timetable name']);
  assert.equal(teacherPattern(sql,admin,through,'New timetable name').days.length,1);
  assert.deepEqual(teacherPattern(sql,admin,through,'School name').days,[]);
});

test('A skipped override week uses the saved Monday even for midweek starts and later validity edits',async t=>{
  const {baselineDates}=await import('../public/roster-import.js');
  const {list,save,sql,original,revision,manage}=fixture(t);
  const {week,staffIds}=original.importBaseline;
  const date='2027-01-04',through='2027-01-25',target='2027-01-11',weekParity={[target]:'odd'};
  const span=baselineDates(date,through,week,12,weekParity);
  const keep=new Set([date,'2027-01-18',through]);
  const skipped=span.filter(d=>!keep.has(d.date)).map(d=>d.date);
  const days=span.filter(d=>keep.has(d.date)).map(d=>({...d,lessons:original.importBaseline.days[d.week==='odd'?0:1].lessons}));
  save({deployRevision:revision(),importBaseline:{date,through,week,staffIds,days,skipped,weekParity}},0);
  const [item]=list();
  assert.deepEqual(item.weekParity,weekParity);
  const {item:saved}=manage('save',{id:item.id,revision:0,name:'Term',start:target,finish:through});
  assert.equal(startWeek(saved,'2027-01-13'),'odd');
  assert.equal(startWeek(saved,'2027-01-25'),'even');
  const proposed=startWeek(saved,target),source=saved.sources.find(d=>d.week===proposed).date;
  save({deployRevision:revision(),reuseBaseline:{id:saved.id,sourceRevision:saved.revision,
    date:target,through:target,week:proposed,links:[{date:target,source}]}},1);
  assert.equal(readRoster(sql).days[target].lessons[0].subject,'Math');
});

for (const applied of [false,true]) test('New class and TG keep the verified empty original · '+(applied?'applied':'working'),t=>{
  const {save,sql,original}=fixture(t);
  const {date}=original.importBaseline;
  const admin={role:'admin',email:'admin@gsps.edu.sg'};
  Object.assign(original.importBaseline.days[0].lessons[0],{className:'4A · Blue',periods:'0-1'});
  Object.assign(original.importBaseline,{formClasses:[{name:'4A',level:4}],baselineRecess:{4:[5]}});
  save(original,0);
  const change={className:'6C · Orange',subject:'Actual',periods:'4',venue:'Lab'};
  if (applied) {
    const call=(action,data)=>stapler(sql,admin,{date,action,...data},1,Date.parse('2027-01-03'));
    const opened=call('acquire',{version:0,revision:1,copyLessons:true});
    const command=state=>({date,version:state.version,revision:state.revision,token:opened.token});
    const lessons=opened.lessons.map(l=>l.recess ? {...l,periods:'6'} : {...l,...change});
    const saved=call('save',{...command(opened),lessons});
    const confirmed=call('confirm',command(saved));
    save({applyStapler:{...command(confirmed),reviewedStarts:confirmed.schoolPeriodStarts}},1);
    const before=readRoster(sql);
    assert.deepEqual(before.days[date].appliedRecess.breaks[0].periods,[6]);
    const preview=stapler(sql,admin,{date,action:'read',revision:2,version:confirmed.version,previewSource:true},
      2,Date.parse('2027-01-03'));
    assert.equal(preview.retainedVersion,confirmed.version);
    assert.equal(preview.lessons.find(l=>!l.recess).className,'4A · Blue');
    assert.equal(preview.lessons.find(l=>l.recess).periods,'5');
    assert.deepEqual(readRoster(sql),before);
  } else {
    const working=readRoster(sql);
    Object.assign(working.days[date].lessons[0],change);
    save(working,1);
  }
  const weekly=(type,name)=>teacherPattern(sql,admin,date,name,type);
  assert.equal(weekly('teacher','School name').days[0].lessons[0].subject,'Math');
  for (const [type,name] of [['class','6C'],['tg','6C · Orange']]) {
    const result=weekly(type,name);
    assert.equal(result.active,applied);
    assert.equal(result.comparisonSource,'Original import');
    assert.equal(result.days[0].date,date);
    assert.deepEqual(result.days[0].lessons,[]);
    assert.deepEqual(result.days[0].staff,[]);
    assert.deepEqual(weekly(type,'Unknown').days,[]);
  }
  for (const day of [weekly('all').days[0],weekly('class','4A').days[0]]) {
    assert.equal(day.lessons[0].subject,'Math');
    assert.deepEqual(day.classBreaks,[{className:'4A',periods:[5]}]);
  }
});

test('Original and reused weekly grids retain a blank last period without adding operational timings',t=>{
  const {list,save,sql,original,reuse,manage}=fixture(t);
  const {date}=original.importBaseline;
  const admin={role:'admin'};
  for (const maxPeriod of [-1,0,3.5,40,'19']) {
    assert.throws(()=>save({...original,importBaseline:{...original.importBaseline,maxPeriod}},0),/last period/);
  }
  original.importBaseline.maxPeriod=19;
  save(original,0);
  const [item]=list();
  assert.equal(manage('export',{id:item.id,revision:0}).maxPeriod,19);
  save(reuse(item.id),1);
  for (const target of [date,'2027-01-22']) {
    assert.equal(teacherPattern(sql,admin,target,'School name').maxPeriod,19);
    assert.equal(teacherPattern(sql,admin,target,undefined,'all').maxPeriod,19);
    assert.equal(sourceWeeks(sql,target).load().maxPeriod,19);
    assert.equal(readRoster(sql).days[target].maxPeriod,undefined);
  }
});

test('An older skipped opening date warns about unverified names without rewriting them',t=>{
  const {list,save,sql,original}=fixture(t);
  const {date,through,days,week,staffIds}=original.importBaseline;
  save({...original,importBaseline:{date,through,week,staffIds,days:days.slice(1),skipped:[date]}},0);
  assert.equal(list()[0].reviewNames,undefined);
  sql.exec("UPDATE roster_baseline_parts SET content=json_remove(content,'$.nameDate')");
  assert.equal(list()[0].reviewNames,true);
  assert.deepEqual(sourceWeeks(sql,through).load().names,['School name']);
});

test('Interrupted import and reuse verify their own committed dates without repeating a write',async t=>{
  const {baselineSave}=await import('../public/roster-import.js');
  const {list,save,sql,original,reuse,manage,staff}=fixture(t);
  const dialog={actions:{lastElementChild:{}}};
  const writes=[],checks=[];
  let refreshes=0;
  const ctx={
    async save(command) {
      const revision=writes.length;
      writes.push(command);
      save(command,revision);
      throw Error('Response lost');
    },
    async savedBaselines(receipt) {
      checks.push(receipt);
      if (checks.length%2) throw Error('Read interrupted');
      return manage('receipt',receipt);
    },
    async refreshRoster() { refreshes++;this.data=readRoster(sql);return true; },
  };
  for (let i=0;i<2;i++) {
    const command=i ? reuse(list()[0].id) : original;
    const attempt=baselineSave(ctx,dialog);
    await assert.rejects(attempt(command),/Save unverified/);
    assert.equal(dialog.actions.lastElementChild.textContent,'Check save');
    await attempt(command);
    assert.equal(writes.length,i+1);
    assert.equal(refreshes,i+1);
    const receipt=checks.at(-1);
    assert.deepEqual(checks.at(-2),receipt);
    assert.equal(manage('receipt',receipt).verified,true);
    assert.equal(manage('receipt',{...receipt,dates:['2027-02-17']}).verified,false);
    assert.equal(manage('receipt',{...receipt,requestId:crypto.randomUUID()}).verified,false);
    if (i) assert.equal(manage('receipt',{...receipt,sources:[]}).verified,false);
    assert.throws(()=>manage('receipt',receipt,staff),{status:403});
  }
  assert.equal(list().length,1);
  assert.equal(Object.keys(readRoster(sql).days).length,4);
  const extra=reuse(list()[0].id);
  extra.reuseBaseline.requestId=checks.at(-1).requestId;
  assert.throws(()=>save(extra,2),/already been saved/);
});

test('A rejected request can be corrected and invalid receipt IDs cannot save dates',async t=>{
  const {baselineSave}=await import('../public/roster-import.js');
  const {list,save,original}=fixture(t);
  assert.throws(()=>save({...original,importBaseline:{...original.importBaseline,requestId:'invalid'}},0),/request/);
  assert.deepEqual(list(),[]);
  let attempts=0;
  const submit=baselineSave({async save(command) {
    if (!attempts++) throw Object.assign(Error('Invalid dates'),{status:400});
    return save(command,0);
  }});
  await assert.rejects(submit(original),/Invalid dates/);
  await submit(original);
  assert.equal(attempts,2);
  assert.equal(list().length,1);
});

test('An imported TG with the same name as its class has separate reviewed absence instructions',async t=>{
  const {baselineCommand,baselineRows}=await import('../public/roster-import.js');
  const {arrangementPreview}=await import('../server/roster-arrangements.mjs');
  const {instructionGroups}=await import('../public/report-review.js');
  const {save,sql,revision}=fixture(t);
  const date='2099-01-05',teacher={role:'user',email:'teacher@gsps.edu.sg'};
  const cells=[
    ['Math','4A','Hall',''],['Math','4A','Hall','4A'],['Math','4A','Hall','4A'],
    ['Math','4A','Lab','4A'],['Math','','Lab','4A'],['Math','4A','Lab',''],
    ['','','',''],['Math','4A','Lab',''],['Math','4A','Lab',''],
  ];
  const model={layoutMode:'single-week',single:{perDay:cells.length,blocks:[{cells}]}};
  const input=baselineCommand(date,'single',['teacher'],baselineRows(model,date,'single'));
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)','teacher',
    JSON.stringify({directoryName:'School name',email:teacher.email}));
  save({deployRevision:revision(),importBaseline:input},0);
  const {lessons}=arrangementPreview(sql,teacher,{date,email:teacher.email,periods:cells.map((_,i)=>i)});
  const rows=notes=>instructionGroups(lessons,notes).map(block=>block.map(row=>row.period));
  assert.deepEqual(rows(new Map()),[[0],[1,2],[3],[4],[5],[7,8]]);
  assert.deepEqual(rows(new Map([[2,'Different note']])),[[0],[1],[2],[3],[4],[5],[7,8]]);
});

function archivedCycle(original) {
  const slots=['odd','even'].flatMap(week=>[1,2,3,4,5].map(weekday=>({week,weekday,runs:[]})));
  slots[0].runs=[[0,0,0,'Unselected A','4A','Hall','4A']];
  slots[4].runs=[[0,1,1,'Math','1A','','']];
  slots[5].runs=[[0,1,1,'EL','1A','','']];
  slots[9].runs=[[0,2,3,'Unselected B','5B','Library','CL1']];
  const sourcePattern={version:1,layoutMode:'odd-even',teacherCount:1,maxPeriod:17,
    timing:{startMinutes:420,periodMinutes:20,endOfDayMinutes:810},slots};
  Object.assign(original.importBaseline,{sourcePattern,maxPeriod:17,requestId:crypto.randomUUID()});
  return sourcePattern;
}

test('Only a manager can explicitly retrieve an undated cycle and reuse never creates an unselected date',t=>{
  const {save,list,manage,original,reuse,sql,staff}=fixture(t);
  const complete=archivedCycle(original);
  const response=save(original,0);
  const [item]=list();
  assert.equal(item.sourceSlots,10);
  const {id}=item;
  const query={id,revision:0};
  const source=manage('source',query);
  assert.deepEqual(source.sourcePattern,complete);
  assert.deepEqual(source.names,['School name']);
  assert.equal(source.staffIds,undefined);
  assert.equal(source.days,undefined);
  assert.throws(()=>manage('source',query,staff),{status:403});
  assert.throws(()=>manage('source',query,{...staff,role:'power'}),{status:403});
  assert.throws(()=>manage('source',{...query,revision:1}),{status:409});
  const admin={role:'admin',email:'admin@gsps.edu.sg'};
  for (const value of [response,list(),readRoster(sql),manage('export',query),
    teacherPattern(sql,admin,'2027-01-08',undefined,'all'),
    teacherPattern(sql,admin,'2027-01-08',undefined,'directory')])
    assert.doesNotMatch(JSON.stringify(value),/Unselected|sourcePattern|4A|5B/);
  assert.deepEqual(Object.keys(readRoster(sql).days),['2027-01-08','2027-01-11']);
  assert.deepEqual(teacherPattern(sql,admin,'2027-01-04','School name'),{days:[]});
  const weekly=teacherPattern(sql,staff,'2027-01-08','School name');
  assert.deepEqual(weekly.days.map(day=>day.date),['2027-01-08','2027-01-11']);
  assert.doesNotMatch(JSON.stringify(weekly),/Unselected|sourcePattern|sourceSlots/);
  const command=reuse(id);
  assert.throws(()=>save({...command,reuseBaseline:{...command.reuseBaseline,sourcePattern:complete}},1));
  assert.throws(()=>save({...command,reuseBaseline:{...command.reuseBaseline,
    links:[{date:'2027-01-22',source:'2027-01-15'}]}},1),/matching/);
  save(command,1);
  assert.deepEqual(Object.keys(readRoster(sql).days),['2027-01-08','2027-01-11','2027-01-22','2027-01-25']);
  assert.doesNotMatch(JSON.stringify(teacherPattern(sql,admin,'2027-01-22',undefined,'all')),/Unselected/);
  manage('prune',query);
  assert.equal(list().length,0);
  assert.deepEqual(manage('source',{id,revision:1}).sourcePattern,complete);
  manage('restore',{id,revision:1});
  assert.deepEqual(manage('source',{id,revision:2}).sourcePattern,complete);
});

test('An archive receipt verifies dates, staff and the exact unselected source. Damage leaves dated history usable',t=>{
  const {save,manage,sql,original}=fixture(t);
  const sourcePattern=archivedCycle(original);
  save(original,0);
  const {requestId,days,staffIds}=original.importBaseline;
  const request={requestId,dates:days.map(d=>d.date)};
  const full={...request,sourcePattern,sourceStaff:staffIds};
  assert.deepEqual(manage('receipt',request),{verified:false});
  assert.deepEqual(manage('receipt',full),{verified:true});
  assert.deepEqual(manage('receipt',{...full,sourceStaff:['unknown']}),{verified:false});
  const other=structuredClone(full);
  other.sourcePattern.slots.at(-1).runs[0][3]='Unselected C';
  assert.deepEqual(manage('receipt',other),{verified:false});
  assert.deepEqual(manage('receipt',full,{role:'admin',email:'second@gsps.edu.sg'}),{verified:false});
  const query={id:requestId,revision:0};
  const [originalPart]=sql.exec('SELECT content FROM roster_baseline_patterns');
  sql.exec("UPDATE roster_baseline_patterns SET content=replace(content,'Unselected B','Unselected C')");
  assert.throws(()=>manage('source',query),{status:409});
  assert.deepEqual(manage('receipt',full),{verified:false});
  assert.equal(manage('export',query).days.length,2);
  sql.exec('UPDATE roster_baseline_patterns SET content=?,seq=1',originalPart.content);
  assert.throws(()=>manage('source',query),{status:409});
  sql.exec('DELETE FROM roster_baseline_patterns');
  assert.throws(()=>manage('source',query),{status:409});
  assert.deepEqual(manage('receipt',full),{verified:false});
});

test('A complete source and its dates share a single transaction and old imports never acquire an invented pattern',t=>{
  const {save,manage,list,db,sql,original}=fixture(t);
  list();
  db.exec("CREATE TRIGGER stop BEFORE INSERT ON roster_baseline_patterns BEGIN SELECT RAISE(ABORT,'interrupted'); END");
  const withSource=structuredClone(original);
  archivedCycle(withSource);
  assert.throws(()=>save(withSource,0),/interrupted/);
  assert.deepEqual(list(),[]);
  assert.equal(sql.exec('SELECT * FROM roster_baseline_parts').length,0);
  save(original,0);
  const [item]=list();
  assert.equal(item.sourceSlots,undefined);
  assert.throws(()=>manage('source',{id:item.id,revision:0}),/source/i);
  assert.equal(manage('export',{id:item.id,revision:0}).days.length,2);
});

test('A lost response and interrupted archive readback cause exactly one complete source write',async t=>{
  const {baselineSave}=await import('../public/roster-import.js');
  const {list,save,original,manage,sql}=fixture(t);
  const source=archivedCycle(original);
  let writes=0,checks=0;
  const ctx={
    async save(command) {
      ++writes;
      save(command,0);
      throw Error('Response interrupted');
    },
    async savedBaselines(receipt) {
      assert.deepEqual(receipt.sourcePattern,source);
      assert.deepEqual(receipt.sourceStaff,['teacher']);
      if (!checks++) throw Error('Read interrupted');
      return manage('receipt',receipt);
    },
    async refreshRoster() {this.data=readRoster(sql);return true;},
  };
  const submit=baselineSave(ctx,{actions:{lastElementChild:{}}});
  await assert.rejects(submit(original),/Save unverified/);
  await submit({importBaseline:{date:'2099-01-01'}});
  assert.equal(writes,1);
  assert.equal(checks,2);
  assert.equal(list().length,1);
  assert.equal(sql.exec('SELECT * FROM roster_baseline_patterns').length,1);
});

test('Older archives reject a fabricated complete source receipt and stale Deploy never saves one',t=>{
  const {save,original,publish,manage,list,sql,revision}=fixture(t);
  const id=crypto.randomUUID();
  const other=structuredClone(original), sourcePattern=archivedCycle(other);
  original.importBaseline.requestId=id;
  publish(4,'Changed staff name');
  assert.throws(()=>save(other,0),/Deploy changed/);
  assert.deepEqual(list(),[]);
  assert.equal(sql.exec('SELECT * FROM roster_baseline_patterns').length,0);
  original.deployRevision=revision();
  save(original,0);
  const receipt={requestId:id,dates:original.importBaseline.days.map(day=>day.date)};
  assert.deepEqual(manage('receipt',receipt),{verified:true});
  assert.deepEqual(manage('receipt',{...receipt,sourcePattern,sourceStaff:['teacher']}),{verified:false});
});

test('Multiple Unicode source parts round trip independently of dated lessons',t=>{
  const {save,manage,sql,original}=fixture(t);
  const sourcePattern=archivedCycle(original);
  original.importBaseline.maxPeriod=sourcePattern.maxPeriod=39;
  sourcePattern.reviewedLabels=true;
  for (const slot of sourcePattern.slots) if (!slot.runs.length) {
    slot.runs=Array.from({length:40},(_,p)=>[0,p,p,'🏫'.repeat(248)+p,'4A','演奏厅'.repeat(20),'Blue']);
  }
  save(original,0);
  const query={id:original.importBaseline.requestId,revision:0};
  const parts=sql.exec('SELECT seq,content FROM roster_baseline_patterns ORDER BY seq');
  assert.ok(parts.length>1);
  assert.ok(parts.every(row=>row.content.length<=131072 && !/[\uD800-\uDBFF]$/.test(row.content)));
  assert.deepEqual(manage('source',query).sourcePattern,sourcePattern);
  assert.equal(manage('export',query).days.length,2);
  sql.exec('DELETE FROM roster_baseline_patterns WHERE seq=1');
  assert.throws(()=>manage('source',query),{status:409});
  assert.equal(manage('export',query).days.length,2);
});

for (const reused of [false,true]) test('Start STAPLER directly from the original odd and even upload · reused '+reused,t=>{
  const {admin,save,sql,original,list,reuse}=fixture(t);
  save(original,0);
  const [{id}]=list();
  if (reused) save(reuse(id));
  const before=readRoster(sql), revision=reused?2:1;
  const dates=reused?['2027-01-22','2027-01-25']:['2027-01-08','2027-01-11'];
  for (const [i,date] of dates.entries()) {
    const run=(action,extra={})=>stapler(sql,admin,{date,action,version:0,revision,...extra},revision,Date.parse('2027-01-02'));
    const {upload}=run('read');
    assert.deepEqual(upload,{week:i?'even':'odd',reused,teachers:1,lessons:1,breaks:0,changed:false});
    const preview=run('read',{upload});
    assert.equal(preview.initialised,false);
    assert.equal(preview.previewUpload,true);
    assert.equal(preview.lessons[0].subject,i?'EL':'Math');
    for (const field of ['members','token','lock','currentAbsences','operational','requests','sponsors'])
      assert.ok(!Object.hasOwn(preview,field));
    assert.equal(run('read').initialised,false);
    assert.throws(()=>run('read',{upload,revision:revision-1}),{status:409});
    assert.throws(()=>run('acquire',{copyLessons:true,upload:{...upload,lessons:2}}),{status:409});
    assert.throws(()=>run('acquire',{copyLessons:true,upload,revision:revision-1}),{status:409});
    assert.equal(run('read').initialised,false);
    const start=run('acquire',{copyLessons:true,upload});
    assert.equal(start.lessons[0].subject,i?'EL':'Math');
    assert.equal(start.uploadedWeek,upload.week);
    assert.equal(start.startLinksVerified,true);
    assert.equal(start.fromDayTimetable,true);
    assert.equal(start.weekLinked,true);
    assert.equal(start.confirmedVersion,null);
    assert.ok(!JSON.stringify(start).includes(id));
    run('release',{token:start.token});
    assert.equal(run('read').uploadedWeek,upload.week);
    assert.equal(run('read').parity,upload.week);
    const beforePreview=run('read');
    const review=run('read',{previewSource:true});
    assert.equal(review.previewUpload,true);
    assert.equal(review.retainedVersion,0);
    assert.equal(review.lessons[0].subject,i?'EL':'Math');
    assert.equal(review.uploadedWeek,upload.week);
    assert.equal(review.canEdit,false);
    for (const field of ['members','token','lock','currentAbsences','operational','requests','sponsors'])
      assert.ok(!Object.hasOwn(review,field));
    assert.deepEqual(run('read'),beforePreview);
  }
  assert.deepEqual(readRoster(sql),before);
  sql.exec('DELETE FROM roster_baselines');
  for (const [i,date] of dates.entries()) {
    const reopened=stapler(sql,admin,{date,action:'read'},revision,Date.parse('2027-01-02'));
    assert.equal(reopened.weekLinked,undefined);
    assert.equal(reopened.parity,i?'even':'odd');
    assert.equal(reopened.startLessons[0].subject,i?'EL':'Math');
  }
});

for(const copy of ['upload','working day']) test('The officer chooses the actual '+copy+' after a day edit',t=>{
  const {admin,sql,save,original}=fixture(t);
  save(original,0);
  const {date}=original.importBaseline;
  const data=readRoster(sql);
  data.days[date].lessons[0].subject='Changed';
  save(data);
  const run=(action,extra={})=>stapler(sql,admin,{date,action,version:0,revision:2,...extra},2,Date.parse('2027-01-02'));
  const {upload,lessons}=run('read');
  assert.equal(upload.changed,true);
  assert.equal(lessons[0].subject,'Changed');
  const start=run('acquire',{copyLessons:true,...(copy==='upload'?{upload}:{})});
  assert.equal(start.startLessons[0].subject,copy==='upload'?'Math':'Changed');
  assert.equal(start.uploadedWeek,copy==='upload'?'odd':undefined);
  assert.equal(readRoster(sql).days[date].lessons[0].subject,'Changed');
  assert.equal(sourceWeeks(sql,date).load().days[0].lessons[0].subject,'Math');
});

test('A missing upload cannot silently start from the working day. A concurrent start keeps its own plan',t=>{
  const {admin,sql,save,original}=fixture(t);
  save(original,0);
  const {date,through}=original.importBaseline;
  const run=(date,action,extra={})=>stapler(sql,admin,{date,action,version:0,revision:1,...extra},1,Date.parse('2027-01-02'));
  const {upload}=run(date,'read');
  const prior=run(through,'read');
  const held=run(through,'acquire',{blank:true});
  for (const action of ['read','acquire']) assert.throws(()=>run(through,action,{copyLessons:true,upload:prior.upload}),{status:409});
  const preview=run(through,'read',{previewSource:true});
  assert.equal(preview.previewUpload,true);
  assert.equal(preview.lessons[0].subject,'EL');
  assert.throws(()=>run(through,'read',{previewSource:true,version:1}),{status:409});
  assert.throws(()=>run(through,'read',{previewSource:true,revision:0}),{status:409});
  for (const action of ['acquire','release','save','confirm','resetPlan'])
    assert.throws(()=>run(through,action,{previewSource:true,token:held.token}),/preview/i);
  assert.deepEqual(run(through,'read').lock,held.lock);
  assert.equal(run(through,'read').lessons.length,0);
  sql.exec('DELETE FROM roster_baseline_parts');
  assert.throws(()=>run(through,'read',{previewSource:true}),{status:409});
  const fresh=run(date,'read');
  assert.equal(fresh.uploadUnavailable,true);
  assert.equal(fresh.upload,undefined);
  assert.equal(fresh.lessons[0].subject,'Math');
  for (const action of ['read','acquire']) assert.throws(()=>run(date,action,{copyLessons:true,upload}),{status:409});
  assert.equal(run(date,'read').initialised,false);
  assert.equal(run(date,'read').lock,null);
});

test('Approval to edit a date gives the planner working lessons only. Source selection stays with the manager',t=>{
  const {admin,staff,sql,save,original}=fixture(t);
  save(original,0);
  const {date}=original.importBaseline;
  const run=(user,action,extra={})=>stapler(sql,user,{date,action,version:0,revision:1,...extra},1,Date.parse('2027-01-02'));
  const {upload}=run(admin,'read');
  const {requests}=run(staff,'request',{sponsor:admin.email});
  run(admin,'decide',{decision:'approve',id:requests[0].id});
  const current=run(staff,'read');
  assert.equal(current.canEdit,true);
  assert.equal(current.upload,undefined);
  for (const action of ['read','acquire']) assert.throws(()=>run(staff,action,{copyLessons:true,upload}),{status:403});
  assert.equal(run(admin,'read').initialised,false);
  run(admin,'acquire',{blank:true});
  assert.throws(()=>run(staff,'read',{previewSource:true}),{status:403});
});

test('A new working teacher without lessons still changes the choice of STAPLER starting point',t=>{
  const {admin,sql,save,original}=fixture(t);
  save(original,0);
  const {date}=original.importBaseline;
  const data=readRoster(sql);
  const read=()=>stapler(sql,admin,{date,action:'read'},1,Date.parse('2027-01-02'));
  assert.equal(read().upload.changed,false);
  const day=data.days[date];
  day.staff.push({...day.staff[0],id:'another',name:'Additional teacher'});
  writeRoster(sql,data);
  const result=read();
  assert.equal(result.upload.changed,true);
  assert.equal(result.upload.teachers,1);
  assert.equal(result.staff.length,2);
  assert.equal(result.initialised,false);
  assert.equal(result.lock,null);
});

test('Incompatible school hours cannot create a plan or acquire a lock. Explicit valid times still work',async t=>{
  const {admin,save,sql,original}=fixture(t);
  save(original,0);
  const date=original.importBaseline.date, now=Date.parse('2027-01-05T15:00:00+08:00');
  const run=(action,extra={})=>stapler(sql,admin,{date,action,revision:1,version:0,...extra},1,now);
  const {preferences,savePreferences}=await import('../server/wa-settings.mjs');
  const prefs=preferences(sql);
  for (let p=0;p<17;p++) prefs.timing.periodStarts[p]='06:'+String(p*2).padStart(2,'0');
  savePreferences(sql,prefs);
  const before=run('read');
  assert.throws(()=>run('acquire',{copyLessons:true,reviewedStarts:before.schoolPeriodStarts}),/07:30/);
  assert.equal(run('read').lock,null);
  assert.equal(run('read').initialised,false);
  const ok=run('acquire',{blank:true,starts:['08:00'],ends:['08:30'],endOfDayMinutes:510});
  assert.equal(ok.initialised,true);
});
