import test from 'node:test';
import assert from 'node:assert/strict';
import {moveCard} from '../public/stapler-board.js';
import {cardStatus} from '../public/stapler-comparison.js';
import {plannerClassMap} from '../public/roster-membership.js';
import {staplerSheets} from '../public/roster-day-excel.js';

const staff=['A','B','C','D'].map(id=>({id,name:'Teacher '+id}));
const date='2027-01-04';
const block={id:'lesson',teachers:['A'],className:'4A',subject:'Math',venue:'Room',periods:'2,3'};
const split=row=>moveCard([row],row,2,'A',{axis:'teacher',key:'B',period:2});

test('A single transferred slot keeps its status on both grids and in the day workbook',()=>{
  for (const teachers of [['A'],['A','C']]) {
    const before=[{...block,teachers}];
    const lessons=split(before[0]);
    const status=cardStatus(before,null,lessons);
    assert.equal(status(lessons[0],3),'Original');
    assert.equal(status(lessons[1],2),'Transferred');
    const [,people,classes]=staplerSheets({date,staff,before,lessons});
    assert.equal(people.rows[0][4],'Moved or removed');
    assert.match(people.rows[1][4],/^Transferred · 4A · Math/);
    assert.match(classes.rows[0][4],/^Transferred · Math · Teacher B/);
    assert.doesNotMatch(classes.rows[0][5],/Transferred/);
  }
});

test('A split requires an unchanged remainder and a unique match in both timetable slots',()=>{
  const [kept,moved]=split(block);
  const another={...moved,id:'extra',teachers:['D']};
  for (const [before,other] of [
    [[block],[kept,another]],[[block,another],[kept]],[[block],[]],[[block],[block]],
    [[block],[{...kept,subject:'Music'}]],[[block],[{...kept,pit:true}]],
    [[block,{...moved,pit:true}],[kept]],
  ]) assert.equal(cardStatus(before,null,[...other,moved])(moved,2),'Edited');
  for (const patch of [{className:'4B'},{groupOnly:true},{venue:'Gym'},{subject:'PE'},{teachers:['B','C']}]) {
    const edited={...moved,...patch};
    assert.equal(cardStatus([block],null,[kept,edited])(edited,2),'Edited');
  }
  const relief={...moved,coverFor:['A']};
  assert.equal(cardStatus([block],null,[kept,relief])(relief,2),'Relief');
  assert.equal(cardStatus([block],{shifted:[0,1,-1,3]},[kept,moved])(moved,2),'Edited');
});

test('A renumbered interval still matches and a different time does not',()=>{
  const [kept,moved]=split(block);
  const after=[{...kept,periods:'1'},{...moved,periods:'0'}];
  const shifted=[-1,-1,0,1];
  assert.equal(cardStatus([block],{shifted},after)(after[1],0),'Transferred');
  assert.equal(cardStatus([block],{shifted},after)(after[1],1),'Edited');
  assert.equal(cardStatus([block],null,after)(after[1],0),'Edited');
});

test('Classes retains vacated forms with no remaining lessons and omits unrelated Pit entries',()=>{
  const before=[{...block,className:'P4A / 4B · Blue',periods:'0,2'}];
  const other={...block,id:'other',className:'5B',periods:'3'};
  const parked=[{...before[0],pit:true,subject:'Unplaced'}, {...other,id:'pit',pit:true,className:'5Z'}];
  for (const hidden of [[],parked]) {
    const classLabels=plannerClassMap([other,...hidden]);
    const sheets=staplerSheets({date,staff,before,lessons:[other],classLabels});
    const classes=sheets[2].rows;
    assert.deepEqual(classes.map(r=>r[1]).sort(),['4B','5B','P4A']);
    for (const cls of classes.filter(r=>r[1]!=='5B'))
      assert.deepEqual(cls.slice(2,5),['Moved or removed','','Moved or removed']);
    assert.doesNotMatch(JSON.stringify(sheets),/5Z|Unplaced|Blue/);
  }
});
