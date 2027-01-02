import test from 'node:test';
import assert from 'node:assert/strict';
import legacy from '../../shared/roster-stapler.js';
import {nativePlan,recoveryPlan,restorePlan} from '../public/roster-stapler-native.js';
import {inspectNativeSetup} from '../public/stapler-native-setup.js';
import {reviseCover} from '../public/stapler-review.js';
import {classicPlan} from '../public/roster-stapler-classic.js';

const date='2027-01-04',starts=Array.from({length:17},(_,p)=>String(7+Math.floor(p/2)).padStart(2,'0')+':'+(p%2?'30':'00'));
const periods=starts.map((_,period)=>({period,startMinutes:420+period*30,endMinutes:450+period*30}));
const context={date,starts,staff:[{id:'a',name:'One'}]};
const copy=value=>JSON.parse(JSON.stringify(value));
const marker={id:'break',recess:true,className:'4A',subject:'Recess',venue:'Room A',teachers:[],
  periods:'7-8',defaultPeriods:'4-5',suspended:false,pit:true};
const music={id:'music',className:'4A, 4B · Blue',subject:'Music',venue:'Hall',teachers:['a'],periods:'7',suspended:false};
function legacyPlan() {
  const cells=periods.map(()=>['','','','']);
  cells[2]=['Music','4A, 4B','Hall','Blue'];
  return legacy.create({id:'source',date,periods,endOfDayMinutes:930,
    teachers:[{staffId:'legacy',name:'One',cells}],
    formClasses:['4A','4B'].map(name=>({id:name,name,level:4,traditional:true,venue:'Class '+name})),
    recesses:[{level:4,startMinutes:540,endMinutes:600}]});
}
const pit={type:'pit',tileId:'recess:4A'};
const suspend={type:'suspend',target:'class',targetId:'4A',fromPeriod:2,toPeriod:5,reason:'Assembly'};

const shortDay={...context,starts:['07:00','07:30','08:00','08:15','08:30','09:00'],
  ends:['07:30','08:00','08:15','08:30','09:00','09:30'],endOfDayMinutes:570};
const shortBreak={...marker,periods:'4',defaultPeriods:'2,3'};

test('A V2 recovery with two fifteen minute defaults requires a continuous half hour in the new location',()=>{
  const lessons=[shortBreak];
  const {plan,reason}=recoveryPlan({...shortDay,lessons});
  assert.equal(reason,undefined);
  assert.deepEqual(restorePlan(copy(plan),shortDay).lessons,lessons);
  const source=legacy.importNative(copy(plan));
  const tile=source.tiles.find(t=>t.kind==='recess');
  const placed=legacy.apply(source,{type:'recessMove',tileId:tile.id,period:4});
  const result=restorePlan(copy(placed),shortDay).lessons;
  const {pit,...active}=shortBreak;
  assert.deepEqual(result,[active]);
  const reset=legacy.apply(placed,{type:'resetRecesses'});
  assert.deepEqual(restorePlan(copy(reset),shortDay).lessons,[{...active,periods:'2,3'}]);
  for (const ends of [
    ['07:30','08:00','08:10','08:30','09:00','09:30'],
    ['07:30','08:00','08:15','08:30','08:55','09:30'],
  ]) assert.throws(()=>recoveryPlan({...shortDay,ends,lessons}),/recess duration/);
});

for (const command of [pit,suspend]) {
  test('Legacy '+command.type+' retains the parked marker, independent active class, duration and reset after native recovery',()=>{
    const raw=legacy.apply(legacyPlan(),command);
    const result=restorePlan({schema:2,plan:copy(raw),date},context);
    const [a,b]=result.lessons.filter(row=>row.recess);
    assert.deepEqual(a,{...marker,id:'recess_0',venue:'Class 4A',periods:'4,5',defaultPeriods:'4,5'});
    assert.equal(b.className,'4B');
    assert.equal(b.pit,undefined);
    assert.equal(result.lessons.some(row=>row.mat),command===suspend);
    assert.equal(!!result.lessons.find(row=>row.subject==='Music').pit,command===suspend);
    assert.doesNotMatch(result.warnings.join(' '),/stay in the source file/);
    const {plan,reason}=recoveryPlan({...context,...result});
    assert.equal(reason,undefined);
    assert.deepEqual(restorePlan(copy(plan),context).lessons,result.lessons);
    const actual=legacy.importNative(copy(plan));
    const card=actual.tiles.find(tile=>tile.kind==='recess' && tile.location==='pit');
    assert.equal(card.period,null);
    assert.equal(card.source.period,4);
    assert.equal(card.durationMinutes,60);
    assert.deepEqual(legacy.tilePeriods(actual,card),[]);
    assert.equal(legacy.recessGroups(actual)[0].classIds.length,1);
    const reset=legacy.apply(actual,{type:'resetRecesses'});
    assert.equal(legacy.recessGroups(reset)[0].classIds.length,2);
    assert.ok(reset.tiles.filter(t=>t.kind==='recess').every(t=>t.location==='grid' && t.period===4));
    assert.equal(restorePlan(copy(reset),context).lessons.some(r=>r.recess && r.pit),false);
  });
}

test('Parked history is distinct from reset periods, deletion, and a later placement in legacy',()=>{
  const lessons=[marker,music];
  const {plan,reason}=recoveryPlan({...context,lessons});
  assert.equal(reason,undefined);
  const downloaded=copy(plan);
  assert.deepEqual(restorePlan(downloaded,context).lessons,lessons);
  const legacyCopy=legacy.importNative(downloaded);
  const tile=legacyCopy.tiles.find(t=>t.kind==='recess');
  assert.equal(tile.location,'pit');
  assert.equal(tile.source.period,4);
  const moved=legacy.apply(legacyCopy,{type:'recessMove',tileId:tile.id,period:9});
  const placed=restorePlan(copy(moved),context).lessons.find(row=>row.recess);
  assert.equal(placed.periods,'9,10');
  assert.equal(placed.pit,undefined);
  assert.equal(placed.defaultPeriods,'4-5');
  const deleted=nativePlan({...context,lessons:[music]});
  assert.equal(restorePlan(deleted,context).lessons.some(r=>r.recess),false);
  assert.throws(()=>nativePlan({...context,lessons:[music,{...marker,pit:false}]}),/overlaps/);
  assert.throws(()=>classicPlan({...context,lessons}),/cannot retain class recess/);
});

test('A parked marker survives V2 extensions for individual classes and compact recovery',()=>{
  const custom={...marker,id:'band',className:'Band'};
  const alternate={...marker,id:'second',className:'4B',defaultPeriods:'1,2'};
  const lessons=[marker,alternate,custom,music];
  const {plan,reason}=recoveryPlan({...context,lessons,customClasses:['Band']});
  assert.equal(reason,undefined);
  legacy.validate(copy(plan));
  assert.equal(plan.v2Recesses.length,2);
  assert.ok(plan.v2Recesses.every(r=>r.pit));
  assert.deepEqual(restorePlan(copy(plan),context).lessons,lessons);
  assert.deepEqual(inspectNativeSetup(plan,context).parked,['4A','4B','Band']);
  const compact=recoveryPlan({...context,lessons:[custom],customClasses:['Band'],staff:[],emptyClasses:['Old/Class']}).plan;
  assert.equal(compact.format,'gsis-stapler/recovery/1');
  assert.deepEqual(restorePlan(copy(compact),context).lessons,[custom]);
  assert.deepEqual(inspectNativeSetup(compact,context).parked,['Band']);
});

test('Corrupt source periods, aliases, level defaults, dormant periods and duplicates never silently activate a marker',()=>{
  const file=nativePlan({...context,lessons:[marker]});
  for (const mutate of [
    (t,p)=>p.recessDefaults[0].startMinutes+=30,
    t=>t.source.period=6,
    t=>t.source.classIds=['other'],
    t=>t.v2ClassName='4B',
    t=>t.period=1,
    t=>t.v2Periods='',
    t=>t.v2Periods='3,5',
    t=>t.v2DefaultPeriods='5-6',
    t=>t.durationMinutes=90,
  ]) {
    const altered=copy(file);
    mutate(altered.tiles[0],altered);
    assert.throws(()=>restorePlan(altered,context),/recess|period/i);
  }
  const alias=copy(file);
  alias.tiles[0].v2ClassName='Primary 4A';
  assert.equal(restorePlan(alias,context).lessons[0].className,'Primary 4A');
  for (const change of [{periods:''},{periods:'4,6'},{suspended:true},{teachers:['a']}])
    assert.throws(()=>recoveryPlan({...context,lessons:[{...marker,...change}]}),/recess|period/i);
  assert.throws(()=>recoveryPlan({...context,lessons:[marker,{...marker,id:'another',pit:false}]}),/recess/i);
});

test('Restoring the original teacher ignores only parked markers in that period',()=>{
  const cover={...music,teachers:['b'],coverFor:['a']};
  const restore=breakRow=>reviseCover([breakRow,cover],[{row:cover,index:0,choice:'restore'}]);
  assert.deepEqual(restore(marker)[1].teachers,['a']);
  assert.throws(()=>restore({...marker,pit:false}),/overlaps recess/);
});

test('V2 class suspension parks the entire break and reset restores the level default after legacy reads it',async()=>{
  const {suspendCards}=await import('../public/roster-stapler-cards.js');
  const {resetRecess}=await import('../public/stapler-board.js');
  const {pit,...active}=marker;
  const parked=suspendCards([{...active,className:'P4A'},{...music,periods:'2'}],'class','4A',8,8,'Assembly');
  const result=recoveryPlan({...context,lessons:parked,emptyClasses:['4A']});
  assert.equal(result.reason,undefined);
  const actual=legacy.importNative(copy(result.plan));
  assert.equal(actual.classes.filter(c=>['4A','P4A'].includes(c.name)).length,1);
  assert.equal(actual.tiles.find(t=>t.kind==='recess').location,'pit');
  const restored=restorePlan(actual,context).lessons;
  assert.deepEqual(restored,parked);
  const reset=resetRecess(restored);
  assert.deepEqual(reset.find(r=>r.recess),{...active,className:'P4A',periods:'4-5'});
  assert.equal(reset.find(r=>r.mat).subject,'Assembly');
});
