import test from 'node:test';
import assert from 'node:assert/strict';
import { school } from './staff-baseline-school.mjs';
import { monday,user } from './roster-personal-fixture.mjs';
import { readRoster,writeRoster } from '../server/suite-roster-storage.mjs';
import { display } from '../public/suite-roster-policy.js';

const admin={email:'admin@gsps.edu.sg',role:'admin'},officer={role:'user',email:'otherstaff@gsps.edu.sg'};
function fixture(t) {
  const f=school(t,{meeting:true});
  const power={role:'power',email:'power@gsps.edu.sg'};
  f.sql.exec("INSERT INTO module_members VALUES('roster',?,'power')",power.email);
  function update(fn) {
    const data=readRoster(f.sql),day=data.days[monday];
    data.onDuty={[monday]:[officer.email]};
    fn(day,data);
    writeRoster(f.sql,data);
  }
  function compare(date=monday){
    const responses=[user,admin,officer,power].map(who=>
      f.suite.run('roster','timetable',who,{date,meeting:true,expectedActor:who.email}));
    const first=responses[0];
    for (const result of responses) assert.deepEqual(result,first);
    assert.doesNotMatch(JSON.stringify(first),/Private|@|secret|quota|absence|reason|assignment|pending|email|Unapplied|ReaderPrivate|review note/i);
    return first;
  }
  return {...f,compare,update};
}
test('same dated meeting status for staff, admin and duty team with blank R and working periods',t=>{
  const {compare,update,get}=fixture(t);
  update((day,data)=>{
    day.absences[0].periods='1,6';
    day.assignments=[{staffId:day.staff[2].id,demandId:display(day)[0].id,origin:'manual'}];
    day.staff[2].available='1-4,8';
    data.absenceCalendar=[{date:monday,id:'away',typeId:'regular',email:officer.email,
      reportedStaffId:day.staff[1].id,periods:[5],generalNote:'review note'}];
  });
  const r=compare(),[a,b,c]=r.day.staff.map(s=>r.meeting[s.id]);
  assert.deepEqual(a.busy,[6]);
  assert.deepEqual(a.free,[]);
  assert.deepEqual(b.busy,[5]);
  assert.deepEqual(b.free,[]);
  assert.deepEqual(c.free,[]);
  assert.deepEqual(c.busy,[]);
  assert.equal(get().meeting,undefined);
  assert.equal(compare('2027-01-11').day.lessons[0].subject,'Art');
  assert.equal(compare('2027-01-02').day,null);
});

test('historical hours and zero R neither confirm attendance nor block meetings',t=>{
  const {compare,update}=fixture(t);
  update(day=>{
    day.staff[0].available='0-16';
    day.staff[0].quota='0';
    day.staff[1].approvedFor=monday;
  });
  const r=compare(),[a,b,c]=r.day.staff.map(s=>r.meeting[s.id]);
  assert.deepEqual(a.free,[]);
  assert.deepEqual(b,{free:[],busy:[]});
  assert.deepEqual(c,{free:[],busy:[]});
});
test('only the released duty blocks a meeting as drafts change, are withheld and released',t=>{
  const {compare,update}=fixture(t);
  update((day,data)=>{
    for (const p of day.staff) p.available='0-16';
    day.assignments=[{staffId:day.staff[1].id,demandId:display(day)[0].id,origin:'manual'}];
    data.visibility[monday]=true;
    data.published[monday]=[{coverStaffId:day.staff[2].id,period:1,reason:'secret'}];
  });
  const r=compare(),[a,b,c]=r.day.staff.map(s=>r.meeting[s.id]);
  assert.ok(!b.busy.includes(1) && c.busy.includes(1));
  update((day,data)=>{data.visibility[monday]=false;});
  const hidden=compare();
  assert.ok(hidden.day.staff.every(p=>!hidden.meeting[p.id].busy.includes(1)));
  update((day,data)=>{
    data.published[monday]=[{coverStaffId:day.staff[1].id,period:1}];
  });
  assert.deepEqual(compare(),hidden);
  update((day,data)=>{data.visibility[monday]=true;});
  const released=compare();
  assert.deepEqual(released.meeting[released.day.staff[1].id].busy,[1]);
  assert.deepEqual(released.meeting[released.day.staff[2].id].busy,[]);
  for (const state of [a,b,c]) assert.ok(!state.busy.includes(4) && !state.free.includes(4));
});
test('a pending colleague reservation and its withdrawal are invisible to the meeting view',async t=>{
  const {sql,compare,update}=fixture(t);
  const {exchangeAction,exchangeView}=await import('../server/roster-exchange.mjs');
  const {defaultPeriodStarts:starts}=await import('../server/wa-roster.mjs');
  const now=Date.parse(monday+'T05:59:00+08:00');
  t.mock.method(Date,'now',()=>now);
  update(day=>{
    for(const p of day.staff) Object.assign(p,{available:'0-16',quota:'6'});
  });
  const data=readRoster(sql);
  const contacts=data.days[monday].staff.map(({id},i)=>({id,email:[user.email,officer.email,'empty@gsps.edu.sg'][i]}));
  // A pending request must still identify an eligible colleague in Deploy.
  const teachers=data.days[monday].staff.map((p,i)=>({id:'deploy'+i,staffId:p.id,status:'Deploy',ttbName:p.name}));
  sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify({teachers}));
  const [asker,,recipient]=contacts;
  const id=exchangeView(data,contacts,asker,starts,now)[monday].blocks[0].id;
  const prior=compare();
  const asked=exchangeAction(data,contacts,asker,{date:monday,id,action:'ask',recipientId:recipient.id},starts,now);
  delete asked.days[monday].peerReservations;
  writeRoster(sql,asked);
  function third(){
    const r=compare();
    return r.meeting[r.day.staff[2].id];
  }
  assert.deepEqual(compare(),prior);
  assert.deepEqual(third().busy,[]);
  const request=asked.exchange.requests[0];
  const withdrawn=exchangeAction(asked,contacts,asker,{date:monday,id:request.id,action:'withdraw'},starts,now+1);
  writeRoster(sql,withdrawn);
  assert.deepEqual(compare(),prior);
  assert.deepEqual(third(),{busy:[],free:[]});
});
