import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { display, emptyDay } from '../public/suite-roster-policy.js';
import { rememberBaseline } from '../server/roster-baselines.mjs';
import { dailyTimetable, mySuspensions, publishedTimetable, saveTimetable, teacherPattern } from '../server/roster-public-timetable.mjs';
import { applyStapler, stapler } from '../server/roster-stapler.mjs';
import { writeRoster } from '../server/suite-roster-storage.mjs';
import { setupOptions } from '../server/wa-settings.mjs';

const admin={role:'admin',email:'admin@gsps.edu.sg'};
const source='2099-01-05', date='2099-01-06', now=Date.parse('2099-01-04T12:00:00+08:00');
function fixture(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec:(query,...args)=>db.prepare(query).all(...args)};
  setupOptions(sql);
  sql.exec('CREATE TABLE module_members(module TEXT,email TEXT,role TEXT)');
  function day(date,subject) {
    return {...emptyDay(date),staff:[{id:'a',name:'One',group:'EO',quota:'6',available:'1-12'}],
      lessons:[{id:'one',subject,className:'4A',periods:'1',teachers:['a']}]};
  }
  const data={days:{[source]:day(source,'Art'),[date]:day(date,'Math')},archive:[],published:{},runs:[]};
  writeRoster(sql,data);
  const call=(date,action,body)=>stapler(sql,admin,{date,action,...body},1,now);
  function confirm(date,options,change) {
    const plan=call(date,'acquire',{version:0,revision:1,...options});
    const {token}=plan;
    const saved=call(date,'save',{token,version:0,lessons:change(plan.lessons,plan.staff)});
    const confirmed=call(date,'confirm',{token,version:saved.version});
    return {date,version:confirmed.version,token,revision:1,reviewedStarts:confirmed.schoolPeriodStarts};
  }
  function publish(command) {
    const applied=applyStapler(sql,data,admin,command,1,now);
    const rows=display(applied.days[date]);
    const next={...applied,published:{[date]:rows},archive:[{date,id:'visible',rows}],visibility:{[date]:true}};
    saveTimetable(sql,applied,next);
    writeRoster(sql,next);
    return publishedTimetable(sql,date).day;
  }
  return {data,sql,confirm,publish,call};
}

test('Apply alone releases a frozen school grid while later drafts and relief stay private',t=>{
  const {data,sql,confirm,call}=fixture(t);
  sql.exec('CREATE TABLE publications(data TEXT)');
  sql.exec('CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const user={email:'one@gsps.edu.sg',role:'user'};
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)','a',JSON.stringify({email:user.email,directoryName:'One'}));
  const changed=confirm(date,{copyLessons:true},([lesson])=>[
    {...lesson,periods:'2',subject:'Welcome'},
    {...lesson,id:'private-pit',periods:'3',subject:'Private duty',pit:true}
  ]);
  const school=()=>publishedTimetable(sql,date);
  const mine=()=>dailyTimetable(sql,user,date,undefined,1);
  assert.equal(school().day,null);
  assert.equal(mine().daily.linked,false);
  const applied=applyStapler(sql,data,admin,changed,1,now);
  writeRoster(sql,applied);
  assert.deepEqual(applied.archive,[]);
  assert.deepEqual(applied.published,{});
  const first=school();
  assert.equal(first.appliedVersion,2);
  assert.equal(first.day.lessons[0].subject,'Welcome');
  assert.equal(first.day.baseline.lessons[0].subject,'Math');
  assert.doesNotMatch(JSON.stringify(first),/Private|private|email|@|quota|absence|available|alias|guest|instruction|assignment/);
  assert.deepEqual(teacherPattern(sql,user,date,undefined,'directory').names.teacher,['One']);
  assert.equal(teacherPattern(sql,user,date,'One').days[0].lessons[0].subject,'Math');
  assert.deepEqual(mySuspensions(sql,user,date,new Map([[date,2]])),[date]);
  assert.equal(mine().publication,undefined);
  assert.equal(mine().daily.clock,'applied');
  assert.equal(mine().daily.modified.cells[2][0],'Welcome');
  assert.equal(mine().daily.baseline.cells[1][0],'Math');
  assert.equal(mine().daily.unmatchedPeriods,undefined);
  assert.equal(dailyTimetable(sql,{role:'user',email:'other@gsps.edu.sg'},date).daily.linked,false);
  const {token}=call(date,'acquire',{version:2,revision:1});
  const restored=call(date,'revert',{token,version:2,targetVersion:0});
  assert.equal(restored.version,3);
  assert.deepEqual(school(),first);
  const next=call(date,'confirm',{token,version:3});
  assert.equal(next.version,4);
  assert.deepEqual(school(),first);
  assert.equal(mine().daily.modified.cells[2][0],'Welcome');
  const replacement=applyStapler(sql,applied,admin,{...changed,version:4,token},1,now);
  writeRoster(sql,replacement);
  assert.equal(school().appliedVersion,4);
  assert.equal(school().day.lessons[0].subject,'Math');
  assert.equal(mine().daily.modified.cells[1][0],'Math');
  assert.equal(mine().publication,undefined);
  const day=replacement.days[date];
  day.staff[0].name='Private later staff edit';
  day.absences=[{id:'later',staff:'a',periods:'1'}];
  writeRoster(sql,replacement);
  assert.equal(mine().daily.modified.cells[1][0],'Math');
  assert.equal(school().day.staff[0].name,'One');
  const rows=display(day);
  const released={...replacement,visibility:{[date]:true},published:{[date]:rows},archive:[{date,id:'released',rows}]};
  saveTimetable(sql,replacement,released);
  writeRoster(sql,released);
  assert.equal(mine().publication,'released');
  assert.equal(mine().daily.modified.cells[1][0],'Absent');
  assert.equal(school().day.staff[0].name,'One');
  writeRoster(sql,{...released,visibility:{[date]:false}});
  assert.equal(school().appliedVersion,4);
  assert.equal(mine().publication,undefined);
  assert.equal(mine().daily.modified.cells[1][0],'Math');
  sql.exec('UPDATE contact_profiles SET data=?',JSON.stringify({email:'new@gsps.edu.sg',directoryName:'One'}));
  assert.equal(mine().daily.linked,false);
  assert.equal(dailyTimetable(sql,{role:'user',email:'new@gsps.edu.sg'},date).daily.linked,false);
  assert.equal(school().appliedVersion,4);
});

test('A rolled back Apply releases nothing and removing a final lesson preserves its comparison',t=>{
  const {data,sql,confirm}=fixture(t);
  sql.exec('CREATE TABLE publications(data TEXT)');
  sql.exec('CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const user={email:'one@gsps.edu.sg',role:'user'};
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)','a',JSON.stringify({email:user.email,directoryName:'One'}));
  data.days[date].staff.push({id:'b',name:'Two',group:'EO',quota:'6',available:'1-12'});
  data.days[date].lessons.push({id:'two',subject:'Art',className:'4B',periods:'2',teachers:['b']});
  writeRoster(sql,data);
  const command=confirm(date,{copyLessons:true},lessons=>lessons.map(l=>l.subject==='Math'?{...l,pit:true}:l));
  const apply=()=>writeRoster(sql,applyStapler(sql,data,admin,command,1,now));
  sql.exec('BEGIN');
  apply();
  assert.equal(publishedTimetable(sql,date).appliedVersion,2);
  sql.exec('ROLLBACK');
  assert.equal(publishedTimetable(sql,date).day,null);
  assert.equal(dailyTimetable(sql,user,date).daily.linked,false);
  apply();
  const {daily}=dailyTimetable(sql,user,date);
  assert.equal(daily.linked,true);
  assert.equal(daily.baseline.cells[1][0],'Math');
  assert.equal(daily.modified.cells[1][0],'');
});

test('a copied day cannot publish its Pit, suspension reasons or another date as the baseline',t=>{
  const {confirm,publish,sql}=fixture(t);
  const {version}=confirm(source,{copyLessons:true},([row])=>[row,
    {...row,id:'parked',subject:'Private draft',periods:'8',pit:true},
    {...row,id:'marker',subject:'Private reason',periods:'9',mat:'class',teachers:[],suspended:true},
  ]);
  const published=publish(confirm(date,{copy:{date:source,version}},rows=>rows));
  assert.deepEqual(published.lessons.map(l=>l.subject),['Art']);
  assert.doesNotMatch(JSON.stringify(published),/Private/);
  assert.equal(published.baseline,undefined);
  const pattern=teacherPattern(sql,{role:'user'},date,'One');
  assert.doesNotMatch(JSON.stringify(pattern),/Private|Art/);
});

test('a blank STAPLER start preserves the exact imported date for the administrator comparison',t=>{
  const {data,sql,confirm,publish}=fixture(t);
  rememberBaseline(sql,admin,{date,week:'even',staffIds:['a']},data.days);
  const before=structuredClone(data.days[date].lessons);
  const published=publish(confirm(date,{blank:true},(_,staff)=>[{...before[0],teachers:[staff[0].id],subject:'Activity'}]));
  assert.equal(published.lessons[0].subject,'Activity');
  const result=teacherPattern(sql,admin,date,'One');
  assert.equal(result.days[0]?.date,date);
  assert.equal(result.days[0].lessons[0].subject,'Math');
  assert.deepEqual(data.days[date].lessons,before);
});

test('weekly class and TG views use the same membership rules and only disclose visible lessons',t=>{
  const {data,sql}=fixture(t);
  const other='2099-01-13';
  const day=data.days[date];
  day.staff.push({id:'private',name:'Other teacher',group:'EO',quota:'6',available:'1-12'});
  const row=day.lessons[0];
  day.lessons=[
    {...row,className:'4A · Red',suspended:true},
    {...row,id:'two',className:'4B · Red',periods:'2',subject:'Art'},
    {...row,id:'three',className:'4A',periods:'3',subject:'Music'},
    {...row,id:'four',className:'Other',periods:'4',teachers:['private'],subject:'Unrelated'},
  ];
  data.days[other]={...day,date:other,lessons:[{...row,className:'4A · Blue',subject:'Saved Art'}]};
  rememberBaseline(sql,admin,{date,through:other,week:'even',staffIds:['a','private'],
    days:[{date,week:'even'},{date:other,week:'odd'}]},data.days);
  // The first day contains a suspension flag outside the import format.
  // Its issued snapshot remains visible. The second has a valid saved
  // baseline and a later private edit, with no release at all.
  data.days[other].lessons=[{...row,className:'4A · Yellow',subject:'Hidden'}];
  const rows=display(day);
  const next={...data,published:{[date]:rows},archive:[{date,id:'visible',rows}],visibility:{[date]:true}};
  saveTimetable(sql,data,next);
  writeRoster(sql,next);
  const read=(name,type,user={role:'user'})=>teacherPattern(sql,user,date,name,type);
  const byClass=read('4A','class');
  assert.deepEqual(byClass.days.map(d=>d.date),[date]);
  assert.deepEqual(byClass.days[0].lessons.map(l=>l.subject),['Math','Music']);
  assert.equal(byClass.days[0].lessons[0].suspended,true);
  assert.equal(byClass.days[0].staff.length,1);
  assert.equal(byClass.days[0].lessons[0].teachers[0],byClass.days[0].staff[0].id);
  assert.doesNotMatch(JSON.stringify(byClass),/Other teacher|private|Unrelated|Hidden/);
  assert.deepEqual(read('4A · Red','tg').days[0].lessons.map(l=>l.subject),['Math']);
  assert.deepEqual(read('4B · Red','tg').days[0].lessons.map(l=>l.subject),['Art']);
  assert.deepEqual(read('Red','tg').days,[]);
  assert.deepEqual(read('4A','tg').days,[]);
  assert.deepEqual(read('4A','class',admin).days.map(d=>d.date),[date,other]);
  assert.deepEqual(read('Red','class').days,[]);
  assert.throws(()=>read('4A','other'),{status:400});
  assert.doesNotMatch(JSON.stringify(read(undefined,'directory')), /Blue|private/);
  assert.ok(read(undefined,'directory',admin).names.tg.includes('4A · Blue'));
  const directory=teacherPattern(sql,{role:'user'},other,undefined,'directory');
  assert.deepEqual(directory.names,{teacher:['One','Other teacher'],class:['4A'],tg:['4A · Blue']});
  const saved=teacherPattern(sql,{role:'user'},other,'4A · Blue','tg');
  assert.deepEqual(saved.days.map(d=>[d.date,d.lessons.map(l=>l.subject)]),[[other,['Saved Art']]]);
  assert.doesNotMatch(JSON.stringify([directory,saved]),/Yellow|Hidden|private|quota|available/i);
  assert.throws(()=>read(undefined,'all'),{status:403});
  const exported=read(undefined,'all',admin);
  assert.deepEqual(exported.days.map(d=>[d.date,d.week]),[[date,'even'],[other,'odd']]);
  assert.equal(exported.days[0].lessons[0].suspended,true);
  assert.doesNotMatch(JSON.stringify(exported),/private|quota|available/);
});
