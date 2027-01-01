import test from 'node:test';
import assert from 'node:assert/strict';
import { selectedHours, validReportHours, reportClockComparison } from '../public/roster-report-hours.js';
import { defaultPeriodStarts } from '../server/wa-roster.mjs';
import { reporter } from '../public/roster-reports.js';

const starts={...defaultPeriodStarts,3:'08:45',4:'09:20',16:'23:50'};
const periods=[0,2,3,16];
const saved={periods,periodTimes:selectedHours(periods,defaultPeriodStarts)};

test('A changed end or start is visible without changing the periods or merging adjacent lessons',()=>{
  assert.deepEqual(reportClockComparison(saved,starts),[
    {period:0,recorded:'07:00 to 07:30',current:'07:00 to 07:30',changed:false},
    {period:2,recorded:'08:00 to 08:30',current:'08:00 to 08:45',changed:true},
    {period:3,recorded:'08:30 to 09:00',current:'08:45 to 09:20',changed:true},
    {period:16,recorded:'15:00 to 15:30',current:'23:50 to 24:00',changed:true},
  ]);
  assert.deepEqual(reportClockComparison(saved,starts,[3,5]).map(item=>item.period),[3]);
  assert.deepEqual(selectedHours([2,3,4],starts,saved),
    {2:'08:00 to 08:30',3:'08:30 to 09:00',4:'09:20 to 09:30'});
  assert.equal(validReportHours(saved),true);
  assert.deepEqual(reportClockComparison({periods:[3]},starts),
    [{period:3,recorded:'',current:'08:45 to 09:20',changed:false}]);
  assert.deepEqual(reportClockComparison(saved,undefined,[16]),
    [{period:16,recorded:'15:00 to 15:30',current:'',changed:false}]);
  assert.deepEqual(reportClockComparison({start:'07:10',end:'08:45'},starts),[]);
  assert.deepEqual(reportClockComparison({start:'',end:''},starts),[]);
});

test('Only explicit supported periods with complete reviewed Singapore intervals can carry evidence',()=>{
  const row={periods:[0,3,16]};
  assert.equal(validReportHours(row),true);
  assert.equal(validReportHours({...row,periodTimes:{3:'08:45 to 09:20'}}),true);
  const badHours=[{},[],null,'private',{17:'15:30 to 16:00'}, {1:'08:00 to 08:45'},
    {'03':'08:30 to 09:00'}, {3:'08:30 to 08:30'}, {3:'08:30 to 24:00'},
    {3:'08:30 to 08:10'}, {3:'08:30 to 09:00 to private'}, {3:'PRIVATE'},
    {3:' 08:30 to 09:00'}, {16:'23:50 to 24:20'}, {16:'15:00 to 17:00'}];
  for (const periodTimes of badHours) {
    assert.equal(validReportHours({...row,periodTimes}),false);
    assert.doesNotMatch(JSON.stringify(reportClockComparison({...row,periodTimes},starts)),/private/i);
  }
  assert.deepEqual(selectedHours([3,17],{3:'08:15'}),{});
  assert.deepEqual(selectedHours([3,4],starts,{periods:[3]}),{4:'09:20 to 09:30'});
});

test('An uncertain report retries the exact reviewed hours even after refreshing the timetable',async()=>{
  const ctx={revision:0,user:{role:'user',email:'teacher@gsps.edu.sg'},periodStarts:defaultPeriodStarts,
    data:{absenceCalendar:[]},status(){}};
  const calls=[];
  const send=reporter(ctx,async(action,request)=>{
    calls.push(structuredClone(request));
    if (calls.length===1) throw Object.assign(Error('Retry'),{status:429});
    return {rows:[],revision:1,applied:1};
  });
  const entry={alias:'teacher',date:'2099-01-05',periods:[2,3]};
  await assert.rejects(send(entry),{status:429});
  ctx.periodStarts=starts;
  assert.equal(await send(entry),1);
  assert.deepEqual(calls[0],calls[1]);
  assert.deepEqual(calls[0].reviewedHours,{2:'08:00 to 08:30',3:'08:30 to 09:00'});
  assert.equal(calls[0].absenceEntry.periodTimes,undefined);
});

test('An open form cannot silently use a later clock, but changes outside the selection do not block it',async()=>{
  const {reportSubmitter}=await import('../public/suite-absence-calendar.js');
  const writes=[];
  const ctx={periodStarts:{...defaultPeriodStarts},async save(input){writes.push(input);}};
  const submit=reportSubmitter(ctx);
  ctx.periodStarts[3]='08:45';
  const input={date:'2099-01-05',alias:'teacher',periods:[2]};
  await assert.rejects(submit.save(input),/bell times changed/);
  assert.equal(writes.length,0);
  assert.equal(submit.pending(),false);
  await submit.save({...input,periods:[4]});
  assert.equal(writes.length,1);
});
