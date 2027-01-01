import test from 'node:test';
import assert from 'node:assert/strict';
import {indexDay,visibleFields,cardLines} from '../public/roster-timetable-cells.js';

const staff=[{id:'a',name:'One'},{id:'b',name:'Two'}];
const card=(id,changes={})=>({className:'4A;4B · Blue',subject:'Art',teachers:[id],periods:'1',venue:'Hall',...changes});
const lines=(item,type,...hidden)=>cardLines(item,visibleFields(type,new Set(hidden)),type);

test('Co-teaching appears once per matching class or TG cell while source lessons and teachers stay distinct',()=>{
  const lessons=[card('a'),card('b'),card('a',{periods:'3',className:'4A/4B · Blue'})];
  const copy=structuredClone(lessons);
  const index=indexDay({staff,lessons});
  assert.deepEqual([...index.class.keys()],['4A','4B','4A/4B']);
  for (const slots of [index.class.get('4A'),index.class.get('4B'),index.tg.get('4A/4B · Blue')]) {
    assert.equal(slots.get(1).length,1);
    const [item]=slots.get(1);
    assert.deepEqual(lines(item,'class'),['Art','One, Two','Blue','Hall','Classes: 4A;4B']);
    assert.deepEqual(lines(item,'class','shared','tgTeachers'),['Art','Blue','Hall']);
    assert.deepEqual(lines(item,'tg','group'),['Art','One, Two','4A;4B','Hall']);
  }
  assert.equal(index.class.get('4A').has(3),false);
  for (const [name,id] of [['One','a'],['Two','b']]) {
    const [item]=index.teacher.get(name).get(1);
    assert.deepEqual(item.people,[staff.find(row=>row.id===id).name]);
    assert.deepEqual(lines(item,'teacher','className'),['Art','Hall','Blue']);
    assert.deepEqual(lines(item,'teacher','group'),['Art','4A;4B','Hall']);
  }
  assert.deepEqual(lessons,copy);
});

test('Hidden fields cannot merge different rooms, groups, classes, suspensions or subjects',()=>{
  const lessons=[card('a'),card('b',{venue:'Yard'}),card('b',{className:'4A · Blue'}),
    card('b',{className:'4A;4B · Green'}),card('b',{suspended:true}),card('b',{subject:'Music'})];
  const index=indexDay({staff,lessons});
  const cards=index.class.get('4A').get(1);
  assert.equal(cards.length,6);
  assert.equal(index.tg.get('4A/4B · Blue').get(1).length,4);
  assert.deepEqual(lines(cards[0],'class','venue','teachers','group','shared'),['Art']);
  assert.deepEqual(lines(cards[4],'class','venue','teachers','group','shared'),['Art','Suspended']);
});

test('Only recorded recess enters class cells, respecting None, historical gaps and applied moves',()=>{
  const lessons=[card('a'),card('b',{className:'5C',groupOnly:true})];
  const formClasses=[{name:'4A',level:4},{name:'4B',level:4},{name:'6C',level:6}];
  const day={date:'2027-01-04',staff,lessons,formClasses,baselineRecess:{4:[14,15],5:[4],6:[]}};
  const base=indexDay(day);
  for (const label of ['4A','4B']) for (const p of [14,15]) {
    const [marker]=base.class.get(label).get(p);
    assert.deepEqual(lines(marker,'class','subject'),['Recess']);
  }
  assert.equal(base.class.has('5C'),false);
  assert.equal(base.class.get('6C').size,0);
  assert.equal(base.teacher.get('One').has(14),false);
  assert.equal(base.tg.get('4A/4B · Blue').has(14),false);
  assert.equal(indexDay({...day,formClasses:[]}).class.get('4A').has(14),false);
  const applied={...day,staplerDate:day.date};
  assert.equal(indexDay(applied).class.get('4A').has(14),false);
  applied.appliedRecess={version:2,forms:formClasses,defaults:day.baselineRecess,breaks:[
    {className:'4A',periods:[13,14],defaultPeriods:[14,15]}]};
  const changed=indexDay(applied);
  assert.equal(changed.class.get('4A').has(13),true);
  assert.equal(changed.class.get('4A').has(15),false);
  assert.equal(changed.class.get('4B').has(15),true);
});

test('A filtered empty class can show a verified break without any unrelated classes or teachers',()=>{
  const index=indexDay({date:'2027-01-04',lessons:[],staff:[],classBreaks:[{className:'4A',periods:[3]}]});
  assert.deepEqual([...index.class.keys()],['4A']);
  assert.deepEqual(lines(index.class.get('4A').get(3)[0],'class'),['Recess']);
  assert.equal(index.teacher.size,0);
});

test('A similar label with a different raw class order is not the same source card',()=>{
  const index=indexDay({staff,lessons:[card('a'),card('b',{className:'4B;4A · Blue'})]});
  assert.equal(index.class.get('4A').get(1).length,2);
  assert.equal(index.tg.get('4A/4B · Blue').get(1).length,2);
});
