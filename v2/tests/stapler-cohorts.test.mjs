import test from 'node:test';
import assert from 'node:assert/strict';
import legacy from '../../shared/roster-stapler.js';
import {moveRecess,placeRecess} from '../public/stapler-board.js';
import {nativePlan,recoveryPlan,restorePlan} from '../public/roster-stapler-native.js';
import {draftSetup,matchesImport,matchesSavedDraft,recoveryIssueFor} from '../public/stapler-tab.js';

const date='2099-01-05';
const starts=Array.from({length:17},(_,p)=>String(7+Math.floor(p/2)).padStart(2,'0')+':'+(p%2?'30':'00'));
const periods=starts.map((_,period)=>({period,startMinutes:420+period*30,endMinutes:450+period*30}));
const context={date,starts,staff:[{id:'one',name:'One'}]};
const copy=value=>JSON.parse(JSON.stringify(value));
const formLevels=['4A','Orchid'].map(name=>({name,level:4}));
function incoming() {
  const cells=periods.map(()=>['','','','']);
  cells[2]=['Music','4A, Orchid','Hall','Blue'];
  return legacy.create({id:'source',date,periods,endOfDayMinutes:930,
    teachers:[{staffId:'legacy',name:'One',cells}],
    formClasses:formLevels.map(form=>({...form,id:form.name,traditional:true,venue:'Room '+form.name})),
    recesses:[{level:4,startMinutes:540,endMinutes:600}]});
}
const move=(rows,name,options,together=true)=>moveRecess(rows,rows.find(r=>r.recess && r.className===name),6,together,starts,undefined,options);
const placements=rows=>rows.filter(r=>r.recess).map(r=>[r.className,r.periods]);

test('Stored traditional forms move together through real legacy import, native recovery and legacy reimport',()=>{
  const input=incoming();
  assert.equal(legacy.recessGroups(input)[0].classIds.length,2);
  const result=restorePlan(copy(input),context);
  assert.deepEqual(result.formLevels,formLevels);
  const lessons=move(result.lessons,'4A',result);
  assert.deepEqual(placements(lessons),[['4A','6,7'],['Orchid','6,7']]);
  assert.deepEqual(placements(move(result.lessons,'Orchid',result)),placements(lessons));
  const {plan,reason}=recoveryPlan({...context,...result,lessons});
  assert.equal(reason,undefined);
  assert.equal(plan.v2Recesses,undefined);
  const legacyResult=legacy.importNative(copy(plan));
  assert.deepEqual(restorePlan(copy(legacyResult),context).formLevels,formLevels);
  const [group]=legacy.recessGroups(legacyResult);
  assert.deepEqual([group.level,group.period,group.durationMinutes,group.classIds.length],[4,6,60,2]);
  const after=restorePlan(copy(plan),context);
  assert.deepEqual(after.formLevels,formLevels);
  assert.deepEqual(after.lessons,lessons);
  assert.equal(plan.classes.find(c=>c.name==='Orchid').venue,'Room Orchid');
});

test('An explicit nontraditional name, a different recorded level and a numbered custom class stay separate',()=>{
  const lessons=placeRecess([],['P4A','Orchid','4B','4C','4 Dance'],4,5);
  const setup={customClasses:['4 Dance'],formLevels:[...formLevels,{name:'4C',level:5}]};
  assert.deepEqual(placements(move(lessons,'P4A',setup)),[
    ['P4A','6,7'],['Orchid','6,7'],['4B','4,5'],['4C','4,5'],['4 Dance','4,5']]);
  for (const name of ['4 Dance','4B']) {
    assert.throws(()=>move(lessons,name,setup),/without a level/);
    assert.equal(move(lessons,name,setup,false).find(r=>r.className===name).periods,'6,7');
  }
  const plan=nativePlan({...context,...setup,lessons});
  assert.deepEqual(plan.classes.map(c=>[c.name,c.traditional,c.level]),[
    ['4 Dance',false,null],['4A',true,4],['Orchid',true,4],['4B',false,null],['4C',true,5]]);
  assert.deepEqual(legacy.recessGroups(legacy.importNative(copy(plan))).map(g=>[g.level,g.classIds.length]),[[4,2],[5,1]]);
  const restored=restorePlan(copy(plan),context);
  assert.deepEqual(restored.customClasses,setup.customClasses);
  assert.equal(restored.formLevels.length,3);
  assert.equal(restored.lessons.length,5);
});

test('Legacy fallback keeps common forms but never infers a custom row or promotes a nontraditional native row',()=>{
  const lessons=placeRecess([],['4A','4B','4 Dance'],4,5);
  const options={...context,lessons,customClasses:['4 Dance']};
  assert.deepEqual(placements(move(lessons,'4A',options)),[['4A','6,7'],['4B','6,7'],['4 Dance','4,5']]);
  const plan=nativePlan(options);
  assert.equal(plan.classes.find(c=>c.adhoc).traditional,false);
  const result=restorePlan(copy(nativePlan({...options,formLevels:[]})),context);
  assert.deepEqual(result.formLevels,[]);
  assert.throws(()=>move(result.lessons,'4A',result),/without a level/);
});

test('Compact recovery and draft setup preserve form identity even without a recess marker',()=>{
  const options={...context,lessons:[],emptyClasses:['4A','Orchid','Old/Class'],customClasses:[],formLevels};
  const {plan}=recoveryPlan(options);
  assert.equal(plan.format,'gsis-stapler/recovery/1');
  assert.deepEqual(restorePlan(copy(plan),context).formLevels,formLevels);
  const classImport={emptyClasses:options.emptyClasses,customClasses:[],formLevels};
  const setup=draftSetup(context,classImport,starts);
  assert.deepEqual(setup.formLevels,formLevels);
  const draft={setup,classImport,lessons:[]};
  assert.equal(matchesImport(classImport,setup),true);
  assert.equal(matchesSavedDraft(draft,{...options,formLevels:[]}),false);
  assert.match(recoveryIssueFor({...draft,classImport:undefined},{...options,formLevels:[]},starts),/class list/);
  for (const invalid of [null,[{name:'4A',level:0}],[...formLevels,{name:'P4A',level:4}],
    [{name:'4A',level:4,private:'hidden'}]]) {
    assert.throws(()=>restorePlan({...plan,formLevels:invalid},context),/form|level/i);
  }
});

test('An incomplete level stays intact in V2 when the older planner requires identical defaults',()=>{
  const lessons=placeRecess([],['4A'],4,5);
  const options={...context,formLevels,emptyClasses:['4A','Orchid'],lessons};
  const {plan,reason}=recoveryPlan(options);
  assert.equal(plan.format,'gsis-stapler/recovery/1');
  assert.match(reason,/missing class breaks/);
  const restored=restorePlan(copy(plan),context);
  assert.deepEqual(restored.formLevels,formLevels);
  assert.deepEqual(restored.lessons,lessons);
});

test('Native form evidence cannot be changed, duplicated or supplied by a planning guest class',()=>{
  const original=restorePlan(copy(incoming()),context);
  for (const mutate of [
    p=>p.classes[0].level=2,
    p=>p.classes[1].traditional=false,
    p=>p.v2FormRows[1]=p.v2FormRows[0],
    p=>p.classes[0].adhoc=true,
  ]) {
    const altered=copy(nativePlan({...context,...original}));
    mutate(altered);
    assert.throws(()=>restorePlan(altered,context),/form|class/i);
  }
});

test('Form setup keeps existing levels and rejects changes or omissions for represented classes',async()=>{
  const {combinedForms}=await import('../public/stapler-cohorts.js');
  const represented=new Set(['4a']);
  const custom=['4 Dance'];
  assert.deepEqual(combinedForms(formLevels,[{name:'P4A',level:4}],custom,represented),formLevels);
  assert.deepEqual(combinedForms(formLevels,undefined,custom,represented),formLevels);
  assert.throws(()=>combinedForms(formLevels,[],custom,represented),/omits/);
  assert.throws(()=>combinedForms(formLevels,[{name:'4A',level:5}],custom,represented),/differs/);
  assert.throws(()=>combinedForms([], [{name:'P4 Dance',level:4}],custom,represented),/custom/);
});
