import {test} from 'node:test';
import assert from 'node:assert/strict';
import legacy from '../../shared/roster-stapler.js';
import {nativePlan} from '../public/roster-stapler-native.js';
import {moveRecess,placeRecess,parkRecess,resetRecess,moveCard} from '../public/stapler-board.js';
import {reviewBreaks} from '../server/stapler-recess.mjs';
import {suspendCards} from '../public/roster-stapler-cards.js';

const music={id:'music',className:'4A, 4B · Blue',subject:'Music',venue:'Hall',teachers:['one','two'],periods:'2',suspended:false};
const date='2099-01-05';
const staff=['one','two','three'].map(id=>({id,name:id}));
const starts=Array.from({length:17},(_,p)=>String(7+(p>>1)).padStart(2,'0')+(p%2?':30':':00'));
const drop=(rows,marker,from,to,key='4A',level=false)=>
  moveRecess(rows,marker,to,level,starts,undefined,{from,key});

test('dropping either tile back on itself does not change an activity, including a final period',()=>{
  const after={...music,periods:'6'};
  for (const start of [4,15]) {
    const rows=placeRecess([after],['4A','4B'],start,start+1);
    for (const p of [start,start+1]) for (const level of [true,false])
      assert.equal(drop(rows,rows[1],p,p,'4A',level),rows);
  }
  const rows=placeRecess([after],['4A'],4,5);
  const moved=drop(rows,rows[1],5,6,'Primary 4A');
  assert.deepEqual(moved.map(r=>r.periods),['4','5,6']);
  assert.equal(moved[1].defaultPeriods,'4,5');
  assert.throws(()=>drop(rows,rows[1],6,8),/period has changed/);
  assert.throws(()=>drop(rows,rows[1],5,0),/fit/);
  assert.throws(()=>drop(rows,rows[1],5,3,'4B'),/class row/);
});

test('the legacy single class move keeps both teachers and both forms with the same group and room',()=>{
  const rows=placeRecess([music],['4A','4B'],4,4);
  const initial=structuredClone(rows);
  const source=legacy.importNative(nativePlan({date,staff,starts,lessons:rows}),{date});
  const expected=legacy.apply(source,{type:'recessMove',tileId:source.tiles.find(t=>t.kind==='recess').id,period:2});
  const taught=expected.tiles.filter(t=>t.kind==='lesson');
  assert.deepEqual(taught.map(t=>[t.period,t.location,t.classIds.length,t.group,t.venue]),
    [[3,'grid',2,'Blue','Hall'],[3,'grid',2,'Blue','Hall']]);
  const moved=drop(rows,rows[1],4,2);
  assert.deepEqual(moved,[{...music,periods:'3'},{...rows[1],periods:'2'},rows[2]]);
  assert.deepEqual(rows,initial);
  const level=drop(rows,rows[1],4,2,'P4B',true);
  assert.deepEqual(level.map(r=>r.periods),['3','2','2']);
  assert.equal(level[0].pit,undefined);
});

test('single moves reject a clash with another form break, a co teacher or protected existing cover atomically',()=>{
  const clash={...music,id:'third',className:'6A',periods:'3',teachers:['two']};
  const rows=placeRecess([music,clash],['4A','4B'],4,4);
  const initial=structuredClone(rows);
  assert.throws(()=>moveRecess(rows,rows[2],2,false),/teacher.*P3/);
  assert.deepEqual(rows,initial);
  const level=moveRecess(rows,rows[2],2,true);
  assert.deepEqual(level[0],{...music,pit:true});
  assert.equal(level[1],clash);
  const blocked=placeRecess([{...music,periods:'3'}],['4A','4B'],4,4);
  assert.throws(()=>moveRecess(blocked,blocked[1],3,false),/4B.*recess.*P4/);
  const protectedRows=placeRecess([{...music,coverFor:['one','three']}],['4A'],4,4);
  assert.throws(()=>moveRecess(protectedRows,protectedRows[1],2,false),/Review existing relief/);
});

test('recess uses a single class identity, refuses ambiguous aliases and never treats a teaching group as a form',()=>{
  const shared={...music,className:'P4A / 4B · Blue'};
  const tg={...music,id:'group',teachers:['three'],className:'4A',groupOnly:true};
  const rows=placeRecess([shared,tg],['Primary 4A','4B'],4,4);
  const moved=drop(rows,rows[2],4,2);
  assert.deepEqual(moved[0],{...shared,periods:'3'});
  assert.equal(moved[1],tg);
  assert.throws(()=>placeRecess([music],['4-A'],4,4),/ambiguous/i);
  const duplicate={...rows[2],className:'4A',id:'other'};
  assert.throws(()=>moveRecess([...rows,duplicate],rows[2],3,false),/duplicate/i);
  const invalid={...rows[2],className:'4A / 4B'};
  assert.throws(()=>moveRecess([invalid],invalid,2,false),/one form/);
  const band=placeRecess([],['Band'],4,4);
  assert.throws(()=>moveRecess(band,band[0],2,true),/without a level/);
});

test('parking keeps default and last periods. Resuming from the Pit does not borrow another form’s break',()=>{
  const rows=placeRecess([music],['4A','4B'],4,5);
  const moved=moveRecess(rows,rows[1],3,false);
  const parked=parkRecess(moved,moved[1]);
  assert.deepEqual(parked[1],{...moved[1],periods:'3,4',defaultPeriods:'4,5',pit:true});
  assert.equal(parkRecess(parked,parked[1]),parked);
  assert.throws(()=>moveRecess(parked,parked[1],2,true),/parked break/);
  const level=moveRecess(parked,parked[2],3,true);
  assert.equal(level[1],parked[1]);
  const restored=drop(parked,parked[1],null,2);
  assert.deepEqual(restored[0],{...music,pit:true});
  assert.deepEqual(restored[1],{...rows[1],periods:'2,3'});
  assert.equal(restored[2],rows[2]);
  assert.throws(()=>placeRecess(parked,['P4A'],3,4),/already has recess/);
  const reset=resetRecess(parked);
  assert.deepEqual(reset,rows);
  assert.doesNotThrow(()=>moveCard(parked,music,2,'one',{axis:'teacher',key:'one',period:3}));
});

test('a class suspension parks a whole overlapping recess once and leaves other breaks intact',()=>{
  const rows=placeRecess([music],['P4A','4B'],4,5);
  const suspended=suspendCards(rows,'class','4A',5,6,'Assembly');
  assert.deepEqual(suspended[1],{...rows[1],pit:true});
  assert.equal(suspended[2],rows[2]);
  const reset=resetRecess(suspended);
  assert.deepEqual(reset.slice(0,3),rows);
  assert.equal(reset.at(-1).mat,'class');
  assert.equal(suspendCards(rows,'teacher','one',5,6,'Workshop')[1],rows[1]);
});

test('a parked break fits by minutes at the final bell and in reverse without relaxing grid shifts',()=>{
  const starts=['07:00','07:30','08:00','08:15','08:30'],ends=['07:30','08:00','08:15','08:30','09:00'];
  const rows=placeRecess([{...music,periods:'4'}],['4A'],2,3,5);
  const move=(list,to)=>moveRecess(list,list[1],to,false,starts,ends);
  assert.throws(()=>move(rows,4),/fit|matching/);
  const parked=parkRecess(rows,rows[1]);
  const placed=move(parked,4);
  assert.equal(placed[1].periods,'4');
  assert.equal(placed[1].defaultPeriods,'2,3');
  assert.equal(placed[0].pit,true);
  assert.equal(parked[0].pit,undefined);
  assert.deepEqual(resetRecess(placed,5),[placed[0],rows[1]]);
  const reverse=parkRecess(placed,placed[1]);
  assert.equal(move(reverse,2)[1].periods,'2,3');
  assert.throws(()=>move(reverse,3),/matching/);
  assert.throws(()=>move(reverse,5),/fit/);
  assert.throws(()=>moveRecess(reverse,reverse[1],2,false,starts,[...ends.slice(0,2),'08:10','08:30','09:00']),/gap/);
});

test('restoring a parked break checks the original duration and rejects a gap',()=>{
  const rows=placeRecess([],['4A'],0,1,5);
  const parked=parkRecess(rows,rows[0]);
  const starts=['08:00','08:20','08:40','09:10','09:30'],ends=['08:20','08:40','09:00','09:30','09:55'];
  assert.throws(()=>moveRecess(parked,parked[0],2,false,starts,ends),/gap/);
  assert.throws(()=>moveRecess(parked,parked[0],3,false,starts,ends),/matching period lengths/);
  assert.equal(moveRecess(parked,parked[0],1,false,starts,ends)[0].periods,'1,2');
});

test('a shared lesson shift retains fixed supervision and moves only the relevant form and period',()=>{
  const day={date,lessons:[music],baselineRecess:{4:[4]},
    formClasses:[{name:'4A',level:4,venue:'Room A'},{name:'4B',level:4}],
    recess:{baseName:'Break',activations:[
      {id:'follow',from:date,to:date,levels:[4],periodsByLevel:{},followLevels:[4]},
      {id:'fixed',from:date,to:date,levels:[4],periodsByLevel:{4:[6]}}
    ]}};
  const rows=placeRecess([music],['P4A','4B'],4,4);
  const moved=drop(rows,rows[1],4,2);
  const review=reviewBreaks(day,{lessons:moved},7,starts);
  assert.deepEqual(review.issues,[]);
  assert.deepEqual(review.after.map(s=>[s.id,...s.sources]),[
    ['recess:4a:2','Applied STAPLER v7'],['recess:4a:6','Explicit periods'],
    ['recess:4b:4','Applied STAPLER v7'],['recess:4b:6','Explicit periods']
  ]);
  assert.equal(review.after[0].venue,'Room A');
  const parked=parkRecess(moved,moved[1]);
  const next=reviewBreaks(day,{lessons:parked},8,starts);
  assert.deepEqual(next.after.map(s=>s.id),review.before.map(s=>s.id));
  assert.deepEqual(next.after[0].sources,['Plan default v8']);
  assert.equal(day.lessons[0].periods,'2');
});
