import test from 'node:test';
import assert from 'node:assert/strict';
import {teachingGroupSource} from '../server/roster-teaching-groups.mjs';
import {defaultSchool,date,duty,colleague} from './roster-default-school.mjs';

function publication() {
  return {subjects:[{id:'tl',short:'TL'},{id:'cl',short:'CL'}],ip:{rows:[
    {id:'form',classId:'1A',level:'P1',name:'1A'},
    {id:'a',level:'P2',name:'Language 10',teachers:{tl:['private']} },
    {id:'b',level:'P2',name:'Language 2',subjectId:'cl'},
    {id:'c',level:'P1',name:'Language 3'},
    {id:'d',level:'P2',name:'Mixed',teachers:{cl:[],tl:[]}},
  ],assignments:[{rowId:'c',subjectId:'tl',teacherId:'private'}]}};
}

test('Deploy rows retain level order without teacher details or inferred class mappings',()=>{
  const plan=publication();
  const {groups}=teachingGroupSource(plan,'edition:9');
  assert.deepEqual(groups,[
    {id:'c',name:'Language 3',subject:'TL'},
    {id:'b',name:'Language 2',subject:'CL'},
    {id:'a',name:'Language 10',subject:'TL'},
    {id:'d',name:'Mixed',subject:''},
  ]);
  for(const row of [null,{...plan.ip.rows[1]},{id:'private',name:'name@example.org'}]){
    const bad=structuredClone(plan);
    bad.ip.rows.push(row);
    assert.equal(teachingGroupSource(bad,'edition:10'),undefined);
  }
});

function fixture(t) {
  const f=defaultSchool(t);
  Object.assign(f.plan,publication());
  f.deploy();
  const {groups,edition}=f.state().quotaInputs.teachingGroupSource;
  const policy={...f.read().days[date].policy,teachingGroupEdition:edition,teachingGroups:groups,
    teachingGroupOverrides:[{groupId:'c',reliefRequired:true}]};
  return {...f,policy};
}
for (const scope of ['defaults','date']) test('Only a reviewed current catalogue can update '+scope,t=>{
  const f=fixture(t);
  function save(policy,user) {
    const ctx=f.state(user);
    if (scope==='defaults') return f.send({policy},ctx);
    ctx.data.days[date].policy=policy;
    return f.send(ctx.data,ctx);
  }
  assert.throws(()=>save(f.policy,duty));
  const forged=structuredClone(f.policy);
  forged.teachingGroups[0].subject='CL';
  assert.throws(()=>save(forged),{status:409});
  f.deploy();
  assert.throws(()=>save(f.policy),{status:409});
  f.policy.teachingGroupEdition=f.state().quotaInputs.revision;
  save(f.policy);
  const before=f.read();
  assert.deepEqual((scope==='defaults' ? before : before.days[date]).policy,f.policy);
  const staff=f.state(colleague);
  assert.equal(staff.quotaInputs?.teachingGroupSource,undefined);
  assert.equal(staff.data.policy?.teachingGroups,undefined);
  assert.equal(staff.data.policy?.teachingGroupOverrides,undefined);
  assert.equal(staff.data.days?.[date],undefined);
  f.plan.ip.rows[1].name='Renamed';
  f.deploy();
  const changed=structuredClone(f.policy);
  changed.teachingGroupOverrides[0].reliefRequired=false;
  assert.throws(()=>save(changed),{status:409});
  assert.deepEqual(f.read(),before);
});
