import test from 'node:test';
import assert from 'node:assert/strict';
import { quotaFixture,monday,tuesday,admin,owner } from './roster-quota-fixture.mjs';
import { writeRoster } from '../server/suite-roster-storage.mjs';
import { emptyDay,snapshot } from '../public/suite-roster-policy.js';
import { copyPreview } from '../public/suite-roster-copy.js';
import { defaultPeriodStarts } from '../server/wa-roster.mjs';

function scenario(t,n=2) {
  const f=quotaFixture();
  t.after(f.close);
  const day=f.data.days[monday]=emptyDay(monday);
  for (let i=0;i<n;i++) {
    const name='Private marker'+i,id='contact'+i;
    if (i>1) f.plan.teachers.push({id:'deploy'+i,staffId:id,ttbName:name,status:'Deploy'});
    day.staff.push({name,id,group:'EO',available:'',baseline:true,quota:i<37?'4':'0'});
  }
  if(n>2) f.deploy();
  day.lessons=[{id:'one',className:'1T',subject:'Math',teachers:['contact1'],periods:'3'}];
  f.data.days[tuesday]=structuredClone({...day,date:tuesday});
  f.data.onDuty={[monday]:[owner.email]};
  const seed=()=>writeRoster(f.sql,f.data);
  seed();
  const row=(i,approved)=>({id:day.staff[i].id,name:day.staff[i].name,group:'EO',approved});
  const command={date:monday,edition:n>2?'edition:2':'edition:1',revision:0,
    bells:Array.from({length:17},(_,p)=>defaultPeriodStarts[p]),confirmed:true,updates:[row(0,'1-2,4')]};
  const save=(change={},user=admin,extra={})=>f.suite.run('roster','save',user,{
    revision:0,expectedActor:user.email,expectedRole:user.role,data:{workingPeriods:{...command,...change},...extra},
  });
  return {...f,day,seed,row,save};
}

test('96 dated staff keep 37 positive and 59 zero R, individual exceptions, other dates and aSc order',t=>{
  const {day,data,seed,row,save}=scenario(t,96);
  day.staff[3].available='6';
  seed();
  const updates=day.staff.flatMap((p,i)=>i===3 || i===7?[]:[row(i,i===1?'NONE':i===4?'0':'1-3,5')]).reverse();
  const result=save({updates});
  const actual=result.data.days[monday];
  const expected=structuredClone(day.staff);
  for(const [i,p] of expected.entries()) if(i!==3 && i!==7) {
    p.available=i===1?'':i===4?'0':'1,2,3,5';
    p.approvedFor=monday;
  }
  assert.deepEqual(actual.staff,expected);
  assert.deepEqual(result.data.days[tuesday].staff,data.days[tuesday].staff);
  assert.deepEqual(snapshot(actual).staff[1].available,[]);
  assert.equal(result.revision,1);
  const copied=copyPreview({days:{[monday]:actual}},emptyDay(tuesday),monday).day;
  assert.equal(copied.staff[0].available,'');
  assert.equal(copied.staff[1].approvedFor,undefined);
  assert.equal(copied.staff[3].available,'6');
  assert.throws(()=>save(),/Refresh/);
});

test('only the officer for this date or admin can submit a fresh separate confirmation',t=>{
  const {save,row,suite}=scenario(t);
  assert.throws(()=>save({},owner,{days:{}}),/separately/);
  assert.throws(()=>save({date:tuesday},owner),/duty officer/);
  assert.throws(()=>save({confirmed:false}),/Confirm/);
  assert.throws(()=>save({bells:[]}),/bell/);
  assert.throws(()=>save({revision:1}),/revision/);
  assert.throws(()=>save({edition:'edition:3'}),/Deploy/);
  assert.throws(()=>save({updates:[{...row(0,'1'),quota:'34'}]}),/columns/);
  assert.equal(suite.run('roster','state',admin).revision,0);
  const result=save({},owner);
  assert.equal(result.data.days[monday].staff[0].available,'1,2,4');
  assert.equal(result.data.days[monday].staff[0].quota,'4');
});

test('invalid rows reject the entire change. No names as keys, new staff or automatic defaults',t=>{
  const {save,row,day,seed,suite,deploy}=scenario(t);
  for(const bad of ['','P1','17','3-2','1,1','2-3,3','000','0.5',null,0]) {
    assert.throws(()=>save({updates:[row(0,'2'),row(1,bad)]}),/period|P0/);
  }
  for(const mismatch of [{id:'other'},{name:'Someone'},{group:'BT'}])
    assert.throws(()=>save({updates:[row(0,'2'),{...row(1,'3'),...mismatch}]}),/match/);
  assert.throws(()=>save({updates:[row(0,'1'),row(0,'2')]}),/Duplicate/);
  for (const field of [{baseline:false},{active:false},{group:'Daily ad hoc'},{approvedFor:monday},{available:'0'}]) {
    const before=day.staff[0];
    day.staff[0]={...before,...field};
    seed();
    assert.throws(()=>save(),/match/);
    day.staff[0]=before;
  }
  for(const field of ['verified','schoolDay']) {
    day[field]=false;
    seed();
    assert.throws(()=>save(),/school day/);
    delete day[field];
  }
  seed();
  deploy();
  assert.throws(()=>save(),/Deploy/);
  assert.equal(suite.run('roster','state',admin).revision,0);
});
test('the current Deploy classification and Contacts status can stop an otherwise valid dated import',t=>{
  const {save,sql,plan,deploy,day,seed,row}=scenario(t);
  day.policy.employmentRestrictedPeriods.EO=[0,13];
  seed();
  assert.throws(()=>save({updates:[row(0,'0,1')]}),/restricted periods P0/);
  sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.contactsOverride.edition',1,'$.contactsOverride.status','Inactive') WHERE staff='contact0'");
  assert.throws(()=>save(),/match/);
  plan.teachers[0].mk=true;
  deploy();
  assert.throws(()=>save({edition:'edition:2'}),/match/);
  plan.teachers[0].mk=false;
  plan.teachers[1].staffId='contact0';
  deploy();
  assert.throws(()=>save({edition:'edition:3'}),/match/);
});

test('missing ID or date evidence cannot be replaced with lesson gaps',t=>{
  const {save,day,seed}=scenario(t);
  day.lessons[0].suspended=true;
  seed();
  assert.throws(()=>save(),/school day/);
  assert.throws(()=>save({date:'2099-02-01'}),/school day/);
});
