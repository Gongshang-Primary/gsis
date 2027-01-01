import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reviseCover,changeTeam,planningLinks} from '../public/stapler-review.js';
import {moveCard} from '../public/stapler-board.js';

const row={id:'card',subject:'Art',className:'4A',periods:'1',teachers:['b','d'],coverFor:['a','d']};
const busy={id:'busy',subject:'Math',className:'4B',periods:'1',teachers:['c']};
test('Remove, convert and reassign existing relief without touching other team members',()=>{
  assert.equal(planningLinks([row,busy]).length,1);
  const restored=reviseCover([row,busy],[{row,index:0,choice:'restore'}]);
  assert.deepEqual(restored[0].teachers,['a','d']);
  assert.equal('coverFor' in restored[0],false);
  const converted=reviseCover([row],[{row,index:0,choice:'convert'}]);
  assert.deepEqual(converted[0].teachers,['b','d']);
  assert.equal('coverFor' in converted[0],false);
  const assigned=reviseCover([row],[{row,index:0,choice:'replace',teacher:'c'}]);
  assert.deepEqual(assigned[0].teachers,['c','d']);
  assert.deepEqual(assigned[0].coverFor,['a','d']);
  assert.deepEqual(row.teachers,['b','d']);
  assert.throws(()=>reviseCover([row,busy],[{row,index:0,choice:'replace',teacher:'c'}]),/already/);
  assert.throws(()=>reviseCover([row],[{row,index:0,choice:'replace',teacher:'d'}]),/already/);
  assert.throws(()=>reviseCover([row],[{row,index:1,choice:'restore'}]),/changed/);
  assert.throws(()=>reviseCover([row],[{row,index:0,choice:'replace'}]),/Choose/);
});
test('Moving cover preserves the original teacher, including when a co teacher changes',()=>{
  const drop=key=>({key,period:2,axis:'teacher'});
  assert.deepEqual(moveCard([row],row,1,'b',drop('c'))[0].coverFor,['a','d']);
  assert.deepEqual(moveCard([row],row,1,'d',drop('c'))[0].coverFor,['a','c']);
  assert.equal(moveCard([row],row,1,'b',drop('a'))[0].coverFor,undefined);
  assert.throws(()=>changeTeam(row,['b']),/Review existing relief/);
  const parked={...row,pit:true,periods:''};
  const [back]=reviseCover([parked],[{row:parked,index:0,choice:'restore'}]);
  assert.ok(back.pit);
  assert.equal(back.periods,'');
});
