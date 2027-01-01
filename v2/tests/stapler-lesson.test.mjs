import test from 'node:test';
import assert from 'node:assert/strict';
import {addedClasses, lessonChoices, lessonLabel, toggleClass} from '../public/stapler-lesson.js';

test('Lesson suggestions include blank class rows, parked cards and plan labels without inventing classes for groups',()=>{
  const choices=lessonChoices([
    {className:'4A/4B · Blue, Red',subject:'PE',venue:'Hall'},
    {className:'5B',groupOnly:true,subject:'Music',venue:'Room',pit:true},
    {className:'4C',mat:'class',subject:'Training',venue:''},
    {className:'4D',recess:true,subject:'Recess',venue:''},
  ],['4E','P4A'],{subjects:['Art','PE'],venues:[{name:'Field'},'Room',{code:'Gym'}]});
  assert.deepEqual(choices.classes,['4B','4C','4D','4E','P4A']);
  assert.deepEqual(choices.group,['5B','Blue, Red']);
  assert.deepEqual(choices.subject,['Art','Music','PE']);
  assert.deepEqual(choices.venue,['Field','Gym','Hall','Room']);
  assert.ok(choices.labels.includes('4A/4B · Blue, Red'));
  assert.equal(choices.labels.includes('5B'),false);
});

test('Selecting any number of classes preserves the group and removing the last class leaves a standalone group',()=>{
  const initial={className:'5B',groupOnly:true};
  const one=toggleClass(initial,'4B',true);
  assert.deepEqual(one,{className:'4B · 5B'});
  const both=toggleClass(one,'P4A',true);
  assert.deepEqual(both,{className:'4B, P4A · 5B'});
  assert.deepEqual(toggleClass(both,'4b',false),{className:'P4A · 5B'});
  assert.deepEqual(toggleClass(one,'4B',false),initial);
  assert.deepEqual(toggleClass({className:'4B'},'4B',false),{className:''});
  assert.deepEqual(initial,{className:'5B',groupOnly:true});
});

test('Custom class aliases use the existing spelling, keep order and reject ambiguous or oversized labels',()=>{
  const source={className:'4B/4C · Blue, Red'};
  assert.deepEqual(toggleClass(source,' Ｐ４Ａ ',true,['4A']),{className:'4B, 4C, 4A · Blue, Red'});
  assert.deepEqual(toggleClass(source,'P4B',true),source);
  assert.deepEqual(lessonLabel('4A;4B','Blue'),{className:'4A;4B · Blue'});
  assert.deepEqual(lessonLabel('','Blue, Red'),{className:'Blue, Red',groupOnly:true});
  assert.throws(()=>lessonLabel('4A,4a',''),/distinct/);
  assert.throws(()=>lessonLabel('4A,','Blue'),/distinct/);
  assert.throws(()=>lessonLabel('4A','Green · Blue'),/one teaching group/);
  assert.deepEqual(lessonLabel('4A','x'.repeat(500)),{className:'4A · '+'x'.repeat(500)});
  assert.throws(()=>lessonLabel('4A','x'.repeat(501)),/500/);
  assert.throws(()=>lessonLabel('A'.repeat(121),''),/120/);
  for (const value of ['4B/4C','4B;4C','4B · Red','4A,4B','X\x00']) {
    assert.throws(()=>toggleClass(source,value,true),/one class/);
  }
  assert.deepEqual(source,{className:'4B/4C · Blue, Red'});
});

test('Only requested new classes on this lesson are proposed for manager setup',()=>{
  const row={className:'4A, Choir, 4B, 4C · 6A'};
  const names=addedClasses(row,['P4A','4C'],['4A','choir','Removed','6A','P4C']);
  assert.deepEqual(names,['Choir']);
  assert.deepEqual(addedClasses({className:'Choir',groupOnly:true},[],['Choir']),[]);
});
