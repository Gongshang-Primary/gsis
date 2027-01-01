import test from 'node:test';
import assert from 'node:assert/strict';
import {planRange} from '../public/stapler-range.js';
import {classTargets,suspendCards} from '../public/roster-stapler-cards.js';
import {plannerGridRows} from '../public/roster-stapler.js';

const shared={id:'shared',periods:'0,2',teachers:['a','b'],className:'P4A / 4B · Red',subject:'Math',venue:'Hall'};
const group={...shared,id:'tg',teachers:['c'],className:'4A',groupOnly:true};
const noClass={...shared,id:'briefing',teachers:['d'],className:'',subject:'Briefing'};
const opts={axis:'class',slots:[2],count:17,teachers:['a','b','c','d'],classes:['4A','4B'],values:{className:'4B'}};

test('Class periods affect each linked team once and leave standalone TG and classless cards intact',()=>{
  const rows=[shared,group,noClass];
  const grid=plannerGridRows(rows,new Map(),{known:opts.classes});
  assert.deepEqual(grid.rows.map(r=>r.cells.get(2)),[[shared],[shared]]);
  for (const values of [opts.values,{subject:'Review'},{venue:'Room'},{group:'Band'}]) {
    const result=planRange(rows,{...opts,values});
    assert.equal(result.changed,1);
    assert.equal(result.withoutClass,2);
    assert.equal(result.rows[2],group);
    assert.equal(result.rows[3],noClass);
    assert.equal(result.rows[0].periods,'0');
    assert.deepEqual(result.rows[1].teachers,shared.teachers);
    if (values.className) assert.equal(result.rows[1].className,'4B · Red');
  }
  const whole=planRange(rows,{...opts,axis:'teacher',values:{venue:'GYM'}});
  assert.equal(whole.changed,3);
  assert.equal(whole.rows.find(r=>r.periods==='2' && r.groupOnly).className,'4A');
  assert.equal(whole.rows.find(r=>r.periods==='2' && r.subject==='Briefing').className,'');
});

test('Class fills still check the teacher on out of scope cards and do not change protected links',()=>{
  const link={...group,coverFor:['a']};
  const rows=[link,{...noClass,pit:true},{...shared,mat:'class',suspended:true,teachers:[],className:'4A'}];
  const options={...opts,values:{subject:'Art'},classes:['4A'],create:true};
  assert.throws(()=>planRange(rows,{...options,teacher:'c'}),/Teacher already/);
  const result=planRange(rows,{...options,teacher:'d'});
  assert.deepEqual(result.rows.slice(0,3),rows);
  assert.equal(result.rows[3].className,'4A');
  assert.deepEqual([result.changed,result.created,result.withoutClass],[0,1,1]);
  assert.throws(()=>planRange(rows,{...options,axis:'teacher'}),/Review existing relief/);
});

test('A class suspension distinguishes an exact linked group from a standalone namesake',()=>{
  const regular={...shared,id:'regular',teachers:['d'],className:'4A'};
  const rows=[shared,group,regular];
  const linked='4A, 4B · Red';
  assert.deepEqual(classTargets(rows),['4A',linked,'4B']);
  const narrow=suspendCards(rows,'class',linked,2,2,'Activity');
  assert.deepEqual(narrow.filter(r=>r.pit).map(r=>r.className),[shared.className]);
  assert.ok(narrow.includes(group) && narrow.includes(regular));
  const full=suspendCards(rows,'class','4A',2,2,'Activity');
  assert.deepEqual(full.filter(r=>r.pit).map(r=>r.className),[shared.className,'4A']);
  assert.ok(full.includes(group));
  const teacher=suspendCards(rows,'teacher','c',2,2,'Activity');
  assert.equal(teacher.find(r=>r.pit).groupOnly,true);
  assert.ok(teacher.includes(shared) && teacher.includes(regular));
});
