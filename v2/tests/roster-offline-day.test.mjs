import test from 'node:test';
import assert from 'node:assert/strict';
import { ascDay, standaloneDay } from '../offline/day.js';
import { emptyDay, display, schedule, run, snapshot, withReliefExclusions } from '../public/suite-roster-policy.js';
import { staplerSnapshot } from '../public/suite-stapler.js';
import { staplerSheets, reliefSheets } from '../public/roster-day-excel.js';

const date='2027-01-04';
const next='2027-01-05';
function week(subject) {
  const cells=Array.from({length:15},()=>['','','','']);
  cells[0]=[subject,'1A','Lab','G1'];
  cells[1]=cells[0].slice();
  cells[4]=['Different day','','','2A'];
  return {perDay:3,blocks:[{name:'One',cells}]};
}
test('Offline aSc copies one day with local staff and lessons, independent of later edits or imports',()=>{
  const model={layoutMode:'odd-even',odd:week('Math'),even:week('History')};
  const policy=emptyDay(date).policy;
  const first=ascDay(model,date,'odd',policy);
  const second=ascDay(model,next,'odd',policy);
  assert.equal(first.lessons.length,1);
  assert.equal(first.lessons[0].periods,'0-1');
  assert.equal(first.lessons[0].className,'1A · G1');
  assert.equal(first.lessons[0].venue,'Lab');
  assert.notEqual(first.staff[0].id,second.staff[0].id);
  assert.deepEqual(schedule(first).staff[0].available,[]);
  assert.equal(second.lessons[0].subject,'Different day');
  assert.equal(second.lessons[0].className,'2A');
  assert.equal(ascDay(model,date,'even').lessons[0].subject,'History');
  assert.throws(()=>ascDay(model,date,'single'),/week/);
  assert.throws(()=>ascDay(model,'2027-01-03','even'),/Monday/);
  model.odd.blocks[0].name='Changed';
  model.odd.blocks[0].cells[0][0]='Changed';
  policy.layers[0].maxTotal=1;
  assert.notDeepEqual(first.policy,policy);
  assert.equal(first.staff[0].name,'One');
  assert.equal(first.lessons[0].subject,'Math');
  first.lessons[0].suspended=true;
  const reopened=standaloneDay(first);
  assert.equal(reopened.lessons[0].suspended,true);
  assert.equal(schedule(reopened).staff[0].occupied.length,0);
  assert.equal(schedule(second).staff[0].occupied.length,1);
  const excel=staplerSheets(reopened);
  assert.doesNotMatch(JSON.stringify(excel),/Different day|History|Changed/);
  assert.deepEqual(excel[0].rows.map(r=>[r[0],r[1],r[6]]),[[date,0,'Suspended'],[date,1,'Suspended']]);
});
test('Offline JSON keeps combined cover, no relief, peer periods and cap evidence on reopening',()=>{
  const day=emptyDay(date);
  day.staff=['A','B'].map(id=>({id,name:id,group:'EO',available:'1-5',quota:'5'}));
  Object.assign(day.staff[1],{employmentCapRequired:true,actualWeeklyCap:20,actualWeeklyOccupied:18});
  day.lessons=[
    {id:'a',subject:'English',teachers:['A'],className:'1A',periods:'1-2'},
    {id:'b',subject:'English',teachers:['B'],className:'1B',periods:'1'},
  ];
  day.absences=[{id:'out',staff:'A',periods:'1-2',note:'private note'}];
  day.assignments=[{demandId:'a_1:A',staffId:'B',origin:'manual',protected:true,
    charge:0,overrideReason:'Combine 1A with 1B'}];
  day.manualNoCover=['a_2:A'];
  day.peerReservations=[{staffId:'B',periods:[3],status:'pending'}];
  const saved=standaloneDay(JSON.parse(JSON.stringify(day)));
  assert.deepEqual(saved.assignments,day.assignments);
  assert.deepEqual(saved.manualNoCover,day.manualNoCover);
  assert.deepEqual(saved.peerReservations,day.peerReservations);
  assert.equal(schedule(saved).staff[1].actualWeeklyOccupied,18);
  day.assignments.length=0;
  assert.equal(saved.assignments.length,1);
  const copy=staplerSnapshot(saved);
  assert.doesNotMatch(JSON.stringify(copy),/private note|Combine 1A/);
  const rows=display(standaloneDay(copy.data.days[date]));
  const excel=reliefSheets({date,rows});
  assert.deepEqual(excel[0].rows.map(r=>[r[0],r[1],r[6],r[7],r[8]]),
    [[date,1,'B','Combined',0],[date,2,'','No relief',0]]);
});

test('A STAPLER lesson without a baseline stays eligible in the downloaded copy and JSON reopen for its own date only',()=>{
  const day=emptyDay(date);
  day.staplerDate=date;
  day.staff=[{id:'local',name:'One',group:'EO',available:'1-3',quota:'',baseline:false}];
  day.lessons=[{id:'l',subject:'Art',teachers:['local'],className:'1A',periods:'2'}];
  day.absences=[{id:'away',staff:'local',periods:'1-2'}];
  const copy=staplerSnapshot(day).data.days[date];
  assert.equal(copy.staplerDate,date);
  const reopened=standaloneDay(JSON.parse(JSON.stringify(copy)));
  assert.deepEqual(display(reopened).map(row=>[row.absent,row.period]),[['One',2]]);
  const other=standaloneDay({...copy,date:next});
  assert.equal(other.staplerDate,undefined);
  assert.deepEqual(display(other),[]);
  assert.equal(staplerSnapshot({...day,date:next}).data.days[next].staplerDate,undefined);
});

test('Downloaded and reopened allocation keeps Contacts exclusions and inactive staff under local IDs',()=>{
  const day=emptyDay(date);
  day.staff=['One','Two','Three'].map((name,i)=>({
    id:'private'+i,name,group:'EO',available:'0-16',quota:'3',...(i===2?{active:false}:{}),
  }));
  day.lessons=[{id:'privateLesson',className:'1A',subject:'EL',periods:'1',teachers:['private0']}];
  day.absences=[{id:'a',staff:'private0',periods:'1'}];
  const ctx={reliefExclusions:['private1','anotherDate'],datedReliefOnly:[]};
  const online=()=>withReliefExclusions(day,{blocked:new Set(ctx.reliefExclusions),datedOnly:new Set(ctx.datedReliefOnly)});
  const allocate=d=>run(d,'test','auto','06:00').day.assignments;
  const copy=staplerSnapshot(day,ctx).data.days[date];
  assert.doesNotMatch(JSON.stringify(copy),/private|anotherDate/);
  assert.deepEqual(copy.reliefExclusions,['s0002']);
  assert.equal(copy.staff[2].active,false);
  const reopened=standaloneDay(JSON.parse(JSON.stringify(copy)));
  for (const plan of [online(),copy,reopened,staplerSnapshot(reopened).data.days[date]]) {
    assert.deepEqual(snapshot(plan).staff.map(p=>p.active),[true,false,false]);
    assert.deepEqual(allocate(plan),[]);
  }
  assert.equal(day.reliefExclusions,undefined);
  assert.equal(day.staff[1].group,'EO');
  ctx.datedReliefOnly.push('private1');
  Object.assign(day.staff[1],{group:'Daily ad hoc',baseline:false,available:'1',quota:''});
  for (const plan of [online(),standaloneDay(staplerSnapshot(day,ctx).data.days[date])]) {
    assert.deepEqual(snapshot(plan).staff.map(p=>p.active),[true,true,false]);
    assert.deepEqual(allocate(plan).map(a=>a.staffId),[plan.staff[1].id]);
  }
  assert.deepEqual(allocate(reopened),[]);
});

test('Offline eligibility rejects malformed fields and ignores deleted staff when reopening a saved file',()=>{
  const day=emptyDay(date);
  day.staff=[{id:'s1',name:'Teacher',group:'EO',quota:'3',available:'1'}];
  for (const reliefExclusions of ['s1',[{id:'s1'}],null]) {
    assert.throws(()=>standaloneDay({...day,reliefExclusions}),/staff eligibility/);
  }
  assert.throws(()=>standaloneDay({...day,staff:[{...day.staff[0],active:'false'}]}),/staff eligibility/);
  const reopened=standaloneDay({...day,reliefExclusions:['s1','s2','s1']});
  assert.deepEqual(reopened.reliefExclusions,['s1']);
  assert.equal(snapshot(reopened).staff[0].active,false);
});

test('offline relief preserves reported free periods without names of reporters, accounts or new lessons',()=>{
  const day=emptyDay(date);
  day.staff=['a','b'].map(id=>({id,name:'Teacher '+id,group:'EO',quota:'6',available:'0-16'}));
  day.lessons=[{id:'lesson',className:'3A',subject:'Art',periods:'3',teachers:['a']},
    {id:'other',className:'3B',subject:'Art',periods:'5',teachers:['b']}];
  day.absences=[{id:'absence',staff:'a',periods:'3'}];
  const email='person@gsps.edu.sg';
  const snap=staplerSnapshot(day,{data:{absenceCalendar:[{email,date,periods:[3],by:'private'}]},
    absenceContacts:[{id:'b',name:'Teacher b',email}]});
  assert.doesNotMatch(JSON.stringify(snap),/person@gsps|private/);
  const reopened=standaloneDay(JSON.parse(JSON.stringify(snap.data.days[date])));
  const s=schedule(reopened);
  assert.equal(s.demands.length,1);
  assert.deepEqual(s.absences.find(a=>a.reportOnly)?.periods,[3]);
  assert.equal(s.absences.find(a=>a.reportOnly)?.staffId,reopened.staff[1].id);
});

test('Both offline routes preserve calendar verification and the form classroom and recess suffix only',()=>{
  const day=emptyDay(date);
  day.formClasses=[{className:'1A',level:1,venue:'Room A',suffix:'Apple',contact:'hidden@school',note:'Private class note'}];
  day.recess={baseName:'Lunch',activations:[{id:'registration',from:date,to:date,levels:[1],periodsByLevel:{1:[6]}}]};
  for(const verified of [false,true]) {
    day.verified=verified;
    const snapshot=staplerSnapshot(day).data.days[date];
    for (const copy of [snapshot,standaloneDay(day),standaloneDay(JSON.parse(JSON.stringify(snapshot)))]) {
      assert.equal(copy.verified,verified);
      assert.deepEqual(copy.formClasses,[{className:'1A',level:1,venue:'Room A',suffix:'Apple'}]);
      assert.doesNotMatch(JSON.stringify(copy),/hidden@school|Private class note/);
      assert.deepEqual(schedule(copy).demands.map(d=>[d.classId,d.period,d.venueId,d.recessGroup]),
        verified ? [['1A',6,'Room A','Lunch Apple']] : []);
    }
  }
});

test('Both offline routes retain only the school bells proving equal minutes for a moved break',()=>{
  const day=emptyDay(date);
  const starts=Array.from({length:17},(_,p)=>String(7+(p>>1)).padStart(2,'0')+(p%2?':30':':00'));
  starts[9]='11:15';
  starts[10]='11:30';
  day.staplerDate=date;
  day.appliedRecess={version:5,forms:[{name:'1A',level:1}],defaults:{1:[6]},
    periodStarts:{...starts,note:'private'},breaks:[{className:'1A',periods:[8,9],defaultPeriods:[6]}]};
  day.recess={baseName:'Lunch',activations:[
    {id:'auto',from:date,to:date,levels:[1],followLevels:[1],periodsByLevel:{}}]};
  const snapshot=staplerSnapshot(day).data.days[date];
  for (const copy of [snapshot,standaloneDay(day),standaloneDay(JSON.parse(JSON.stringify(snapshot)))]) {
    assert.deepEqual(copy.appliedRecess.periodStarts,starts);
    assert.deepEqual(schedule(copy).demands.map(d=>d.period),[8,9]);
  }
  delete day.appliedRecess.periodStarts[9];
  assert.throws(()=>staplerSnapshot(day),/period times|timing/);
  assert.throws(()=>standaloneDay(day),/period times|timing/);
});

test('Both offline routes keep applied recess timing and explicit overrides without private fields',()=>{
  const day=emptyDay(date);
  const form={name:'1A',level:1,suffix:'Apple',venue:'Room A',contact:'hidden@school'};
  day.formClasses=[form];
  day.baselineRecess={1:[6]};
  day.staplerDate=date;
  day.appliedRecess={version:5,forms:[form],defaults:{1:[6]},owner:'private',
    breaks:[{className:'1A',periods:[7],defaultPeriods:[6],note:'private'}]};
  day.recess={baseName:'Lunch',activations:[
    {id:'auto',from:date,to:date,levels:[1],followLevels:[1],periodsByLevel:{}},
    {id:'override',from:date,to:date,levels:[1],periodsByLevel:{1:[8]}}]};
  const snapshot=staplerSnapshot(day).data.days[date];
  for (const copy of [snapshot,standaloneDay(day),standaloneDay(JSON.parse(JSON.stringify(snapshot)))]) {
    assert.deepEqual(copy.baselineRecess,{1:[6]});
    assert.doesNotMatch(JSON.stringify(copy),/hidden@school|private/);
    assert.deepEqual(schedule(copy).demands.map(d=>[d.classId,d.period,d.venueId]),[['1A',7,'Room A'],['1A',8,'Room A']]);
  }
});
