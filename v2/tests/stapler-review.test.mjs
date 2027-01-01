import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reviseCover,changeTeam,planningLinks,guardCoverEdit} from '../public/stapler-review.js';
import {moveCard,placeRecess} from '../public/stapler-board.js';
import {resolveRelief,validateCoverRefs,remapCoverRefs} from '../public/roster-stapler-relief.js';
import {nativePlan,restorePlan,recoveryPlan} from '../public/roster-stapler-native.js';
import {planBulkEdit,suspendCards} from '../public/roster-stapler-cards.js';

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

const staff=['a','b','c','d'].map((id,i)=>({id,name:'Test '+i}));
const starts=Array.from({length:17},(_,i)=>String(7+Math.floor(i/2)).padStart(2,'0')+':'+(i%2?'30':'00'));
const context={staff,starts,date:'2099-01-05'};
const subject={id:'math',teachers:['a'],subject:'Math',className:'4A, 4B',venue:'Lab',periods:'1',suspended:false};
const own={...subject,id:'pe',teachers:['b'],subject:'PE',className:'5B',venue:'Field'};
const candidate={lessons:[subject,own],relief:[{teacher:'a',cover:'b',period:1,kind:'combine'}],absent:new Set(['a:1'])};
const plan=id=>resolveRelief(candidate,[id],staff);
const change=(rows,choice,teacher)=>reviseCover(rows,[{...planningLinks(rows)[0],choice,teacher}]);
const active=rows=>rows.filter(r=>!r.pit).map(r=>[r.periods,r.teachers.join(','),r.subject]).sort();
const before=[['1','a','Math'],['1','b','PE']];

test('Combined relief keeps both lessons across direct and later replacement, removal and Pit reassignment',()=>{
  const combined=plan('b');
  assert.deepEqual(active(combined),[['1','b','Math']]);
  assert.equal(combined.find(r=>r.coverFor).coverRefs[0].displaced,combined.find(r=>r.pit).id);
  const later=change(combined,'replace','c');
  assert.deepEqual(active(later),active(plan('c')));
  assert.equal(later.some(r=>r.pit),false);
  assert.deepEqual(active(later),[['1','b','PE'],['1','c','Math']]);
  for (const removed of [plan(null),change(combined,'remove'),change(later,'remove')]) {
    assert.deepEqual(active(removed),before);
    const [parked]=removed.filter(r=>r.pit);
    assert.equal(parked.coverRefs[0].original,removed.find(r=>!r.pit && r.subject==='Math').id);
    assert.deepEqual(active(change(removed,'replace','d')),[['1','b','PE'],['1','d','Math']]);
    assert.equal(change(removed,'restore').length,2);
    assert.throws(()=>change(removed,'replace','b'),/already/);
  }
  assert.deepEqual(active(change(combined,'restore')),before);
  assert.equal(change(combined,'convert').find(r=>r.subject==='PE').pit,true);
  assert.deepEqual(candidate.lessons,[subject,own]);
});

test('Moving a converted cover retains P1, releases the displaced teacher and can return to P1',()=>{
  const initial=plan('b');
  const drag=(rows,key,period)=>moveCard(rows,rows.find(r=>r.coverFor),null,null,{axis:'teacher',key,period});
  const cover=initial.find(r=>r.coverFor);
  const moved=moveCard(initial,cover,1,'b',{axis:'teacher',key:'c',period:3});
  assert.deepEqual(active(moved),[...before,['3','c','Math']]);
  assert.equal(moved.find(r=>r.coverFor).coverRefs[0].period,1);
  assert.deepEqual(active(change(moved,'restore')),before);
  const placed=moveCard(moved,moved.find(r=>r.coverFor),3,'c',{axis:'teacher',key:'d',period:1});
  assert.deepEqual(active(placed),active(plan('d')));
  for (const [rows,p] of [[initial,1],[moved,3]]) {
    const parked=moveCard(rows,rows.find(r=>r.coverFor),p,null,{axis:'pit'});
    assert.deepEqual(active(parked),before);
    assert.deepEqual(active(drag(parked,'d',1)),active(plan('d')));
    assert.deepEqual(active(drag(parked,'d',4)),[...before,['4','d','Math']]);
    assert.throws(()=>moveCard(parked,parked.find(r=>r.subject==='Math' && !r.pit),1,'a',
      {axis:'teacher',key:'a',period:2}),/Review existing relief/);
  }
  assert.deepEqual(active(initial),[['1','b','Math']]);
});

test('Guarded originals cannot be bulk edited, suspended, moved by recess or overwritten by another card',()=>{
  const rows=plan('b');
  const bulk=planBulkEdit(rows,{group:'4A',slots:[1],action:'update',values:{group:'Band'}});
  assert.throws(()=>guardCoverEdit(rows,bulk.rows),/Review existing relief/);
  assert.throws(()=>guardCoverEdit(rows,suspendCards(rows,'teacher','b',1,1,'Meeting')),/Review existing relief/);
  assert.throws(()=>placeRecess(rows,['4A'],1,1),/Review existing relief/);
  assert.throws(()=>change([...rows,{...subject,id:'another'}],'remove'),/already/);
  const pit=rows.find(r=>r.pit);
  assert.throws(()=>moveCard(rows,pit,null,null,{axis:'teacher',key:'d',period:2}),/Review existing relief/);
  assert.throws(()=>change(rows.filter(r=>r!==pit),'remove'),/Review existing relief/);
  assert.throws(()=>change(rows.map(r=>r===pit ? {...r,teachers:['d']} : r),'remove'),/Review existing relief/);
});

test('Native and compact recovery retain original and displaced references without teacher IDs or reasons',()=>{
  const rows=plan('b');
  const moved=moveCard(rows,rows.find(r=>r.coverFor),1,'b',{axis:'teacher',key:'c',period:3});
  for (const lessons of [rows,change(rows,'remove'),moved]) {
    const native=nativePlan({...context,lessons});
    assert.deepEqual(restorePlan(structuredClone(native),context).lessons,lessons);
    assert.throws(()=>restorePlan(native,{...context,separateCards:true}),/original V2 lesson index/);
    const card=native.tiles.find(t=>t.v2CoverRef);
    card.v2CoverRef.reason='Private text';
    assert.throws(()=>restorePlan(native,context),/Review existing relief/);
    const compact=recoveryPlan({...context,lessons,emptyClasses:['Choir/Band']});
    assert.equal(compact.plan.format,'gsis-stapler/recovery/1');
    assert.deepEqual(restorePlan(compact.plan,context).lessons,lessons);
    const copied=lessons.map(r=>({...r,id:'copy_'+r.id,
      ...(r.coverRefs ? {coverRefs:remapCoverRefs(r,id=>'copy_'+id)} : {})}));
    validateCoverRefs(copied);
    assert.deepEqual(active(change(copied,'restore')),before);
  }
  for (const value of [[],null,[null],[{period:17}],[{period:2}],[{period:1,displaced:'missing'}],
    [{period:1,original:'math'}],[{period:1,reason:'Private'}]]) {
    assert.throws(()=>validateCoverRefs(rows.map(r=>r.coverFor ? {...r,coverRefs:value} : r)),/Review existing relief/);
  }
});
