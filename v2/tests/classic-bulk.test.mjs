import {adaptEditorModel} from '../scripts/classic-model.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {adaptBulkModel,adaptBulkUI} from '../scripts/classic-bulk.mjs';
import {toClassic,fromClassic} from '../public/classic-plan.js';
import {defaultPeriodStarts} from '../server/wa-roster.mjs';

const source=readFileSync(new URL('../../roster-update/public/roster-stapler-model.js',import.meta.url),'utf8');
const model=new Function(adaptBulkModel(source)+'\nreturn GSISRosterStapler;')();
const data={
  date:'2099-01-05',schoolPeriodStarts:Object.values(defaultPeriodStarts),version:1,canApply:true,canEdit:true,
  staff:['Ada','Bo','Cal','Dee'].map(name=>({name,id:name})),
  lessons:[
    {id:'lesson',subject:'Art',className:'4A, 4B',periods:'0,1',teachers:['Ada'],venue:'Hall'},
    {id:'group',subject:'Music',className:'4A',groupOnly:true,periods:'0',teachers:['Bo'],venue:'Lab'},
    {id:'staff',subject:'Briefing',className:'',periods:'0',teachers:['Cal'],venue:'Office'},
    {id:'pit',subject:'Science',pit:true,className:'4A',periods:'0',teachers:['Dee'],venue:'Lab'},
  ],
};
const plan=toClassic(data,model);
const edit=(view,patch,extra={})=>model.apply(plan,{type:'bulkEdit',view,periods:[0],patch,...extra});

test('Class column preserves standalone group, classless staff and parked cards through V2 conversion',()=>{
  for(const patch of [{subject:'Edited'},{venue:'Edited'},{group:'Edited'},{classIds:['form:4b']}]) {
    const result=fromClassic(edit('class',patch),data,model).lessons;
    assert.deepEqual(result.slice(-3),data.lessons.slice(1));
    assert.deepEqual(result.slice(0,2).map(r=>r.periods).sort(),['0','1']);
    assert.equal(model.periodTiles(plan,[0],'class').length,1);
  }
  assert.deepEqual(plan,toClassic(data,model));
});

test('Teacher column still edits standalone groups and staff only lessons. Class fills still detect busy teachers',()=>{
  const result=fromClassic(edit('teacher',{subject:'Edited'}),data,model).lessons;
  assert.equal(result.filter(r=>r.subject==='Edited').length,3);
  assert.equal(result.find(r=>r.id==='group').groupOnly,true);
  assert.deepEqual(result.at(-1),data.lessons.at(-1));
  const extended=toClassic({...data,emptyClasses:['4C']},model);
  assert.throws(()=>model.apply(extended,{type:'bulkEdit',view:'class',periods:[0],teacherId:'Bo',
    patch:{subject:'Assembly'},createTiles:true}),/Teacher already/);
});

test('Bulk build adapters stop if the original model or period controls change',()=>{
  assert.throws(()=>adaptBulkModel(''),/bulk/i);
  assert.throws(()=>adaptBulkUI(''),/bulk/i);
  assert.throws(()=>adaptEditorModel(''),/STAPLER model/);
});

test('immutable local moves reproduce Classic history without copying unchanged cards or sharing mutable ones',()=>{
  const shared=new Function(adaptEditorModel(adaptBulkModel(source))+'\nreturn GSISRosterStapler;')();
  const input=shared.canonical(toClassic(data,shared)),original=structuredClone(input);
  const id=input.tiles[0].id;
  const day={id:'base',date:data.date,periods:input.periods,teachers:[
    {staffId:'Ada',name:'Ada',cells:[['Art','P4A, 4B','Hall',''],['Art','4A, 4B','Hall','']]},
    {staffId:'Bo',name:'Bo',cells:[['Music','','Lab','4A']]},
  ]};
  let prior=input;
  for(const cmd of [
    {type:'move',tileId:id,period:8},
    {type:'move',tileId:id,period:7,teacherId:'Dee'},
    {type:'pit',tileId:id},
    {type:'move',tileId:id,period:0,teacherId:'Ada'},
  ]) {
    const expected=model.apply(structuredClone(prior),cmd,{previous:original});
    const next=shared.apply(prior,cmd,{previous:input,localLesson:true});
    assert.deepEqual(next,expected);
    assert.ok(Object.isFrozen(next) && Object.isFrozen(next.tiles[0].classIds));
    assert.deepEqual(shared.comparison(next,day),model.comparison(expected,day));
    assert.notEqual(next.tiles[0],prior.tiles[0]);
    assert.equal(next.tiles[1],prior.tiles[1]);
    assert.equal(next.baseline,input.baseline);
    assert.throws(()=>{next.tiles[1].venue='Changed';},TypeError);
    assert.deepEqual(fromClassic(next,data,shared),fromClassic(expected,data,model));
    prior=shared.canonical(next);
    assert.deepEqual(input,original);
  }
  const conflict={type:'move',tileId:id,period:1};
  assert.throws(()=>shared.apply(input,conflict,{localLesson:true}),/already|conflict|overlap|two|clash/i);
  for(const patch of [{period:90},{teacherId:'missing'},{classId:'unknown'}])
    assert.throws(()=>shared.apply(input,{...conflict,period:9,...patch},{localLesson:true}));
  assert.deepEqual(input,original);
  const plain=structuredClone(input);
  for(const [start,options] of [[plain,{localLesson:true}],[input,{}]]){
    const next=shared.apply(start,{type:'pit',tileId:id},options);
    next.tiles[1].venue='Changed';
    assert.deepEqual(start,original);
  }
});
