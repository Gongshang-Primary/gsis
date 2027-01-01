import test from 'node:test';
import assert from 'node:assert/strict';
import { validChoice } from '../public/roster-arrangements.js';

const data={
  lessons:[{period:5,id:'lab'},{period:6,id:'lab'}],
  colleagues:[{id:'t1',available:[5],combine:[6]}],
};

test('A lesson across periods accepts cover and combination only in the eligible period',()=>{
  const choice={staffId:'t1',lessonId:'lab',period:5};
  assert.equal(validChoice(data,choice),true);
  assert.equal(validChoice(data,{...choice,combine:true}),false);
  assert.equal(validChoice(data,{...choice,period:6}),false);
  assert.equal(validChoice(data,{...choice,period:6,combine:true}),true);
});

test('Refreshing invalidates removed colleagues and changed lessons',()=>{
  const choice={staffId:'t1',lessonId:'lab',period:5};
  assert.equal(validChoice({...data,colleagues:[]},choice),false);
  assert.equal(validChoice({...data,lessons:[{id:'new',period:5}]},choice),false);
  assert.equal(validChoice({...data,lessons:[]},choice),false);
});
