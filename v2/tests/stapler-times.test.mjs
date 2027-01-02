import {test} from 'node:test';
import assert from 'node:assert/strict';
import legacy from '../../shared/roster-stapler.js';
import {planTiming,planTime,clock,planCount} from '../public/stapler-times.js';
import {nativePlan,recoveryPlan,restorePlan} from '../public/roster-stapler-native.js';
import {inspectNativeSetup,nativeScope} from '../public/stapler-native-setup.js';
import {moveCard,moveRecess,placeRecess,resetRecess,planPeriods,freePeriods,fillEmpty} from '../public/stapler-board.js';
import {staplerSheets} from '../public/roster-day-excel.js';

const date='2027-01-04';
const staff=[{id:'one',name:'One'},{id:'two',name:'Two'}];
const options={date,starts:Array.from({length:17},(_,i)=>clock(420+i*30)),staff,canConfigure:true};
const planningOptions={...options,staff:[{...staff[0],guest:true},staff[1]]};
const lesson={id:'math',className:'4A',subject:'Math',venue:'Room A',teachers:['one'],periods:'0',suspended:false};
function standalone(count) {
  const periods=Array.from({length:count},(_,period)=>({period,startMinutes:480+period*20,endMinutes:495+period*20}));
  const endOfDayMinutes=periods.at(-1).endMinutes+10;
  return legacy.createStandalone({date,periods,endOfDayMinutes});
}
function populated(count) {
  let plan=standalone(count);
  for (const action of [
    {type:'addTeacher',teacher:{staffId:'original',name:'One'}},
    {type:'addClass',class:{id:'form',name:'4A'}},
    {type:'addTile',tile:{teacherId:'original',classIds:['form'],subject:'Math',venue:'Room A'}},
  ]) plan=legacy.apply(plan,action);
  return legacy.apply(plan,{type:'move',tileId:plan.tiles[0].id,period:count-1});
}

for (const count of [1,18,40]) test('Classic standalone plan keeps '+count+' periods through review, download, Excel and restore',()=>{
  const options=planningOptions;
  const plan=populated(count);
  legacy.validate(plan);
  const setup=inspectNativeSetup(plan,options), last=count-1;
  assert.equal(setup.issue,'');
  assert.equal(setup.count,count);
  assert.match(setup.changes.at(-1),/End of day/);
  assert.throws(()=>nativeScope(setup,{...options,canConfigure:false},'setup'),/plan manager/);
  assert.throws(()=>restorePlan(plan,nativeScope(setup,options,'lessons')),/period times/);
  const source=nativeScope(setup,options,'setup');
  assert.deepEqual(planTiming(source),planTiming(source.classImport));
  assert.deepEqual(planTiming(source).periods,plan.periods);
  assert.equal(source.endOfDayMinutes,plan.endOfDayMinutes);
  const {lessons,warnings}=restorePlan(plan,source);
  assert.doesNotMatch(warnings.join(' '),/Roster day length/);
  assert.equal(lessons[0].periods,String(last));
  assert.deepEqual(lessons[0].teachers,['one']);
  const input={...source,lessons};
  const {plan:file,reason}=recoveryPlan(input);
  assert.equal(reason,undefined);
  legacy.importNative(file,{date});
  assert.equal(file.endOfDayMinutes,plan.endOfDayMinutes);
  assert.deepEqual(file.periods,plan.periods);
  assert.deepEqual(restorePlan(file,source).lessons,lessons);
  const [sheet,teachers,classes]=staplerSheets(input);
  assert.equal(sheet.times.length,count);
  assert.equal(sheet.times[last],planTime(last,source.starts,source.ends).join(' to '));
  for (const grid of [teachers,classes]) {
    assert.equal(grid.headers.length,count+2);
    assert.equal(grid.headers.at(-1),'P'+last+' · '+sheet.times[last]);
    assert.match(grid.rows[0].at(-1),/Math/);
  }
  const invalid={...input,lessons:[{...lesson,periods:String(count)}]};
  assert.throws(()=>staplerSheets(invalid),/period/);
  assert.throws(()=>nativePlan(invalid),/period|configured/);
});

test('Setup only and 24:00 day end survive without teachers, classes or cards',()=>{
  const plan=legacy.createStandalone({date,periods:[{period:0,startMinutes:1410,endMinutes:1440}],endOfDayMinutes:1440});
  const source=nativeScope(inspectNativeSetup(plan,options),options,'setup');
  assert.deepEqual(source.ends,['24:00']);
  assert.deepEqual(restorePlan(plan,source).lessons,[]);
  const file=nativePlan({...source,staff:[],lessons:[]});
  assert.equal(file.endOfDayMinutes,1440);
  legacy.importNative(file,{date});
  assert.equal(file.teachers.length,0);
  assert.deepEqual(inspectNativeSetup(file,source).changes,[]);
});

test('A changed day end alone needs explicit review. The selected schedule stays unchanged in lessons mode',()=>{
  const plan=nativePlan({...options,lessons:[lesson]});
  plan.endOfDayMinutes=plan.baseline.endOfDayMinutes=1000;
  const setup=inspectNativeSetup(plan,options);
  assert.deepEqual(setup.changes,['End of day 15:30 → 16:40']);
  const source=nativeScope(setup,options,'setup');
  assert.equal(source.classImport.endOfDayMinutes,1000);
  assert.equal(planTiming(options).endOfDayMinutes,930);
  assert.match(restorePlan(plan,options).warnings.join(' '),/day length/);
  assert.doesNotMatch(restorePlan(plan,source).warnings.join(' '),/day length/);
});

test('A manager can recover an explicit grid from compact JSON. Older 17 period files still restore',()=>{
  const plan=standalone(40), source=nativeScope(inspectNativeSetup(plan,options),options,'setup');
  const data={...source,emptyClasses:['Choir/Band'],lessons:[lesson,{...lesson,id:'alias',teachers:['two'],className:'P4A',periods:'39'}]};
  const {plan:file,reason}=recoveryPlan(data);
  assert.match(reason,/slash/);
  assert.equal(file.endOfDayMinutes,plan.endOfDayMinutes);
  assert.deepEqual(file.periods,plan.periods);
  const scope=nativeScope(inspectNativeSetup(file,options),options,'setup');
  assert.deepEqual(restorePlan(file,scope).lessons,data.lessons);
  assert.throws(()=>restorePlan({...file,endOfDayMinutes:null},scope),/period times/);
  const older=recoveryPlan({...options,emptyClasses:data.emptyClasses,lessons:data.lessons.map(l=>({...l,periods:'2'}))}).plan;
  delete older.endOfDayMinutes;
  assert.deepEqual(inspectNativeSetup(older,options).changes,[]);
  assert.equal(restorePlan(older,options).lessons.length,2);
});

test('Classic and extended suspension markers retain up to 240 characters. Classroom subjects remain limited',()=>{
  const options=planningOptions;
  const source=nativeScope(inspectNativeSetup(standalone(40),options),options,'setup');
  for (const length of [121,240]) {
    const reason='R'.repeat(length);
    const plan=legacy.apply(populated(40),{type:'suspend',target:'class',targetId:'form',fromPeriod:39,toPeriod:39,reason});
    const {lessons}=restorePlan(plan,source);
    assert.equal(lessons.find(l=>l.mat).subject,reason);
    const {plan:file}=recoveryPlan({...source,lessons});
    assert.equal(file.mats[0].reason,reason);
    legacy.validate(file);
    const extended=nativePlan({...source,lessons:[{...lessons.find(l=>l.mat),periods:'0,39'}]});
    assert.equal(restorePlan(extended,source).lessons[0].subject,reason);
    plan.mats[0].reason='R'.repeat(241);
    assert.throws(()=>restorePlan(plan,source),/240/);
  }
  const long={...lesson,subject:'M'.repeat(500),venue:'V'.repeat(500),className:'4A · '+'G'.repeat(500)};
  const file=nativePlan({...options,lessons:[long]});
  legacy.validate(file);
  assert.deepEqual(restorePlan(file,options).lessons,[long]);
  assert.throws(()=>nativePlan({...options,lessons:[{...lesson,subject:'M'.repeat(501)}]}),/500/);
});

test('Explicit schedules reject missing fields, overlaps and an end before the final period',()=>{
  const options=planningOptions;
  const good={starts:['07:00'],ends:['07:25'],endOfDayMinutes:451};
  assert.equal(planTiming(good).periods[0].endMinutes,445);
  for (const bad of [
    {starts:[],ends:[]},{starts:['07:00'],ends:undefined},{starts:['07:00'],ends:[]},
    {starts:['07:00','07:24'],ends:['07:25','07:30']},{ends:['07:32']},
    {starts:['07:25']},{starts:['07:99']},{ends:['24:01']},{endOfDayMinutes:450},
    {endOfDayMinutes:1441},{endOfDayMinutes:451.5},{endOfDayMinutes:'451'},
    {endOfDayMinutes:undefined},{starts:options.starts,ends:undefined},
    {starts:Array.from({length:41},(_,i)=>clock(i)),ends:Array.from({length:41},(_,i)=>clock(i+1))},
  ]) assert.throws(()=>planTiming({...good,...bad}));
  assert.deepEqual(planTiming({...options,starts:{...options.starts}}),planTiming(options));
  assert.equal(planCount(undefined),17);
  const file=populated(1);
  file.mats=[{id:'bad',target:'class',targetId:'form',fromPeriod:1,toPeriod:1,reason:'Moved'}];
  const scope=nativeScope(inspectNativeSetup(file,options),options,'setup');
  assert.throws(()=>restorePlan(file,scope),/marker/);
});

test('P39 is available only on a forty period board. Moving cards and linked cover preserves source slots',()=>{
  const source=nativeScope(inspectNativeSetup(standalone(40),options),options,'setup');
  const count=planCount(source.starts);
  assert.throws(()=>planPeriods('17'),/0 to 16/);
  assert.throws(()=>planPeriods('39',39),/0 to 38/);
  assert.throws(()=>freePeriods([],lesson,[39]),/0 to 16/);
  assert.deepEqual(planPeriods('38-39',count),[38,39]);
  const dest={axis:'teacher',key:'one',period:39};
  assert.throws(()=>moveCard([lesson],lesson,0,'one',dest),/0 to 16/);
  const [moved]=moveCard([lesson],lesson,0,'one',{...dest,count});
  assert.equal(moved.periods,'39');
  const [pit]=moveCard([moved],moved,39,'one',{axis:'pit',count});
  assert.equal(pit.pit,true);
  assert.deepEqual(freePeriods([moved],lesson,[38,39],count),[38]);
  assert.equal(fillEmpty([moved],lesson,[38,39],count).at(-1).periods,'38');
  const covered={...moved,coverFor:['two'],coverRefs:[{period:39}]};
  const lessons=moveCard([covered],covered,39,'one',{...dest,count,period:38});
  const file=nativePlan({...source,lessons});
  const restored=restorePlan(file,source).lessons;
  assert.equal(restored.find(l=>l.coverRefs).coverRefs[0].period,39);
  assert.deepEqual(restored.find(l=>!l.coverRefs).teachers,['two']);
});

test('Recess uses explicit end times and respects the size of a standalone board',()=>{
  const {starts,ends}=nativeScope(inspectNativeSetup(standalone(40),options),options,'setup');
  const rows=placeRecess([{...lesson,periods:'39'}],['4A'],38,38,40);
  const marker=rows.find(r=>r.recess);
  assert.throws(()=>moveRecess(rows,marker,40,false,starts,ends),/P39/);
  assert.throws(()=>moveRecess(rows,marker,39,false,starts,[...ends.slice(0,-1),'21:16']),/matching period lengths/);
  const next=moveRecess(rows,marker,39,false,starts,ends);
  assert.equal(next.find(r=>r.recess).periods,'39');
  assert.equal(next.find(r=>!r.recess).periods,'38');
  assert.throws(()=>resetRecess(next),/0 to 16/);
  assert.equal(resetRecess(next,40).find(r=>r.recess).periods,'38');
  const parked=placeRecess([{...lesson,periods:'38-39'}],['4A'],39,39,40);
  assert.equal(parked.find(r=>r.pit).periods,'39');
});

test('Classic cannot fit a recess across a gap. V2 recovery retains its exact default and current periods',()=>{
  const timing={starts:['08:00','08:20','08:45'],ends:['08:20','08:40','09:05'],endOfDayMinutes:550};
  const rows=placeRecess([],['4A'],0,1,3);
  const options={date,staff,...timing};
  const valid=nativePlan({...options,lessons:rows});
  legacy.importNative(valid,{date});
  assert.equal(valid.tiles[0].kind,'recess');
  assert.throws(()=>moveRecess(rows,rows[0],1,false,timing.starts,timing.ends),/gap/);
  const lessons=placeRecess([],['4A'],1,2,3);
  const {plan,reason}=recoveryPlan({...options,lessons});
  assert.equal(reason,undefined);
  assert.equal(plan.tiles.length,0);
  assert.equal(plan.v2Recesses.length,1);
  legacy.importNative(plan,{date});
  assert.deepEqual(restorePlan(plan,options).lessons,lessons);
  valid.tiles[0].period=1;
  valid.tiles[0].durationMinutes=45;
  assert.throws(()=>restorePlan(valid,options),/duration/);
});

test('A named planning teacher without any cards can be recovered with the existing school period times',()=>{
  const data={...options,staff:[{id:'guest_source',name:'Extra',guest:true}],lessons:[]};
  const {plan,reason}=recoveryPlan(data);
  assert.equal(reason,undefined);
  legacy.importNative(plan,{date});
  assert.doesNotMatch(JSON.stringify(plan),/guest_source/);
  const setup=inspectNativeSetup(plan,options);
  assert.deepEqual(setup.changes,[]);
  assert.deepEqual(setup.additions,['Extra']);
  const scope=nativeScope(setup,options,'setup');
  assert.deepEqual(restorePlan(plan,scope).lessons,[]);
  assert.equal(scope.classImport.guests[0].name,'Extra');
  assert.throws(()=>restorePlan(plan,options),/unchanged/);
});
