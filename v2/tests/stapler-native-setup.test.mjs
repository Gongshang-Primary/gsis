import {test} from 'node:test';
import assert from 'node:assert/strict';
import legacy from '../../shared/roster-stapler.js';
import {inspectNativeSetup,nativeScope} from '../public/stapler-native-setup.js';
import {nativePlan,recoveryPlan,restorePlan} from '../public/roster-stapler-native.js';

const date='2027-01-04', starts=Array.from({length:17},(_,i)=>String(7+Math.floor(i/2)).padStart(2,'0')+':'+(i%2?'30':'00'));
const options={date,starts,staff:[{id:'known',name:'One',guest:true},{id:'kept',name:'Retained'}],canConfigure:true};
const lesson={id:'one',className:'4A',subject:'Math',venue:'Hall',teachers:['known'],periods:'3',suspended:false};

function fixture(offset=5) {
  const periods=starts.map((_,period)=>({period,startMinutes:420+30*period+offset,endMinutes:450+30*period+offset}));
  let plan=legacy.createStandalone({date,periods,endOfDayMinutes:930+offset});
  for (const command of [
    ...['One','Extra','Unused'].map(name=>({type:'addTeacher',teacher:{staffId:'source_'+name,name}})),
    {type:'addClass',class:{name:'Band',id:'source_class'}},
    {type:'addTile',tile:{teacherId:'source_Extra',classIds:['source_class'],subject:'Math',venue:'Hall'}},
  ]) plan=legacy.apply(plan,command);
  plan=legacy.apply(plan,{type:'move',tileId:plan.tiles[0].id,period:1});
  plan.status='confirmed';
  legacy.validate(plan);
  return {schema:2,date,plan,pendingOperations:[{operation:'confirm'}],access:'manager',notes:'Private history'};
}

test('Legacy confirmed plan recovers as a draft with only names, classes and compatible local times',()=>{
  const file=fixture(), snapshot=structuredClone(file);
  const setup=inspectNativeSetup(file,options);
  assert.deepEqual(setup.additions,['Extra','Unused']);
  assert.deepEqual(setup.matched,['One']);
  assert.deepEqual(setup.retained,['Retained']);
  assert.deepEqual(setup.custom,['Band']);
  assert.equal(setup.starts[0],'07:05');
  assert.equal(setup.changes.length,17);
  assert.equal(setup.indexed,false);
  assert.throws(()=>restorePlan(file,nativeScope(setup,options,'lessons')),/period times/);
  const source=nativeScope(setup,options,'setup'), recovered=restorePlan(file,source);
  const {guests}=source.classImport;
  assert.deepEqual(guests.map(p=>p.name),['Extra','Unused']);
  assert.ok(guests.every(p=>/^guest_[\da-f-]{36}$/.test(p.id)));
  assert.ok(source.staff.slice(2).every(p=>p.guest));
  assert.deepEqual(source.staff.slice(0,2),options.staff);
  assert.deepEqual(recovered.lessons[0].teachers,[guests[0].id]);
  assert.notEqual(recovered.lessons[0].id,file.plan.tiles[0].id);
  assert.deepEqual(recovered.customClasses,['Band']);
  assert.doesNotMatch(JSON.stringify([source.classImport,recovered]),/source_|history|confirmed|manager|access|pendingOperations/);
  assert.deepEqual(structuredClone(file),snapshot);
  assert.equal(options.staff.length,2);
  assert.equal(options.starts[0],'07:00');
});

test('The lessons path never adds extra staff, and sponsored editors cannot recover setup',()=>{
  const file=fixture(0), sponsor={...options,canConfigure:false};
  const setup=inspectNativeSetup(file,sponsor);
  assert.throws(()=>nativeScope(setup,sponsor,'setup'),/plan manager/);
  assert.throws(()=>restorePlan(file,nativeScope(setup,options,'lessons')),/unique/);
  file.plan.tiles[0].teacherId='source_One';
  const source=nativeScope(setup,options,'lessons');
  const restored=restorePlan(file,source);
  assert.deepEqual(restored.lessons[0].teachers,['known']);
  assert.equal(source.classImport,undefined);
  assert.match(restored.warnings.join(' '),/unmatched teachers/);
  assert.throws(()=>inspectNativeSetup({...file,date:'2027-01-05'},options),/another date/);
  assert.equal(inspectNativeSetup({format:'gsis-stapler/2'},options),null);
});

test('Flag ambiguous identities and incompatible timings before setup can be selected',()=>{
  for (const change of [
    plan=>plan.teachers[1].timetableName='One',
    plan=>plan.teachers[1].timetableName='A'.repeat(101),
    plan=>plan.periods[1].endMinutes--,
    plan=>plan.periods.pop(),
    plan=>plan.periods.at(-1).endMinutes++,
    plan=>plan.endOfDayMinutes++,
  ]) {
    const file=fixture();
    change(file.plan);
    const setup=inspectNativeSetup(file,options);
    assert.ok(setup.issue);
    assert.throws(()=>nativeScope(setup,options,'setup'),/compatible setup/);
  }
});

test('V2 compact recovery preserves existing pending setup while adding only new planning teachers',()=>{
  const staff=[...options.staff,{id:'private_ref',name:'Extra'}];
  const starts=options.starts.map(s=>s.replace(/0$/,'5'));
  const lessons=[lesson,{...lesson,id:'alias',className:'P4A',teachers:['private_ref']}];
  const {plan}=recoveryPlan({...options,starts,staff,lessons,emptyClasses:['Choir/Band']});
  assert.equal(plan.format,'gsis-stapler/recovery/1');
  const pending={customClasses:['Band'],emptyClasses:['4C'],guests:[{id:'prior',name:'Earlier'}]};
  const current={...options,staff:[...options.staff,...pending.guests],classImport:pending};
  const setup=inspectNativeSetup(plan,current);
  const source=nativeScope(setup,current,'setup');
  assert.deepEqual(source.classImport.guests.map(p=>p.name),['Earlier','Extra']);
  assert.deepEqual(source.classImport.starts,starts);
  assert.deepEqual(source.classImport.customClasses,['Band']);
  assert.equal(pending.guests.length,1);
  const recovered=restorePlan(plan,source);
  assert.deepEqual(recovered.lessons[1].teachers,[source.classImport.guests[1].id]);
  assert.doesNotMatch(JSON.stringify(source.classImport),/private_ref/);
});

test('Preview names each parked recess and warns when individual IDs will be regenerated',()=>{
  const recess={id:'break',recess:true,periods:'1',defaultPeriods:'1',className:'4A',subject:'Recess',venue:'',teachers:[],suspended:false};
  const file=nativePlan({...options,lessons:[lesson,recess]});
  const parked=legacy.apply(file,{type:'pit',tileId:file.tiles.find(tile=>tile.kind==='recess').id});
  const setup=inspectNativeSetup(parked,options);
  assert.deepEqual(setup.parked,['4A']);
  assert.deepEqual(restorePlan(parked,options).lessons.find(r=>r.recess),{...recess,pit:true});
  assert.equal(setup.changes.length,0);
});
