import test from 'node:test';
import assert from 'node:assert/strict';
import legacy from '../../shared/roster-stapler.js';
import { nativePlan, restorePlan } from '../public/roster-stapler-native.js';
import { classicPlan, restoreClassic } from '../public/roster-stapler-classic.js';
import * as review from '../public/roster-stapler-relief.js';
import { emptyDay } from '../public/suite-roster-policy.js';
import { staplerSnapshot } from '../public/suite-stapler.js';

const date='2027-01-04';
const starts=Array.from({length:17},(_,i)=>String(7+Math.floor(i/2)).padStart(2,'0')+':'+(i%2?'30':'00'));
const staff=['One','Two','Three'].map((name,i)=>({name,id:'p'+i}));
const lesson={id:'m',periods:'1-2',subject:'Math',className:'4A',venue:'Hall',teachers:['p0'],suspended:false};
const context={date,starts,staff,lessons:[lesson]};
const copy=value=>JSON.parse(JSON.stringify(value));
function finalDay(swap=false) {
  const periods=starts.map((_,period)=>({period,startMinutes:420+30*period,endMinutes:450+30*period}));
  const teachers=staff.map(({name,id:staffId})=>({name,staffId,cells:periods.map(()=>['','','',''])}));
  teachers[0].cells[1]=['Math','4A','Hall',''];
  const base=legacy.create({date,id:'base',periods,teachers,formClasses:[],recesses:[]});
  const file=classicPlan(context);
  delete file.v2Groups;
  file.stateType='relief';
  file.reliefAbsences=[{teacher:'One',periods:[1,5],reason:'Secret medical reason',assignments:{1:'Two'},swaps:{1:swap}}];
  if (swap) file.tiles.push({...file.tiles[0],id:'own',teacher:'Two',subject:'Art',className:'2B'});
  return legacy.importLegacy(base,file,{people:staff});
}

test('Native recovery strips private absence details, keeps the original lesson and requires explicit review',()=>{
  const plan=finalDay(), before=copy(plan);
  const result=restorePlan(plan,context);
  assert.deepEqual(copy(plan),before);
  assert.doesNotMatch(JSON.stringify(result),/Secret|absent —|\(for One\)/);
  assert.equal(result.relief.length,1);
  assert.equal(result.relief[0].status,'Already converted');
  assert.deepEqual(result.lessons.filter(r=>!r.pit).map(r=>r.teachers),[['p0'],['p0']]);
  assert.throws(()=>review.resolveRelief(result,[],staff),/Choose/);
  const removed=review.resolveRelief(result,[null],staff);
  const cover=removed.find(r=>r.pit && r.coverFor);
  assert.deepEqual(cover.teachers,['p1']);
  assert.deepEqual(removed.find(r=>r.id===cover.coverRefs[0].original).teachers,['p0']);
  assert.equal(removed.filter(r=>!r.pit).length,2);
  const moved=review.resolveRelief(result,['p2'],staff);
  assert.deepEqual(moved.find(r=>!r.pit&&r.periods==='1').teachers,['p2']);
  assert.deepEqual(moved.find(r=>!r.pit&&r.periods==='2').teachers,['p0']);
  assert.deepEqual(result.lessons.find(r=>!r.pit&&r.periods==='1').teachers,['p0']);
  const tile=plan.tiles.find(t=>t.importedRelief);
  tile.importedRelief.lesson.date='2027-01-06';
  assert.throws(()=>restorePlan(plan,context),error=>{
    assert.match(error.message,/Needs review.*Card \d+ · P1/);
    assert.doesNotMatch(error.message,/Secret|medical|One|Two|Edited/);
    return true;
  });
  delete tile.importedRelief;
  assert.equal(restorePlan(plan,context).relief[0].status,'Ready to convert');
  tile.venue='Edited';
  plan.tiles.find(t=>t.subject.includes('(absent — ')).subject='Changed (absent — private reason)';
  assert.throws(()=>restorePlan(plan,context),error=>{
    assert.match(error.message,/Needs review.*Card \d+ · P1.*Card \d+ · P1/);
    assert.doesNotMatch(error.message,/private|Secret|medical|One|Two|Edited|Changed/);
    return true;
  });
});

test('A verified combination preserves both original lessons and parks displaced duty only by explicit choice',()=>{
  const plan=finalDay(true);
  const result=restorePlan(plan,context);
  assert.equal(result.relief[0].kind,'combine');
  assert.deepEqual(result.lessons.filter(r=>!r.pit&&r.periods==='1').map(r=>r.subject).sort(),['Art','Math']);
  const moved=review.resolveRelief(result,['p1'],staff);
  assert.equal(moved.find(r=>r.subject==='Art').pit,true);
  assert.equal(moved.find(r=>r.periods==='1'&&!r.pit).subject,'Math');
  delete plan.tiles.find(t=>t.importedRelief).importedRelief;
  assert.throws(()=>restorePlan(plan,context),/review/i);
});

test('Classic review checks signatures, overlapping absences, clashes and keeps unselected team periods',()=>{
  const file=classicPlan({...context,lessons:[{...lesson,teachers:['p0','p2']}]});
  file.reliefAbsences=[{teacher:'One',periods:[1],reason:'Private',assignments:{1:'Two'}}];
  const result=restoreClassic(file,context);
  assert.doesNotMatch(JSON.stringify(result),/Private/);
  const moved=review.resolveRelief(result,['p1'],staff);
  assert.deepEqual(moved.find(r=>r.periods==='2').teachers,['p0','p2']);
  assert.deepEqual(moved.find(r=>r.periods==='1'&&!r.pit).teachers,['p1','p2']);
  assert.deepEqual(moved.find(r=>r.periods==='1'&&!r.pit).coverFor,['p0','p2']);
  assert.throws(()=>review.resolveRelief(result,['p2'],staff),/busy|clash/);
  file.reliefAbsences.push({teacher:'Two',periods:[1]});
  assert.throws(()=>restoreClassic(file,context),/absent/);
  file.reliefAbsences.pop();
  file.reliefAbsences[0].planSignatures={1:'stale'};
  assert.throws(()=>restoreClassic(file,context),/older/);
});

test('Changed recovery indexes require explicit separate card review',()=>{
  const file=nativePlan(context);
  file.tiles[0].period=6;
  assert.throws(()=>restorePlan(file,context),e=>e.code==='CHANGED_CARDS');
  assert.deepEqual(restorePlan(file,{...context,separateCards:true}).lessons.map(r=>r.periods),['6','2']);
});

test('Native recess durations and moved defaults survive V2 and legacy validation',()=>{
  const recess={id:'r',recess:true,periods:'5,6',defaultPeriods:'3,4',className:'4A',subject:'Recess',venue:'',teachers:[],suspended:false};
  const lessons=[lesson,recess];
  const file=nativePlan({...context,lessons});
  legacy.validate(copy(file));
  assert.deepEqual(restorePlan(copy(file),context).lessons,lessons);
  assert.throws(()=>classicPlan({...context,lessons}),/recess/);
  file.tiles.find(t=>t.kind==='recess').durationMinutes=45;
  assert.throws(()=>restorePlan(file,context),/recess/i);
});

test('V2 offline reads only the chosen date, resolves exact names and validates manual cover',async()=>{
  const {emptyDay}=await import('../public/suite-roster-policy.js');
  const day=emptyDay(date);
  day.staff=staff.map(({id,name})=>({name,id:'private_'+id,group:'EO',quota:'5',available:'0-16'}));
  day.lessons=[{...lesson,id:'private_m',teachers:['private_p0']}];
  day.absences=[{id:'private_a',staff:'private_p0',periods:'1',note:'private medical note'}];
  day.assignments=[{demandId:'private_m_1:private_p0',staffId:'private_p1',origin:'manual'}];
  const file={format:'gsis-stapler/2',date:'2027-01-05',data:{days:{[date]:day,'2027-01-05':{name:'private date'}},runs:[]}};
  const result=restorePlan(file,context);
  assert.doesNotMatch(JSON.stringify(result),/private/);
  assert.deepEqual(result.lessons[0].teachers,['p0']);
  assert.equal(result.relief[0].cover,'p1');
  assert.deepEqual(review.resolveRelief(result,['p2'],staff).find(r=>r.periods==='1').teachers,['p2']);
  assert.throws(()=>restorePlan(file,{...context,date:'2027-01-06'}),/date/);
  const ambiguous=copy(file);
  ambiguous.data.days[date].lessons[0].className='Band, 4A';
  assert.throws(()=>restorePlan(ambiguous,context),/ambiguous class/);
  day.assignments[0].demandId='stale';
  assert.throws(()=>restorePlan(file,context),/match/);
});

function sharedOffline() {
  const day=emptyDay(date);
  day.staff=staff.map(({name,id})=>({name,id:'source'+id,group:'EO',quota:'5',available:'0-16'}));
  day.formClasses=[{name:'4A',level:4},{name:'5B',level:5}];
  day.lessons=[{...lesson,className:'4A, 5B · Blue, Green',teachers:['sourcep0']}];
  day.absences=[{id:'away',staff:'sourcep0',periods:'1',note:'Not for transfer'}];
  day.assignments=[{demandId:'m_1:sourcep0',staffId:'sourcep1',origin:'manual'}];
  return {file:staplerSnapshot(day),target:{...context,emptyClasses:['4A','5B'],formLevels:day.formClasses}};
}

test('V2 offline shared classes keep a single lesson and one link per reviewed cover period',()=>{
  const {file,target}=sharedOffline();
  const result=restorePlan(file,target);
  const className='4A, 5B · Blue, Green';
  assert.deepEqual(result.lessons,[{...lesson,id:'offline_0',className}]);
  assert.doesNotMatch(JSON.stringify(result),/sourcep|Not for transfer/);
  assert.equal(result.relief.length,1);
  const rows=review.resolveRelief(result,['p1'],staff);
  assert.equal(rows.length,2);
  assert.ok(rows.every(row=>row.className===className));
  assert.deepEqual(rows.find(row=>row.periods==='1').teachers,['p1']);
  assert.deepEqual(rows.find(row=>row.periods==='1').coverFor,['p0']);
  assert.deepEqual(rows.find(row=>row.periods==='2').teachers,['p0']);
  const day=file.data.days[date];
  day.assignments=[];
  day.lessons[0].suspended=true;
  day.lessons[0].teachers.push(day.staff[2].id);
  day.formClasses[0]={className:'P4A',level:4};
  assert.deepEqual(restorePlan(file,target).lessons,[{...result.lessons[0],suspended:true,teachers:['p0','p2']}]);
});

test('V2 offline shared labels require unambiguous matching dated forms on both sides',()=>{
  for (const name of ['Band, 4A','4A, 4A','4A, P4A','4A,,5B','4A,5B/4A','4A,5B;4A','4A, 5B · Blue · Green']) {
    const {file,target}=sharedOffline();
    file.data.days[date].lessons[0].className=name;
    assert.throws(()=>restorePlan(file,target),/ambiguous class/,name);
  }
  for (const change of [
    (day)=>{delete day.formClasses;day.verified=true;},
    (day)=>{day.formClasses[1].level=4;},
    (day)=>{day.formClasses.push({name:'P4A',level:4});},
    (day)=>{day.formClasses.push({name:'4-A',level:4});},
    (day)=>{day.formClasses[1].adhoc=true;},
    (day)=>{day.formClasses[1].className='5C';},
    (_,plan)=>{delete plan.formLevels;},
    (_,plan)=>{plan.emptyClasses=['4A'];},
    (_,plan)=>{plan.customClasses=['5B'];},
    (_,plan)=>{plan.formLevels[0].level=5;},
  ]) {
    const {file,target}=sharedOffline();
    change(file.data.days[date],target);
    assert.throws(()=>restorePlan(file,target),/ambiguous class/);
  }
});

test('Independent class defaults and ad hoc classes survive V2 recovery without faking legacy level settings',()=>{
  const base={recess:true,periods:'5',defaultPeriods:'3',subject:'Recess',venue:'',teachers:[],suspended:false};
  const lessons=[lesson,{...base,id:'a',className:'4A'},{...base,id:'b',className:'4B',defaultPeriods:'6'},
    {...base,id:'c',className:'Debate group'}];
  const file=nativePlan({...context,lessons});
  legacy.validate(copy(file));
  const result=restorePlan(copy(file),context);
  assert.deepEqual(result.lessons,lessons);
  assert.match(result.warnings.join(' '),/V2 only/);
  assert.throws(()=>nativePlan({...context,lessons:[lesson,{...base,id:'s',className:'4a',periods:'1'}]}),/overlap/i);
});

test('Ambiguous duplicates and orphaned labels cannot pass through as ordinary timetable lessons',()=>{
  const plan=finalDay();
  const cover=plan.tiles.find(t=>t.importedRelief);
  const other=copy(cover);
  other.id='offline:1:70';
  for (const value of [other,other.source,other.offlineSource]) value.teacherId='p2';
  other.offlineSource.teacher='Three';
  assert.throws(()=>restorePlan({...plan,tiles:[...plan.tiles,other]},context),/review/i);
  delete cover.importedRelief;
  delete cover.offlineSource;
  delete cover.source.subject;
  assert.throws(()=>restorePlan(plan,context),/review/i);
});

test('A valid signature accepts the saved card, while a stale assigned swap blocks the whole import',()=>{
  const file=classicPlan({...context,lessons:[lesson,{...lesson,id:'own',subject:'Art',teachers:['p1']}]});
  const signature='07:00|30|1␞v2_0␟Math␟4A␟Hall␟';
  file.reliefAbsences=[{teacher:'One',periods:[1],assignments:{1:'Two'},swaps:{1:true},
    planSignatures:{1:signature},swapPlanSignatures:{1:'07:00|30|1␞v2_2␟Art␟4A␟Hall␟'}}];
  const result=restoreClassic(file,context);
  assert.equal(result.relief[0].kind,'combine');
  file.reliefAbsences[0].swapPlanSignatures[1]='stale';
  assert.throws(()=>restoreClassic(file,context),/older/);
});

test('A verified legacy move to a new period keeps both original lessons and blocks a loose annotation',()=>{
  for (const swap of [false,true]) {
    const plan=finalDay(swap);
    const tileId=plan.tiles.find(t=>t.importedRelief).id;
    const moved=legacy.apply(plan,{type:'move',tileId,period:3,teacherId:'p2'});
    const candidate=restorePlan(moved,context);
    assert.match(candidate.relief[0].status,/P1.*P3/);
    const lessons=review.resolveRelief(candidate,['p2'],staff);
    const linked=lessons.find(r=>r.coverFor);
    assert.equal(linked.periods,'3');
    assert.equal(linked.coverRefs[0].period,1);
    assert.deepEqual(lessons.find(r=>r.id===linked.coverRefs[0].original).teachers,['p0']);
    if (swap) assert.deepEqual(lessons.find(r=>!r.pit && r.subject==='Art').teachers,['p1']);
    assert.deepEqual(restorePlan(copy(nativePlan({...context,lessons})),context).lessons,lessons);
    delete moved.tiles.find(t=>t.id===tileId).importedRelief;
    assert.throws(()=>restorePlan(moved,context),/Needs review.*Card/);
  }
});

test('Legacy linked relief can move to another teacher or the Pit without changing source or copying reasons',()=>{
  for (const swap of [false,true]) {
    const plan=finalDay(swap);
    const tileId=plan.tiles.find(t=>t.importedRelief).id;
    const moved=legacy.apply(plan,{type:'edit',tileId,patch:{teacherId:'p2'}});
    const result=restorePlan(moved,context);
    assert.equal(result.relief[0].cover,'p2');
    assert.equal(result.relief[0].teacher,'p0');
    const converted=review.resolveRelief(result,['p2'],staff);
    const cover=converted.find(row=>row.periods==='1'&&!row.pit&&row.subject==='Math');
    assert.deepEqual(cover.teachers,['p2']);
    assert.deepEqual(cover.coverFor,['p0']);
    if (swap) assert.deepEqual(converted.find(r=>r.subject==='Art'&&!r.pit).teachers,['p1']);
    const removed=legacy.apply(moved,{type:'pit',tileId});
    const kept=restorePlan(removed,context);
    assert.equal(kept.relief,undefined);
    assert.deepEqual(kept.lessons.find(r=>r.pit && r.coverFor)?.teachers,['p2']);
    assert.deepEqual(kept.lessons.find(r=>r.pit && r.coverFor)?.coverFor,['p0']);
    assert.deepEqual(kept.lessons.find(r=>!r.pit && r.periods==='1' && r.subject==='Math').teachers,['p0']);
    if (swap) assert.deepEqual(kept.lessons.find(r=>!r.pit && r.subject==='Art').teachers,['p1']);
    assert.doesNotMatch(JSON.stringify([result,kept,converted]),/Secret|medical|absent —|dropped —|swapped w|for One/);
    assert.deepEqual(restorePlan(copy(nativePlan({...context,lessons:converted})),context).lessons,converted);
    for (const change of [
      t=>t.source.period=4,t=>t.source.teacherId='p2',t=>t.offlineSource.teacherId='p2',
      t=>t.offlineSource.className='4Z',t=>t.importedRelief.lesson.date='2028-02-21',
      t=>t.importedRelief.linkedTileId='other',t=>t.subject='Other',t=>t.teacherId='p0',t=>delete t.importedRelief,
    ]) {
      const altered=copy(removed);
      change(altered.tiles.find(t=>t.id===tileId));
      assert.throws(()=>restorePlan(altered,context),/review/i);
    }
  }
});

test('V2 cover links retain team order and isolated aliases through recovery, including suspended and parked cards',()=>{
  const changed={...lesson,teachers:['p1','p2'],coverFor:['p0','p2']};
  const lessons=[changed,{...changed,id:'park',pit:true,periods:''},{...changed,id:'off',suspended:true}];
  const file=copy(nativePlan({...context,lessons}));
  legacy.validate(copy(file));
  assert.doesNotMatch(JSON.stringify(file),/"p[012]"/);
  assert.deepEqual(restorePlan(file,{...context,staff:[...staff].reverse()}).lessons,lessons);
  const separate=restorePlan(file,{...context,separateCards:true});
  assert.equal(separate.lessons.filter(r=>r.coverFor).length,5);
  assert.ok(separate.lessons.every(r=>r.coverFor?.[0]==='p0' || r.teachers[0]==='p2'));
  for (const coverFor of [['p1','p2'],['p0'],['p0','p0'],['p0','unknown'],null]) {
    assert.throws(()=>nativePlan({...context,lessons:[{...changed,coverFor}]}),/cover/i);
  }
  file.tiles[0].v2CoverFor='v2:1';
  assert.throws(()=>restorePlan(file,context),/cover/i);
  file.tiles[0].v2CoverFor='v2:99';
  assert.throws(()=>restorePlan(file,context),/cover/i);
});

test('Real legacy recovery keeps all class memberships, groups, ad hoc flags and empty classes',async()=>{
  const {suspendCards}=await import('../public/roster-stapler-cards.js');
  const {changeClass}=await import('../public/stapler-classes.js');
  const {placeRecess,moveCard}=await import('../public/stapler-board.js');
  const periods=starts.map((_,period)=>({period,startMinutes:420+30*period,endMinutes:450+30*period}));
  let plan=legacy.createStandalone({date,periods,endOfDayMinutes:930});
  for (const cmd of [{type:'addTeacher',teacher:{staffId:'a',name:'One'}},
    ...['4A','Band','Empty'].map(name=>({type:'addClass',class:{id:name,name}})),
    {type:'addTile',tile:{teacherId:'a',classIds:['4A','Band'],group:'Blue',subject:'Music',venue:'Hall'}}])
    plan=legacy.apply(plan,cmd);
  plan=legacy.apply(plan,{type:'move',tileId:plan.tiles[0].id,period:2});
  const original={schema:2,date,plan:copy(plan)};
  assert.throws(()=>restorePlan(original,context),/planning teacher/);
  const reviewed={...context,canMapTeachers:true,canConfigure:true,
    teacherMapping:new Map([['a',context.staff.find(p=>p.name==='One').id]])};
  const result=restorePlan(original,reviewed);
  assert.deepEqual(result.customClasses,['4A','Band','Empty']);
  const card=result.lessons[0];
  assert.equal(card.className,'4A, Band · Blue');
  for (const name of ['4A','Band']) {
    assert.equal(suspendCards(result.lessons,'class',name,2,2,'Assembly')[0].pit,true);
    assert.equal(placeRecess(result.lessons,[name],2,2)[0].pit,true);
    assert.equal(moveCard(result.lessons,card,2,null,{axis:'class',key:name,period:4})[0].className,card.className);
  }
  assert.equal(changeClass(result,{action:'delete',name:'Band'}).lessons[0].className,'4A · Blue');
  assert.equal(changeClass(result,{action:'rename',name:'Band',next:'Choir'}).lessons[0].className,'4A, Choir · Blue');
  const file=nativePlan({...context,...result});
  legacy.validate(copy(file));
  assert.deepEqual(file.classes.map(c=>[c.name,c.adhoc]),[['4A',true],['Band',true],['Empty',true]]);
  assert.deepEqual(file.tiles[0].classIds,file.classes.slice(0,2).map(c=>c.id));
  assert.equal(file.tiles[0].group,'Blue');
  assert.deepEqual(restorePlan(copy(file),context).lessons,result.lessons);
  const ordinary=copy(plan);
  ordinary.classes[2].adhoc=false;
  const restored=restorePlan(ordinary,reviewed);
  assert.deepEqual(restored.emptyClasses,['Empty']);
  assert.equal(nativePlan({...context,...restored}).baseline.classes[0].name,'Empty');
  for (const name of ['4A, 4B','4A · Band','P4A']) {
    const invalid=copy(plan);
    invalid.classes[1].name=name;
    assert.throws(()=>restorePlan(invalid,reviewed),/class/i);
  }
});

test('Empty class-only legacy plans retain classes and require native recovery',()=>{
  const input={...context,customClasses:['Band'],emptyClasses:['5A'],lessons:[]};
  const file=nativePlan(input);
  legacy.validate(copy(file));
  const result=restorePlan(file,context);
  assert.deepEqual(result.customClasses,input.customClasses);
  assert.deepEqual(result.emptyClasses,input.emptyClasses);
  assert.deepEqual(result.lessons,[]);
  assert.throws(()=>classicPlan(input),/at least one lesson/);
});

test('Workbook teacher mats require a unique staff match even on a day with no cards for that teacher',()=>{
  const file=classicPlan(context);
  delete file.dayFormat;
  delete file.teachers;
  delete file.v2Groups;
  file.workbookBase64='opaque';
  file.tiles.push({...file.tiles[0],id:'other',teacher:'Two',day:'Tuesday'});
  file.teacherSuspensions=[{teacher:'Two',from:1,to:2}];
  const workbook={sheet:'Week',day:'Monday',week:'single',perDay:17,names:['One','Two']};
  const restored=restoreClassic(file,{...context,workbook});
  assert.deepEqual(restored.lessons.find(row=>row.mat==='teacher').teachers,['p1']);
  assert.throws(()=>restoreClassic(file,{...context,workbook,staff:[staff[0]]}),/unique/);
  file.customClasses=['Guitar, Red'];
  assert.throws(()=>restoreClassic(file,{...context,workbook}),/commas/);
});

test('Only separators in the Classic class list create memberships',async()=>{
  const {classNames,matchesClass}=await import('../public/roster-membership.js');
  const card={...lesson,className:'4A, Band · Blue, Green'};
  const input={...context,lessons:[card],customClasses:['Band','Empty']};
  const file=classicPlan(input);
  assert.equal(file.tiles[0].className,'4A, Band');
  assert.equal(file.tiles[0].group,'Blue, Green');
  const result=restoreClassic(file,context);
  assert.deepEqual(result.lessons,[card]);
  assert.deepEqual(result.customClasses,input.customClasses);
  assert.deepEqual(classNames(card),['4A','Band']);
  assert.ok(matchesClass(card,'Band'));
  assert.ok(matchesClass(card,card.className));
  assert.equal(matchesClass(card,'Green'),false);
  assert.equal(matchesClass(lesson,'4A, Band'),false);
  assert.throws(()=>nativePlan({...context,lessons:[{...card,className:'Band · Red · Blue'}]}),/memberships/);
});

test('Group mats restore only their exact class list, group and periods. Comma spacing survives JSON.',async()=>{
  const {suspendCards}=await import('../public/roster-stapler-cards.js');
  for (const className of ['4A · Blue','4A, 4B · Blue','4A,4B · Blue','4A,4B']) {
    const card={...lesson,className};
    const other={...lesson,id:'red',className:'4A · Red',teachers:['p1']};
    const lessons=suspendCards([card,other],'class',className,1,2,'Assembly');
    assert.ok(lessons[0].pit);
    assert.equal(lessons[1].pit,undefined);
    const plan=nativePlan({...context,lessons});
    legacy.validate(copy(plan));
    assert.equal(plan.mats.length,0);
    assert.equal(plan.v2Mats.length,1);
    const result=restorePlan(copy(plan),context);
    assert.deepEqual(result.lessons,lessons);
    assert.match(result.warnings.join(' '),/V2 only/);
    assert.throws(()=>classicPlan({...context,lessons}),/suspension markers/);
    assert.deepEqual(restoreClassic(copy(classicPlan({...context,lessons:[card]})),context).lessons,[card]);
    const corrupted=copy(plan);
    corrupted.v2Mats[0].classIds=['invalid'];
    assert.throws(()=>restorePlan(corrupted,context),/marker/);
    if (className==='4A,4B') {
      const changed=copy(plan);
      changed.v2Groups[0].className='4A,4C';
      assert.throws(()=>restorePlan(changed,context),/changed/);
    }
  }
});

test('V2 recovery remains available when an old class name contains a slash, without exporting account data',async()=>{
  const {recoveryPlan}=await import('../public/roster-stapler-native.js');
  const lessons=[lesson,{...lesson,id:'p',className:'P4A',periods:'3',coverFor:['p1']}];
  const options={...context,lessons,emptyClasses:['Choir/Band'],staff:staff.map(t=>({...t,email:'private@example.org'}))};
  const {plan,reason}=recoveryPlan(options);
  assert.match(reason,/slash/);
  assert.equal(plan.format,'gsis-stapler/recovery/1');
  assert.doesNotMatch(JSON.stringify(plan),/private|"p[012]"/);
  assert.deepEqual(restorePlan(copy(plan),{...context,staff:[...staff].reverse()}).lessons,lessons);
  assert.throws(()=>restorePlan(plan,{...context,date:'2027-01-05'}),/date/);
  assert.throws(()=>restorePlan(plan,{...context,staff:staff.slice(1)}),/unique/);
  for (const patch of [{subject:'Absent — Medical'}, {note:'leave'}, {teachers:[-1]}, {suspended:'never'}, {mat:'class'}]) {
    const altered=copy(plan);
    Object.assign(altered.lessons[0],patch);
    assert.throws(()=>restorePlan(altered,context));
    assert.throws(()=>recoveryPlan({...options,lessons:[{...lesson,...patch}]}));
  }
  const interleaved=[{mat:'class',id:'mat',className:'4A · Blue',teachers:[],suspended:true,subject:'Event',periods:'1-2'},lesson];
  assert.deepEqual(restorePlan(copy(recoveryPlan({...context,lessons:interleaved}).plan),context).lessons,interleaved);
  assert.equal(recoveryPlan(context).plan.schema,1);
});

test('Suspension, native recovery and class management agree on Classic shared forms',async()=>{
  const {changeClass}=await import('../public/stapler-classes.js');
  const {suspendCards}=await import('../public/roster-stapler-cards.js');
  for (const separator of ['/',';']) {
    const card={...lesson,className:'4A'+separator+'4B · Blue/Green;4D'};
    const input={...context,lessons:[card],customClasses:['4B']};
    const plan=nativePlan(input);
    legacy.validate(copy(plan));
    assert.deepEqual(plan.classes.map(c=>c.name).sort(),['4A','4B']);
    assert.equal(plan.tiles[0].classIds.length,2);
    const result=restorePlan(copy(plan),context);
    assert.deepEqual(result.lessons,[card]);
    const removed=changeClass(result,{action:'delete',name:'4B'});
    assert.equal(removed.lessons[0].className,'4A · Blue/Green;4D');
    assert.ok(removed.lessons[0].pit);
    const changed=changeClass(result,{action:'rename',name:'4B',next:'Band'});
    assert.equal(changed.lessons[0].className,'4A, Band · Blue/Green;4D');
    const marked=suspendCards(result.lessons,'class',card.className,1,2,'Trip');
    const saved=nativePlan({...input,lessons:marked});
    legacy.validate(copy(saved));
    assert.deepEqual(restorePlan(copy(saved),context).lessons,marked);
  }
});

test('Explicit native class names that look like lists cannot silently change their lesson links',()=>{
  const periods=starts.map((_,period)=>({period,startMinutes:420+30*period,endMinutes:450+30*period}));
  for (const name of ['Club/Team','Club;Team']) {
    let plan=legacy.createStandalone({date,periods,endOfDayMinutes:930});
    for (const cmd of [{type:'addTeacher',teacher:{staffId:'a',name:'One'}},
      {type:'addClass',class:{id:'Club',name}},
      {type:'addTile',tile:{teacherId:'a',classIds:['Club'],group:'Green',subject:'Music',venue:'Hall'}}])
      plan=legacy.apply(plan,cmd);
    const untouched=copy(plan);
    assert.throws(()=>restorePlan(copy(plan),context),/single class name.*slash or semicolon/);
    assert.deepEqual(copy(plan),untouched);
  }
});

test('An earlier V2 literal class can be backed up and repaired without splitting it into two classes',async()=>{
  const {changeClass}=await import('../public/stapler-classes.js');
  const {recoveryPlan}=await import('../public/roster-stapler-native.js');
  for (const name of ['Club/Team','Club;Team']) {
    const input={...context,customClasses:[name],lessons:[
      {...lesson,className:'4A, '+name+' · Blue/Green'},
      {id:'mark',periods:'4',mat:'class',suspended:true,teachers:[],className:name,subject:'Event',venue:''},
    ]};
    const backup=recoveryPlan(input);
    const restored=restorePlan(copy(backup.plan),context);
    assert.deepEqual(restored.lessons,input.lessons);
    const repaired=changeClass(restored,{action:'rename',name,next:'Club Team'});
    assert.equal(repaired.lessons[0].className,'4A, Club Team · Blue/Green');
    assert.equal(repaired.lessons[1].className,'Club Team');
    assert.deepEqual(nativePlan({...context,...repaired}).classes.map(c=>c.name).sort(),['4A','Club Team']);
  }
});

test('Recovery after a suspension with recess stays readable by legacy and restores the exact V2 order',async()=>{
  const {recoveryPlan}=await import('../public/roster-stapler-native.js');
  const {suspendCards}=await import('../public/roster-stapler-cards.js');
  const recess={id:'r',recess:true,periods:'4',defaultPeriods:'4',className:'4A',subject:'Recess',venue:'',teachers:[],suspended:false};
  const lessons=suspendCards([lesson,recess],'class','4A',1,2,'Visit');
  const {plan,reason}=recoveryPlan({...context,lessons});
  assert.equal(reason,undefined);
  legacy.validate(copy(plan));
  const opened=legacy.importNative(copy(plan),{date});
  assert.equal(opened.mats.length,1);
  assert.equal(opened.tiles.length,3);
  assert.deepEqual(restorePlan(copy(plan),context).lessons,lessons);
  for (const v2Order of [[lessons[0].id,'r','r'],['r'],['r','bad',lessons[0].id]]) {
    assert.throws(()=>restorePlan({...plan,v2Order},context),/order/);
  }
});

test('Moving a placed lesson with an explicit false Pit flag still produces a native plan',async()=>{
  const {recoveryPlan}=await import('../public/roster-stapler-native.js');
  const {moveCard}=await import('../public/stapler-board.js');
  const lessons=moveCard([lesson],lesson,1,'p0',{axis:'teacher',key:'p0',period:3});
  assert.equal(lessons[1].pit,false);
  const {plan,reason}=recoveryPlan({...context,lessons});
  assert.equal(reason,undefined);
  legacy.validate(copy(plan));
  const restored=restorePlan(copy(plan),context);
  assert.deepEqual(restored.lessons.map(r=>r.periods),['2','3']);
  assert.ok(restored.lessons.every(r=>!r.pit));
});

test('New lessons on a previously empty class keep its row through native recovery',async()=>{
  const {recoveryPlan}=await import('../public/roster-stapler-native.js');
  const emptyClasses=['4A','Band'];
  const {plan,reason}=recoveryPlan({...context,emptyClasses});
  assert.equal(reason,undefined);
  legacy.validate(copy(plan));
  const result=restorePlan(copy(plan),context);
  assert.deepEqual(result.emptyClasses,emptyClasses);
  assert.deepEqual(result.lessons,[lesson]);
  assert.throws(()=>restorePlan({...copy(plan),v2ClassRows:['wrong']},context),/class rows/);
});
