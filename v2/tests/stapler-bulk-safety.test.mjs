import {validatedStaplerLessons} from '../server/roster-stapler.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import legacy from '../../shared/roster-stapler.js';
import {changeClass} from '../public/stapler-classes.js';
import {moveCard} from '../public/stapler-board.js';
import {planBulkEdit} from '../public/roster-stapler-cards.js';
import {planRange} from '../public/stapler-range.js';
import {nativePlan,recoveryPlan,restorePlan} from '../public/roster-stapler-native.js';

const starts=Array.from({length:17},(_,p)=>String(7+Math.floor(p/2)).padStart(2,'0')+':'+(p%2?'30':'00'));
const context={date:'2027-01-04',starts,staff:[{id:'a',name:'One'},{id:'b',name:'Two'}]};
const card={id:'m',periods:'2-4',className:'4A',teachers:['a'],subject:'Art',venue:'Hall',suspended:false};
const options={axis:'class',count:17,teachers:['a','b'],classes:['4A','4B'],slots:[2],create:true,teacher:'b'};
const bulk={action:'update',slots:[2],teacher:'a'};
const breakAtTwo={id:'break',subject:'Recess',className:'4A',periods:'2',defaultPeriods:'2',
  teachers:[],recess:true,suspended:false,venue:''};
function checkRecoverable(rows) {
  const lessons=validatedStaplerLessons(context.date,context.staff,rows);
  const {plan:backup}=recoveryPlan({...context,lessons});
  assert.deepEqual(restorePlan(backup,context).lessons,lessons);
}

test('Deleting a shared custom class preserves parked duration, team, group and independent periods through native recovery',()=>{
  for (const [periods,target] of [['2-4','1,2,3'],['2,4','1,3']]) for (const pit of [false,true]) {
    const before={...context,lessons:[{...card,periods,pit,teachers:['a','b'],className:'4A, Dance · Red'}],customClasses:['Dance']};
    const plan=legacy.importNative(structuredClone(nativePlan(before)));
    const removed=legacy.apply(plan,{type:'deleteClass',classId:plan.classes.find(c=>c.name==='Dance').id});
    const next=changeClass(before,{action:'delete',name:'Dance'});
    const backup=nativePlan(next);
    assert.equal(backup.tiles.length,removed.tiles.length);
    assert.ok(backup.tiles.every(tile=>tile.location==='pit'));
    const {lessons}=restorePlan(structuredClone(backup),context);
    assert.deepEqual(lessons,[{...before.lessons[0],pit:true,className:'4A · Red'}]);
    const [placed]=moveCard(lessons,lessons[0],null,null,{axis:'class',key:'4A',period:1});
    assert.equal(placed.periods,target);
    assert.deepEqual(placed.teachers,['a','b']);
    assert.equal(before.lessons[0].className,'4A, Dance · Red');
  }
});

test('A class period fill uses original empty cells and rejects new overlaps before accepting any edit',()=>{
  const rows=[{...card,className:'P4 A'}];
  const before=structuredClone(rows);
  const values={className:'4B',subject:'Music'};
  assert.throws(()=>planRange(rows,{...options,values}),/Class already covered at P2/);
  assert.deepEqual(rows,before);
  const replacement=planRange(rows,{...options,classes:['4A'],values});
  assert.equal(replacement.changed,1);
  assert.equal(replacement.created,0);
  assert.equal(replacement.rows[1].className,'4B');
  const fill=planRange(rows,{...options,values:{subject:'Music'}});
  assert.equal(fill.created,1);
  assert.deepEqual(fill.rows.at(-1).teachers,['b']);
});

test('Clear group can replace a standalone TG with its namesake class for one period',()=>{
  const tg={...card,groupOnly:true};
  for (const subject of [undefined,'PE']) {
    const result=planBulkEdit([tg],{...bulk,values:{className:'4A',group:'',...(subject?{subject}:{})}});
    assert.equal(result.changed,1);
    assert.deepEqual(result.rows[0],{...tg,periods:'3,4'});
    const replacement=result.rows[1];
    assert.equal(replacement.className,'4A');
    assert.equal(replacement.periods,'2');
    assert.equal(replacement.groupOnly,undefined);
    assert.equal(replacement.subject,subject || 'Art');
    assert.equal(planBulkEdit([replacement],{...bulk,values:{className:'4A',group:''}}).changed,0);
  }
  assert.equal(planBulkEdit([tg],{...bulk,values:{className:'4A'}}).rows[1].className,'4A · 4A');
});

test('Bulk edits reject excessive text, control characters and excess records without truncation or partial updates',()=>{
  for (const name of ['subject','venue','group']) {
    const update=text=>planBulkEdit([card],{...bulk,values:{[name]:text}});
    const value='课'.repeat(500);
    const {rows}=update(value);
    assert.equal(restorePlan(nativePlan({...context,lessons:rows}),context).lessons[1][name==='group'?'className':name],
      name==='group'?'4A · '+value:value);
    assert.throws(()=>update(value+'课'),/500/);
    assert.throws(()=>update('Line\tTwo'),/characters/);
  }
  const full=Array.from({length:5000},(_,i)=>i ? {...card,id:'r'+i,pit:true,periods:''} : card);
  assert.equal(planBulkEdit(full.slice(0,-1),{...bulk,values:{subject:'Music'}}).rows.length,5000);
  assert.throws(()=>planBulkEdit(full,{...bulk,values:{subject:'Music'}}),/5000/);
  assert.throws(()=>planBulkEdit(full,{...bulk,create:true,slots:[7],values:{subject:'Music',className:'4B'}}),/5000/);
  assert.equal(full[0].subject,'Art');
  assert.equal(full.length,5000);
});

test('Converting a standalone TG during class recess is rejected before the split, like legacy',()=>{
  const original=[{...card,groupOnly:true},breakAtTwo];
  const before=structuredClone(original);
  const plan=legacy.importNative(nativePlan({...context,lessons:original}));
  const tile=plan.tiles.find(t=>t.kind==='lesson' && t.period===2);
  const classId=plan.classes.find(c=>c.name==='4A').id;
  assert.throws(()=>legacy.apply(plan,{type:'edit',tileId:tile.id,patch:{classIds:[classId],group:''}}),/recess overlaps/i);
  for (const className of ['4A','P4 A','4-A','4B, 4_A']) {
    const values={className,group:''};
    assert.throws(()=>planBulkEdit(original,{...bulk,values}),/has recess at P2/);
    assert.throws(()=>planBulkEdit(original.toReversed(),{...bulk,values}),/has recess at P2/);
  }
  assert.deepEqual(original,before);
  const later=planBulkEdit(original,{...bulk,slots:[3],values:{className:'4A',group:''}});
  assert.equal(later.changed,1);
  checkRecoverable(later.rows);
  const parked=planBulkEdit([original[0],{...breakAtTwo,pit:true}],{...bulk,values:{className:'4A',group:''}});
  assert.equal(parked.changed,1);
  checkRecoverable(parked.rows);
});

test('Resume checks each teacher and class before changing any period',()=>{
  const sleeping={...card,suspended:true,teachers:['a','b']};
  const replacement={...card,id:'r',className:'4B',periods:'2',teachers:['b']};
  const resume={...bulk,action:'resume',slots:[2,3]};
  const original=[sleeping,breakAtTwo];
  assert.throws(()=>planBulkEdit(original,resume),/has recess at P2/);
  assert.throws(()=>planBulkEdit([sleeping,replacement],resume),/teacher already has a lesson/i);
  assert.equal(sleeping.suspended,true);
  assert.equal(sleeping.periods,'2-4');
  checkRecoverable(planBulkEdit(original,{...resume,slots:[3]}).rows);
});

test('Class replacements and fills use the same recess keys as preview and recovery',()=>{
  const original=[{...card,className:'4B'},breakAtTwo];
  for (const axis of ['class','teacher']) {
    assert.throws(()=>planRange(original,{...options,axis,create:false,values:{className:'4-A'}}),/has recess at P2/);
    const result=planRange([breakAtTwo],{...options,axis,classes:['4-A'],key:axis==='class'?'4-A':'a',
      slots:[2,3],fillClass:'4-A',values:{subject:'Music'}});
    assert.equal(result.created,1);
    assert.equal(result.rows.at(-1).periods,'3');
    checkRecoverable(result.rows);
  }
});
