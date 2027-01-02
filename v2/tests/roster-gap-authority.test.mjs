import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSchool, date, provider, absent, admin, duty, colleague } from './roster-default-school.mjs';
import { writeRoster } from '../server/suite-roster-storage.mjs';
import { calculateQuotas } from '../public/roster-quota.js';
import { quotaPreview } from '../public/suite-quota.js';
import { inspectCapacity, schedule, withReliefExclusions } from '../public/suite-roster-policy.js';
import { updateChoice } from '../public/roster-tools.js';

const staff=day=>day.staff.find(p=>p.id===provider);
const dutyRows=(f,key=date)=>schedule(f.read().days[key]).assignments.map(a=>[a.staffId,a.period,a.origin]);
const periods=Array.from({length:13},(_,p)=>p);
const weekdays=[date,'2027-01-05','2027-01-06','2027-01-07','2027-01-08'];

// Retained data from earlier versions is an input fixture. Do not revive the old
// control or pretend the new client can save a regular period restriction.
function retained(f,values) {
  const saved=f.read();
  Object.assign(staff(saved.days[date]),values);
  writeRoster(f.sql,saved);
  return staff(f.read().days[date]);
}

function choices(ctx,key=date,axis=periods) {
  const day=withReliefExclusions(ctx.data.days[key],{
    blocked:new Set(ctx.reliefExclusions),datedOnly:new Set(ctx.datedReliefOnly),
    defaults:ctx.reliefDefaults?.[key],
  });
  return inspectCapacity(schedule(day),day.policy,axis).periods
    .filter(row=>row.green.includes(provider)).map(row=>row.period);
}

for (const [name,history,stapler] of [
  ['regular baseline',{},false],
  ['old OFF on baseline',{available:'',approvedFor:date},false],
  ['old P0 only on baseline',{available:'0',approvedFor:date},false],
  ['old OFF after Apply',{available:'',approvedFor:date},true],
  ['old manual P4 after Apply',{available:'4'},true],
]) test(name+' leaves P0 through P12 open except actual P3 teaching',t=>{
  const f=defaultSchool(t,{stapler});
  const before=retained(f,history);
  const expected=periods.filter(p=>p!==3);
  assert.deepEqual(choices(f.state()),expected);
  assert.deepEqual(choices(f.state(duty)),expected);
  f.allocate();
  assert.deepEqual(dutyRows(f),[[provider,2,'automatic']]);
  assert.deepEqual(staff(f.read().days[date]),before);
  f.publish();
  assert.deepEqual(staff(f.read().days[date]),before);
});

for (const [name,options,history,expected] of [
  ['old OFF and an open P2',{}, {available:'',approvedFor:date}, true],
  ['old P9 only and an open P2',{stapler:true}, {available:'9'}, true],
  ['old all day but actually busy',{busy:2},{available:'0-16'},false],
  ['old all day but outside source',{listed:false},{available:'0-16'},false],
  ['old all day but actually busy on applied day',{stapler:true,busy:2},{available:'0-16'},false],
]) test('Sunday scheduled draft with '+name,t=>{
  const f=defaultSchool(t,options);
  const before=retained(f,history);
  assert.equal(f.wake(),true);
  assert.deepEqual(dutyRows(f),expected?[[provider,2,'automatic']]:[]);
  assert.deepEqual(staff(f.read().days[date]),before);
  assert.equal(f.wake(),false);
});

for(const employment of ['SRE','FAJT']) test(employment+' permits P1 through P12 and excludes P0 and the late session',t=>{
  const f=defaultSchool(t,{employment,busy:null,required:12});
  assert.equal(f.state().periodStarts[13],'13:30');
  assert.deepEqual(choices(f.state(),date,[...periods,13,14,15,16]),periods.slice(1));
  f.allocate();
  assert.deepEqual(dutyRows(f),[[provider,12,'automatic']]);
});

for(const employment of ['SRE','FAJT']) test(employment+' ignores old hours that offer only excluded periods',t=>{
  const f=defaultSchool(t,{employment,busy:null,required:12});
  const before=retained(f,{available:'0,13-16',approvedFor:date});
  const eligible=choices(f.state(),date,[0,12,13,14,15,16]);
  f.wake();
  assert.deepEqual(dutyRows(f),[[provider,12,'automatic']]);
  assert.deepEqual(eligible,[12]);
  assert.deepEqual(staff(f.read().days[date]),before);
});

function addWeek(f) {
  for(const key of weekdays.slice(1)) {
    f.send({deployRevision:f.state().quotaInputs.revision,importBaseline:{
      date:key,week:'single',maxPeriod:16,staffIds:[absent,provider],lessons:[
        {id:'english',periods:'2',teachers:[absent],subject:'EL',className:'1A'},
        {id:'busy',periods:'3',teachers:[provider],subject:'EL',className:'1B'},
      ],
    }});
    const ctx=f.state(), inputs=ctx.quotaInputs;
    const {day}=quotaPreview(calculateQuotas(inputs),ctx.data.days[key],inputs.weeklyGivenByDate);
    ctx.data.days[key]=day;
    f.send(ctx.data,ctx,{quotaReview:{edition:inputs.revision,revision:ctx.revision,date:key}});
  }
  f.edit((_,data)=>{
    for(const key of weekdays.slice(1)) data.days[key].absences=[{id:'away',staff:absent,periods:'2'}];
  });
}

test('4/5 reduces the weekly allowance but does not disable a weekday',t=>{
  const f=defaultSchool(t,{employment:'4/5'});
  addWeek(f);
  const ctx=f.state(), staffRows=calculateQuotas(ctx.quotaInputs);
  const reduced=staffRows.find(row=>row.id===provider);
  assert.ok(reduced.quota>0 && reduced.quota<staffRows.find(row=>row.id===absent).quota);
  for(const key of weekdays) {
    assert.deepEqual(choices(ctx,key,[2,3]),[2],key);
    assert.equal(f.wake(key,'06:29'),true,key);
    assert.deepEqual(dutyRows(f,key),[[provider,2,'automatic']],key);
  }
});

test('Five baseline lessons plus only one relief fit a six period tier cap',t=>{
  const f=defaultSchool(t,{busy:'1-5',required:7});
  f.edit(day=>{
    day.policy.layers.find(layer=>layer.groups.includes('EO')).maxTotal=6;
    day.lessons.push({id:'second',className:'1A',subject:'Art',teachers:[absent],periods:'9'});
    day.absences[0].periods='7,9';
  });
  assert.deepEqual(choices(f.state(),date,[7,9]),[7,9]);
  f.allocate();
  const duties=dutyRows(f);
  assert.equal(duties.length,1);
  assert.equal(duties[0][0],provider);
  const open=duties[0][1]===7?9:7;
  assert.equal(f.capacity(admin,open).exclusions['daily-total'],1);
  assert.deepEqual(f.capacity(admin,open).green,[]);
  assert.equal(f.wake(),true);
  assert.deepEqual(dutyRows(f),duties);
});

test('Ad hoc activation for P2 on Monday and Friday never carries to another period or weekday',t=>{
  const f=defaultSchool(t);
  addWeek(f);
  const guest='temporary';
  f.sql.exec('INSERT INTO contact_profiles VALUES(?,?)',guest,JSON.stringify({
    directoryName:'Temporary teacher',email:'temporary@gsps.edu.sg',directoryStatus:'Active',
  }));
  f.edit((_,data)=>{
    for(const [index,key] of weekdays.entries()) {
      const day=data.days[key];
      staff(day).quota='0';
      // Absent row, activation for a different period, and no activation.
      if(index!==1) day.staff.push({id:guest,name:'Temporary teacher',group:'Daily ad hoc',
        baseline:false,available:['2',null,'1','','2'][index],quota:''});
    }
  });
  assert.ok(!f.capacity(admin,1).green.includes(guest));
  assert.deepEqual(f.capacity(admin,2).green,[guest]);
  assert.ok(!f.capacity(admin,3).green.includes(guest));
  for(const [index,key] of weekdays.entries()) {
    assert.equal(f.wake(key,'06:29'),true,key);
    assert.deepEqual(dutyRows(f,key),index===0||index===4 ? [[guest,2,'automatic']] : [],key);
  }
});

test('Old positive hours cannot override a reported absence in a free block',t=>{
  const f=defaultSchool(t);
  const before=retained(f,{available:'2',approvedFor:date});
  assert.deepEqual(f.report().rows[0].periods,[2]);
  assert.deepEqual(f.capacity().green,[]);
  f.allocate();
  assert.deepEqual(dutyRows(f),[]);
  f.wake();
  assert.deepEqual(dutyRows(f),[]);
  assert.deepEqual(staff(f.read().days[date]),before);
});

for(const [name,deny] of [
  ['zero opening R',f=>f.edit(day=>{staff(day).quota='0';})],
  ['unknown opening R',f=>f.edit(day=>{staff(day).quota='';})],
  ['missing published link',f=>{f.plan.teachers[1].staffId='unlinked';f.deploy();}],
  ['missing Contacts link',f=>f.sql.exec('DELETE FROM contact_profiles WHERE staff=?',provider)],
  ['no dated source',f=>f.sql.exec('DELETE FROM roster_baselines')],
  ['current employment restriction',f=>f.edit(day=>{day.policy.employmentRestrictedPeriods.EO=[2];})],
]) test('Old P2 cannot open a gap with '+name,t=>{
  const f=defaultSchool(t);
  retained(f,{available:'2',approvedFor:date});
  deny(f);
  const before=staff(f.read().days[date]);
  const capacity=f.capacity().green;
  assert.equal(f.wake(),true);
  const scheduled=dutyRows(f);
  f.allocate();
  assert.deepEqual({capacity,automatic:dutyRows(f),scheduled},{capacity:[],automatic:[],scheduled:[]});
  assert.deepEqual(staff(f.read().days[date]),before);
});

test('Historical OFF does not block a manual assignment in a verified gap',t=>{
  const f=defaultSchool(t);
  const before=retained(f,{available:'',approvedFor:date});
  f.edit(day=>updateChoice(day,schedule(day).demands[0].id,provider,'Same class','assign'));
  f.allocate();
  assert.deepEqual(dutyRows(f),[[provider,2,'manual']]);
  assert.deepEqual(staff(f.read().days[date]),before);
});

test('Historical P7 only does not suppress a P2 proposal. A pending or accepted arrangement reserves it',t=>{
  const f=defaultSchool(t);
  const before=retained(f,{available:'7'});
  const source=f.state({role:'user',email:'absent@gsps.edu.sg'});
  const [block]=source.exchange[date].blocks;
  assert.deepEqual(block.choices.map(p=>p.id),[provider]);
  f.send({lessonAction:{action:'ask',date,id:block.id,recipientId:provider}},source);
  const request=f.state(colleague).exchange[date].requests[0];
  assert.equal(request.status,'pending');
  assert.equal(f.capacity().exclusions['peer-reserved'],1);
  f.wake();
  assert.deepEqual(dutyRows(f),[]);
  f.send({lessonAction:{action:'accept',date,id:request.id}},f.state(colleague));
  f.allocate();
  assert.deepEqual(dutyRows(f),[[provider,2,'peer']]);
  assert.deepEqual(staff(f.read().days[date]),before);
});

for(const required of [0,12]) test('The available EO can receive an actual P'+required+' relief duty',t=>{
  const f=defaultSchool(t,{required});
  assert.deepEqual(f.capacity().green,[provider]);
  f.allocate();
  assert.deepEqual(dutyRows(f),[[provider,required,'automatic']]);
});

for(const busy of [2,3]) test('Only Apply changes the live P2 gap when moving a P'+busy+' lesson',t=>{
  const f=defaultSchool(t,{busy});
  const revision=f.state().revision;
  const call=body=>f.suite.run('roster','stapler',admin,{
    expectedActor:admin.email,expectedRole:admin.role,date,revision,...body,
  });
  const start=call({action:'acquire',version:0,copyLessons:true});
  const guard=({version})=>({version,token:start.token});
  const lessons=start.lessons.map(row=>row.className==='1B' ? {...row,periods:busy===2?'3':'2'} : row);
  const saved=call({action:'save',...guard(start),lessons});
  const confirmed=call({action:'confirm',...guard(saved)});
  assert.deepEqual(f.capacity().green,busy===2?[]:[provider]);
  f.send({applyStapler:{date,revision,...guard(confirmed),reviewedStarts:confirmed.schoolPeriodStarts}});
  assert.deepEqual(f.capacity().green,busy===2?[provider]:[]);
  f.allocate();
  assert.deepEqual(dutyRows(f),busy===2?[[provider,2,'automatic']]:[]);
});
