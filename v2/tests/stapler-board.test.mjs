import {test} from 'node:test';
import assert from 'node:assert/strict';
import {moveCard,placeRecess,moveRecess,resetRecess,fillEmpty} from '../public/stapler-board.js';
import {planBulkEdit,suspendCards} from '../public/roster-stapler-cards.js';
const lesson={id:'x',teachers:['a','b'],subject:'Art',className:'4A',periods:'1-3',venue:'Lab',suspended:false};
const drop=(key,period,axis='teacher')=>({key,period,axis});
test('Moving one period retains co teachers and splits the block',()=>{
  const rows=moveCard([lesson],lesson,2,'a',drop('c',4));
  assert.deepEqual(rows[0],{...lesson,periods:'1,3'});
  assert.deepEqual(rows[1].teachers,['c','b']);
  assert.equal(rows[1].periods,'4');
  assert.notEqual(rows[1].id,lesson.id);
  assert.equal(lesson.periods,'1-3');
  const parked=moveCard(rows,rows[1],4,'c',{axis:'pit'});
  assert.equal(parked[1].pit,true);
  assert.equal(moveCard(parked,parked[1],null,null,drop('4B',0,'class'))[1].className,'4B');
  assert.throws(()=>moveCard([lesson],lesson,1,'a',drop('b',4)),/already/);
  assert.throws(()=>moveCard([lesson],lesson,1,'a',drop('a',2)),/already/);
  assert.throws(()=>moveCard([lesson],lesson,1,'a',drop('a',17)),/16/);
  assert.throws(()=>moveCard([],lesson,1,'a',drop('a',4)),/changed/);
});
test('Overwriting the same mat updates its reason without a duplicate',()=>{
  const rows=suspendCards([lesson],'class','4A',1,2,'Event');
  const again=suspendCards(rows,'class','4A',1,2,'Training');
  assert.equal(again.length,3);
  assert.deepEqual(again[2],{...rows[2],subject:'Training'});
});
test('Recess moves one class or its aligned level. Conflicts go to Pit and reset restores the default',()=>{
  const other={...lesson,id:'y',teachers:['c'],className:'4B',periods:'3'};
  const clash={...lesson,id:'z',teachers:['c'],className:'5C',periods:'4'};
  const rows=placeRecess([lesson,other,clash],['4A','4B'],4,4);
  const marker=rows.find(r=>r.recess);
  const single=moveRecess(rows,marker,3,false);
  assert.deepEqual(single.filter(r=>r.recess).map(r=>r.periods),['3','4']);
  const group=moveRecess(rows,marker,3,true);
  assert.deepEqual(group.filter(r=>r.recess).map(r=>r.periods),['3','3']);
  assert.equal(group.find(r=>r.id==='y').pit,true);
  assert.ok(group.some(r=>!r.recess && r.className==='4A' && r.periods==='4'));
  const reset=resetRecess(group);
  assert.deepEqual(reset.filter(r=>r.recess).map(r=>r.periods),['4','4']);
  assert.equal(reset.filter(r=>r.pit).length,2);
  assert.equal(marker.periods,'4');
  assert.throws(()=>moveCard(rows,lesson,2,'a',drop('a',4)),/recess/);
});
test('Bulk creation skips teaching, recess and occupied class periods',()=>{
  const rows=placeRecess([lesson],['4B'],4,4);
  const filled=fillEmpty(rows,{...lesson,className:'4B',teachers:['a']},[0,1,2,3,4,5]);
  assert.deepEqual(filled.slice(rows.length).map(row=>row.periods),['0','5']);
});

test('Unscheduled Pit cards use the chosen slot once, including P0',()=>{
  const pit={...lesson,teachers:['a'],periods:'',pit:true};
  assert.deepEqual(moveCard([pit],pit,null,null,drop('b',0)),[{...pit,pit:false,teachers:['b'],periods:'0'}]);
  assert.deepEqual(moveCard([pit],pit,null,null,drop('4A',16,'class')),[{...pit,pit:false,periods:'16'}]);
  assert.throws(()=>moveCard([lesson,pit],pit,null,null,drop('a',1)),/already/);
});

test('Whole class planning includes explicit teaching groups while exact group edits stay scoped',()=>{
  const group={...lesson,className:'4A · Group 1',periods:'3'};
  const next={...lesson,className:'4A · Group 2',id:'g2',teachers:['c'],periods:'3'};
  assert.equal(suspendCards([group,next],'class','4A',3,3,'Trip').filter(r=>r.pit).length,2);
  assert.equal(suspendCards([group,next],'class',group.className,3,3,'Trip').filter(r=>r.pit).length,1);
  assert.throws(()=>fillEmpty([group],{...lesson,teachers:['c']},[3]),/No free/);
  const parked=placeRecess([group,next],['4A'],3,3);
  assert.equal(parked.filter(r=>r.pit).length,2);
  assert.throws(()=>moveCard(parked,parked[1],null,null,drop('c',3)),/recess/);
  const rows=placeRecess([group],['4A'],2,2);
  const moved=moveRecess(rows,rows[1],3,false);
  assert.equal(moved[0].periods,'2');
  assert.ok(resetRecess(moved)[0].pit);
});

test('bulk edit changes a group across disjoint slots without losing co teachers, relief links or venues',()=>{
  const original={...lesson,className:'4A, Band · Blue',periods:'2-4',coverFor:['x','b']};
  const {rows,changed,created}=planBulkEdit([original],{group:'Band',slots:[2,4],action:'update',values:{group:'Red'}});
  assert.equal(changed,2);
  assert.equal(created,0);
  assert.deepEqual(rows[0],{...original,periods:'3'});
  assert.deepEqual(rows[1],{...original,id:rows[1].id,className:'4A, Band · Red',periods:'2,4'});
  assert.notEqual(rows[1].id,original.id);
  assert.equal(original.className,'4A, Band · Blue');
});

test('bulk fill creates only missing periods and respects teacher and class mats, recess and existing bookings',()=>{
  const rows=placeRecess([lesson],['4A'],5,5);
  const first=suspendCards(rows,'class','4A',6,6,'Visit');
  const blocked=suspendCards(first,'teacher','a',7,7,'Course');
  const result=planBulkEdit(blocked,{teacher:'a',group:'4A',slots:[0,1,5,6,7,8],action:'update',
    values:{subject:'Art',group:'Blue'},create:true});
  assert.equal(result.changed,1);
  assert.equal(result.created,2);
  assert.deepEqual(result.rows.slice(-2).map(r=>r.periods),['0','8']);
  assert.equal(result.rows.at(-1).className,'4A · Blue');
  assert.equal(result.rows.filter(r=>r.mat).length,2);
  assert.deepEqual(result.rows.find(r=>r.id==='x').periods,'2,3');
});

test('Class controls do not match a TG named after a class, even after moving a card',async()=>{
  const {originalSlots}=await import('../public/stapler-comparison.js');
  const group={...lesson,groupOnly:true};
  const names=new Map([['a','One'],['b','Two']]);
  const before=originalSlots([group],[lesson],names);
  assert.equal(before.count,3);
  assert.equal(before.class.size,0);
  assert.ok(before.teacher.get('a').get(2)[0].includes('TG 4A'));
  assert.equal(suspendCards([group],'class','4A',1,3,'Visit')[0],group);
  assert.equal(placeRecess([group],['4A'],1,3)[0].pit,undefined);
  const renamed=planBulkEdit([group],{teacher:'a',action:'update',values:{group:'Blue'}}).rows[0];
  assert.equal(renamed.groupOnly,true);
  assert.equal(renamed.className,'Blue');
  const cleared=planBulkEdit([group],{teacher:'a',action:'update',values:{group:''}}).rows[0];
  assert.equal(cleared.className,'');
  assert.ok(!('groupOnly' in cleared));
  const byClass=planBulkEdit([group],{group:'4A',action:'update',values:{venue:'Hall'}});
  assert.equal(byClass.changed,0);
  const moved=moveCard([group],group,2,null,drop('4B',2,'class'));
  assert.equal(moved[0].groupOnly,true);
  assert.equal(moved[1].className,'4B · 4A');
  assert.ok(!('groupOnly' in moved[1]));
  const withRecess=placeRecess([group],['4B'],2,2);
  assert.throws(()=>moveCard(withRecess,group,2,null,drop('4B',2,'class')),/recess/);
});
