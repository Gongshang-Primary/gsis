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
});
