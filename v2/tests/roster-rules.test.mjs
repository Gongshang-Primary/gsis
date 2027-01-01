import assert from 'node:assert/strict';
import test from 'node:test';
import {
  validateAbsenceTypes, validateAbsenceType, typePeriods, validateRecess, recessSlots,
} from '../public/roster-rules.js';

const starts = Object.fromEntries(Array.from({ length: 17 }, (_, p) =>
  [p, String(7 + (p >> 1)).padStart(2, '0') + (p % 2 ? ':30' : ':00')]));
const now = Date.parse('2027-01-06T07:30:00+08:00');
const date = '2027-01-06';
const type = {id:'late', label:'Late arrival', allowSelectAll:false, todayOnly:true,
  allowedPeriods:[0,1,4], afterMinutes:450, minStartMinutes:450};
const input = {typeId:'late',date,periods:[1,4]};
const check = (values, time=now) => validateAbsenceType([type],{...input,...values},starts,time);

test('settings preserve order and reject duplicate IDs, empty names and invalid restrictions',()=>{
  const other = {...type,id:'second',label:'Training',allowedPeriods:null};
  assert.deepEqual(validateAbsenceTypes([other,type]),[other,type]);
  for(const change of [{id:'second'}, {id:' '}, {label:' '}, {label:'Training'}, {afterMinutes:1440},
    {todayOnly:'true'},{allowedPeriods:[0,17]},{allowedPeriods:[1,1]},{allowedPeriods:[]},{html:'x'}])
    assert.throws(()=>validateAbsenceTypes([other,{...type,...change}]));
  assert.throws(()=>validateAbsenceTypes(Array(81).fill(type)));
});

test('Singapore time, full date ranges, period restrictions and label snapshot',()=>{
  assert.deepEqual(typePeriods(type,starts),[1,4]);
  assert.deepEqual(check({}),{typeId:type.id,typeLabel:type.label});
  assert.throws(()=>check({},now-1),/07:30/);
  for(const args of [{typeId:''},{typeId:'unknown'},{periods:[0]},{periods:[3]},
    {periods:undefined,start:'07:00',end:'10:00'},{until:'2027-01-07'},{date:'2027-01-05'}])
    assert.throws(()=>check(args));
  assert.deepEqual(validateAbsenceType([],{date},starts),{});
  assert.throws(()=>validateAbsenceType([],input,starts));
});

const row = {id:'r1',from:date,to:'2027-01-08',levels:[4],periodsByLevel:{4:[6,7]}};
const recess = {baseName:'Haze Recess',activations:[row,{...row,id:'r2'}]};
const day = {date,lessons:['4A','4A','4B','3B','4 Math TG 2','P4','J4'].map(className=>({className}))};

test('overlapping recess dates produce one vacancy per class and period, no publication',()=>{
  const slots=recessSlots(validateRecess(recess),day);
  assert.deepEqual(slots.map(x=>[x.className,x.period]),[['4A',6],['4A',7],['4B',6],['4B',7]]);
  assert.equal(new Set(slots.map(x=>x.id)).size,4);
  assert.deepEqual(slots,recessSlots({...recess,activations:[row]},day));
  assert.deepEqual(recessSlots(recess,{...day,date:'2027-01-09'}),[]);
  assert.deepEqual(recessSlots(recess,{...day,schoolDay:false}),[]);
  assert.deepEqual(recessSlots(undefined,day),[]);
  assert.equal(day.assignments,undefined);
});

test('recess settings require valid dates, levels and selected periods',()=>{
  for(const change of [{from:'2027-02-31'}, {to:'2026-12-31'}, {levels:[0]}, {levels:[4,4]},
    {levels:[]}, {periodsByLevel:{4:[]}}, {periodsByLevel:{5:[1]}}, {periodsByLevel:{4:[-1]}}])
    assert.throws(()=>validateRecess({...recess,activations:[{...row,...change}]}));
});

import { apply, view } from '../server/suite-roster.mjs';
const admin = {email:'admin@gsps.edu.sg',role:'admin'};
const staff = {email:'staff@gsps.edu.sg',role:'user'};
const current = {...type,afterMinutes:null,todayOnly:false};

test('server enforces type settings, persists valid ranges and retains historic labels',()=>{
  const settings={absenceTypes:[current]};
  for(const role of ['power','user']) {
    assert.throws(()=>apply(settings, {}, {...staff,role},starts), /administrators/);
    assert.throws(()=>apply({recess}, {}, {...staff,role},starts), /administrators/);
  }
  const saved=apply(settings, {}, admin,starts);
  assert.deepEqual(view(saved,staff).absenceTypes,[current]);
  const request={alias:'staff',date,until:'2027-01-07',periods:[1,4]};
  assert.throws(()=>apply({absenceEntry:request},saved,staff,starts),/type/);
  const add={...request,typeId:current.id};
  assert.throws(()=>apply({absenceEntry:{...add,periods:[1,5]}},saved,staff,starts),/permitted/);
  const reports=apply({absenceEntry:add},saved,staff,starts);
  const removed=apply({absenceTypes:[]},reports,admin,starts);
  assert.deepEqual(removed.absenceCalendar.map(r=>r.typeLabel),[current.label,current.label]);
  assert.equal(view(removed,{...staff,email:'other@gsps.edu.sg'}).absenceCalendar,undefined);
  assert.equal(apply({absenceEntry:{id:removed.absenceCalendar[0].id,cancel:true}},removed,staff,starts)
    .absenceCalendar.length,1);
});

test('future recess plans are administrative, scoped by date and do not publish',()=>{
  const saved=apply({recess},{},admin,starts);
  assert.deepEqual(saved.recess,recess);
  assert.equal(saved.published,undefined);
  assert.deepEqual(saved.days,{});
});

import { reviewAbsence, reportSubmitter } from '../public/suite-absence-calendar.js';
import { reporter } from '../public/roster-reports.js';
const prior = { id:'previous',email:staff.email,date,periods:[1,4],typeId:'late' };
const incoming = { alias:'staff',date,periods:[2,4],typeId:'late' };

test('overlap review proposes sorted union for the same record only and detects exact duplicates',()=>{
  const rows=[prior,{...prior,id:'private',email:'other@gsps.edu.sg'}];
  const plan=reviewAbsence(rows,incoming,starts);
  assert.deepEqual(plan.conflicts,[prior]);
  assert.deepEqual(plan.merge,{...incoming,id:prior.id,periods:[1,2,4]});
  assert.deepEqual(prior.periods,[1,4]);
  const duplicate=reviewAbsence(rows,{...incoming,periods:[4,1]},starts);
  assert.equal(duplicate.duplicate,true);
  assert.equal(duplicate.merge,undefined);
  assert.equal(reviewAbsence(rows,{...incoming,periods:[2]},starts).conflicts.length,0);
});

test('an overlap is the same report only for matching effective relief and trimmed reason detail',()=>{
  for(const [original,extension] of [
    [prior,incoming],
    [{id:'old',date,email:staff.email,start:'07:20',end:'08:10'},
      {date,alias:'staff',start:'08:00',end:'09:00'}],
  ]){
    const same=original.periods ? {...extension,periods:original.periods} :
      {...extension,start:original.start,end:original.end};
    for(const [saved,requested] of [
      [{reliefRequired:false},{}], [{},{reliefRequired:false}],
      [{otherReason:'Meeting'},{otherReason:'Workshop'}], [{otherReason:'Meeting'},{}],
    ]){
      const row={...original,...saved};
      for(const input of [same,extension]){
        const review=reviewAbsence([row],{...input,...requested},starts);
        assert.deepEqual(review.conflicts,[row]);
        assert.equal(review.merge,undefined);
        assert.ok(!review.duplicate);
      }
    }
    assert.ok(reviewAbsence([original],{...same,reliefRequired:true,otherReason:' '},starts).duplicate);
    const details={reliefRequired:false,otherReason:'Workshop'};
    const review=reviewAbsence([{...original,...details}],{...extension,...details,otherReason:' Workshop '},starts);
    assert.equal(review.merge.id,original.id);
    assert.equal(review.merge.reliefRequired,undefined);
    assert.equal(review.merge.otherReason,undefined);
  }
});

test('mismatched types, multiple records and ranges cannot silently merge',()=>{
  const many=reviewAbsence([prior,{...prior,id:'later',periods:[2]}],incoming,starts);
  assert.equal(many.conflicts.length,2);
  assert.equal(many.merge,undefined);
  for(const command of [{...incoming,until:'2027-01-07'},{...incoming,typeId:'leave'}])
    assert.equal(reviewAbsence([prior],command,starts).merge,undefined);
  const timed={id:'old',date,email:staff.email,start:'07:20',end:'08:10'};
  const change={date,alias:'staff',start:'08:00',end:'09:00'};
  assert.deepEqual(reviewAbsence([timed],change,starts).merge,{...change,start:'07:20',id:'old'});
});

test('retry reuses the same receipt after an ambiguous save, refuses replacement and accepts definitive denials',async()=>{
  const ctx={revision:0,user:staff,data:{absenceCalendar:[prior]},status(){}};
  const requests=[];
  const send=reporter(ctx,async(_,body)=>{
    requests.push(body);
    if(requests.length===1) throw Object.assign(Error('Unknown'),{status:503});
    if(requests.length===3) throw Object.assign(Error('Conflict'),{status:409});
    return {applied:1,revision:1,rows:[prior]};
  });
  const submit=reportSubmitter({save:({absenceEntry})=>send(absenceEntry)});
  await assert.rejects(submit.save(incoming),/unconfirmed/);
  assert.equal(submit.pending(),true);
  await assert.rejects(submit.save({...incoming,periods:[0]}),/same report/);
  await submit.retry();
  assert.equal(requests.length,2);
  assert.equal(requests[0].requestId,requests[1].requestId);
  assert.equal(submit.pending(),false);
  await assert.rejects(submit.save(incoming),/Conflict/);
  assert.equal(submit.pending(),false);
});
