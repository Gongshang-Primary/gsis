import test from 'node:test';
import assert from 'node:assert/strict';
import {planRange} from '../public/stapler-range.js';
import {cardStatus} from '../public/stapler-comparison.js';
import {planBulkEdit,suspendCards} from '../public/roster-stapler-cards.js';

const row={id:'one',teachers:['a','b'],periods:'0-2',subject:'Art',className:'4A, 4B · Red',venue:'Room'};
const mat={id:'m',teachers:[],periods:'3',className:'4A',subject:'Trip',mat:'class',suspended:true};
const recess={id:'r',teachers:[],periods:'4',className:'P4A',recess:true};
const base={axis:'class',key:'4A',teachers:['a','b','c'],classes:['4A','4B'],count:40,
  slots:[0,2,3,4,39],values:{subject:'Science'},create:true,teacher:'c'};
test('Editing a class row keeps a shared team, skips recess and fills late periods over a mat',()=>{
  const result=planRange([row,mat,recess],base);
  assert.deepEqual([result.changed,result.created],[2,2]);
  assert.deepEqual(result.rows[0],{...row,periods:'1'});
  assert.deepEqual(result.rows[1].teachers,['a','b']);
  assert.equal(result.rows[1].className,row.className);
  assert.equal(result.rows[1].periods,'0,2');
  assert.deepEqual(result.rows.slice(2,4),[mat,recess]);
  assert.deepEqual(result.rows.slice(-2).map(r=>[r.periods,r.teachers]),[['3',['c']],['39',['c']]]);
  assert.equal(row.periods,'0-2');
  assert.equal(row.subject,'Art');
});
test('Teacher columns fill unassigned cells without inventing classes or altering the team',()=>{
  const result=planRange([row],{...base,axis:'teacher',key:null,slots:[1,39],values:{group:'Band'}});
  assert.deepEqual([result.changed,result.created],[1,4]);
  assert.equal(result.rows[1].className,'4A, 4B · Band');
  for (const added of result.rows.slice(2)) {
    assert.equal(added.groupOnly,true);
    assert.equal(added.className,'Band');
  }
});

test('Any new booking clash rejects the whole column, even after an earlier valid fill',()=>{
  const before=structuredClone(row);
  assert.throws(()=>planRange([row],{...base,key:null,slots:[0,3]}),/Teacher already/);
  assert.throws(()=>planRange([row],{...base,key:null,axis:'teacher',fillClass:'4C'}),/Class already/);
  assert.throws(()=>planRange([row],{...base,slots:[40]}),/selected periods/);
  assert.throws(()=>planRange([row],{...base,teacher:'unknown'}),/Choose a teacher/);
  assert.throws(()=>planRange([{...row,coverFor:['a','c']}],base),/Review existing relief/);
  assert.deepEqual(row,before);
});
test('Baseline comparison recognises unchanged split periods and distinguishes teacher changes from linked relief',()=>{
  const state=cardStatus([row]);
  assert.equal(state({...row,id:'new',periods:'1',teachers:['b','a']},1),'Original');
  assert.equal(state({...row,subject:'Math'},1),'Edited');
  assert.equal(state({...row,teachers:['a','c']},1),'Transferred');
  assert.equal(state({...row,coverFor:['a','c']},1),'Relief');
  assert.equal(state(mat,3),'Suspension');
  assert.equal(state(recess,4),'Recess');
});
test('Detailed bulk edit and suspension mat respect the extended limits',()=>{
  const result=planBulkEdit([],{...base,teacher:'c',group:'4A',action:'update'});
  assert.equal(result.rows.at(-1).periods,'39');
  const reason='a'.repeat(240);
  const parked=suspendCards(result.rows,'teacher','c',39,39,reason);
  assert.equal(parked.at(-1).subject,reason);
  assert.equal(parked.at(-2).pit,true);
  assert.throws(()=>suspendCards([],'teacher','a',1,1,reason+'b'),/240/);
});

test('Parked rows are explicit on a row edit and never included in a period change',()=>{
  const parked={...row,pit:true,periods:''};
  const opts={...base,create:false,includePit:true};
  const whole=planRange([parked],opts);
  assert.equal(whole.changed,1);
  assert.equal(whole.rows[0].subject,'Science');
  assert.equal(whole.rows[0].pit,true);
  assert.equal(whole.rows[0].periods,'');
  assert.equal(planRange([parked],{...opts,key:null}).changed,0);
  assert.equal(planRange([parked],{...opts,includePit:false}).changed,0);
});
test('Replacing classes by period keeps groups and rejects recess before changing the draft',()=>{
  const opts={...base,key:null,create:false,slots:[1],values:{className:'4C, 4D'}};
  const result=planRange([row],opts);
  assert.equal(result.rows[1].className,'4C, 4D · Red');
  assert.equal(result.rows[0].className,row.className);
  assert.throws(()=>planRange([row,{...recess,className:'P4D',periods:'1'}],opts),/has recess at P1/);
  assert.equal(row.periods,'0-2');
});
