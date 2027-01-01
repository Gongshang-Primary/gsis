import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewAbsence } from '../public/suite-absence-calendar.js';
import { mergeImpact } from '../public/report-merge.js';
import { apply } from '../server/suite-roster.mjs';
import { defaultPeriodStarts as starts } from '../server/wa-roster.mjs';

const date='2099-01-05', email='teacher@gsps.edu.sg';
const key=(day,address,p)=>JSON.stringify([day,address,'private lesson id',p,'private lesson details',false]);
const saved={id:crypto.randomUUID(),email,date,periods:[2,6],periodTimes:{2:'07:45 to 08:15'},start:'',end:'',
  by:email,at:'2099-01-04T22:30:00.000Z',otherReason:'private reason',generalNote:'private general note',
  plan:[{period:2,text:'private saved instruction',staffId:'private colleague',combine:true}]};
const proposal={alias:email,date,periods:[2,3,5],otherReason:saved.otherReason};

test('merge sends only the calendar edit, preserves gaps and keeps the saved plan and note',()=>{
  const input={...proposal,instructionsNA:true,plan:[{period:3,text:'private draft'}],
    generalNote:'private replacement',generalNotes:[{date,email,text:'private override'}]};
  const {merge}=reviewAbsence([saved],input,starts);
  assert.deepEqual(merge,{alias:email,date,id:saved.id,periods:[2,3,5,6]});
  const result=apply({absenceEntry:merge},{absenceCalendar:[saved]},{email,role:'user'},starts);
  const row=result.absenceCalendar[0];
  assert.deepEqual(row.periods,[2,3,5,6]);
  for(const field of ['id','email','generalNote','otherReason','plan']) assert.deepEqual(row[field],saved[field]);
  assert.equal(row.instructionsNA,undefined);
  assert.deepEqual(row.periodTimes,{2:'07:45 to 08:15',3:'08:30 to 09:00',5:'09:30 to 10:00'});
  assert.doesNotMatch(JSON.stringify(result),/private draft|private replacement|private override/);
});

test('review distinguishes saved and draft items without copying any private content',()=>{
  const lesson=key(date,email,3), other=key(date,'someone@gsps.edu.sg',11);
  const memory={scope:JSON.stringify([[email],[date]]),general:'private new note',omit:true,
    personal:new Map([['person',{email,date,text:'private new individual'}]]),
    notes:new Map([[lesson,'private new text'],[other,'private other text']]),
    choices:new Map([[lesson,{period:3,staffId:'private choice'}],[other,{staffId:'private other choice'}]])};
  const result=mergeImpact(saved,memory);
  assert.deepEqual(result.keep,['General note','P2 · instructions and combination proposal']);
  assert.deepEqual(result.discard,['General note','No relief instructions selection','Note for this teacher and date',
    'P3 · instructions and cover proposal','Drafts for other teachers or dates']);
  assert.doesNotMatch(JSON.stringify(result),/private|someone|@|P11/);
  assert.equal(memory.notes.get(lesson),'private new text');
});

test('review covers hidden notes from an earlier scope and retained omission without reassigning them',()=>{
  const memory={scope:JSON.stringify([[email],[date,'2099-01-06']]),general:'private wider note',
    personal:new Map([['prior',{date:'2099-01-06',email,text:'private prior'}]]),
    choices:new Map([[key(date,email,7),{period:7,staffId:'private choice',combine:true}]])};
  assert.deepEqual(mergeImpact({email,date,instructionsNA:true},memory),{
    keep:['No relief instructions selection'],
    discard:['P7 · combination proposal','Drafts for other teachers or dates']});
  assert.deepEqual(mergeImpact({email,date},{}),{keep:[],discard:[]});
});

test('clock merge retains compatible bounds and rejects incompatible or multiple overlaps',()=>{
  const clock={id:saved.id,email,date,start:'08:00',end:'09:00'};
  const input={alias:email,date,start:'08:30',end:'09:20',generalNote:'private'};
  assert.deepEqual(reviewAbsence([clock],input).merge,{id:clock.id,alias:email,date,start:'08:00',end:'09:20'});
  assert.equal(reviewAbsence([clock,{...clock,id:'second',start:'09:00',end:'09:30'}],input).merge,undefined);
  assert.equal(reviewAbsence([clock],{...input,until:'2099-01-06'}).merge,undefined);
  assert.equal(reviewAbsence([clock],{...input,aliases:[email,'another@gsps.edu.sg']}).merge,undefined);
  assert.equal(reviewAbsence([clock],{...input,reliefRequired:false}).merge,undefined);
});

test('a clock clash on a retained period blocks the whole union, even if the new selection misses it',()=>{
  // A timetable edit moved P6 over an earlier clock entry. Only checking
  // the requested P2, P3 and P5 would hide this additional conflict.
  const clash={id:'earlier',email,date,start:'10:00',end:'10:15'};
  const review=reviewAbsence([saved,clash],proposal,starts);
  assert.equal(review.merge,undefined);
  assert.deepEqual(review.conflicts,[saved,clash]);
});

test('clock extension needs bell times when another report uses period numbers',()=>{
  const clock={id:'clock',email,date,start:'09:00',end:'09:30'};
  const review=reviewAbsence([clock,saved],{alias:email,date,start:'09:20',end:'10:30'});
  assert.equal(review.merge,undefined);
  assert.equal(review.timingsUnavailable,true);
  assert.deepEqual(review.conflicts,[clock,saved]);
});
