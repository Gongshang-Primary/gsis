import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultSchool,date,duty,provider,absent} from './roster-default-school.mjs';
import {writeRoster} from '../server/suite-roster-storage.mjs';
import {display,schedule} from '../public/suite-roster-policy.js';
import {subjectRules,defaultSubjectFamilies} from '../public/roster-subjects.js';
import {coverage} from '../public/roster-cover-summary.js';

const teachingGroups=[
  {id:'ruby',name:'Ruby',subject:'TL'},
  {id:'oak',name:'Oak',subject:'HTL'},
  {id:'elm',name:'Elm',subject:'ML'},
];
const config={teachingGroups,subjectFamilies:defaultSubjectFamilies(),
  teachingGroupOverrides:[{groupId:'ruby',reliefRequired:true},{groupId:'elm',familyId:'tamil'}]};

test('Use the exact compatible teaching group, then the family, without interpreting a class as a group',()=>{
  const decide=subjectRules(config);
  for (const subject of ['TL','HTL','FTL','ＴＬ (for Absent)']) assert.equal(decide({subject}).reliefRequired,false);
  for (const subject of ['CL','HCL','ML','FML','Art']) assert.equal(decide({subject}).reliefRequired,true);
  assert.equal(decide({subject:'TL',className:'3A · Ruby'}).reliefRequired,true);
  assert.equal(decide({subject:'MTL',className:'Oak'}).groupId,null);
  assert.equal(decide({subject:'MTL',className:'Oak',groupOnly:true}).reliefRequired,false);
  assert.equal(decide({subject:'HMTL',groupName:'ＯＡＫ'}).familyId,'tamil');
  assert.equal(decide({subject:'FMTL',groupName:'Oak'}).groupId,null);
  assert.equal(decide({subject:'ML',groupName:'Elm'}).reliefRequired,false);
  assert.equal(decide({subject:'MTL',groupName:'Oak',groupId:'missing'}).groupId,null);
  assert.equal(decide({subject:'MTL',groupIds:['oak','ruby']}).groupId,null);
  assert.equal(decide({subject:'MTL'}).key,'');
  assert.equal(decide({subject:'CL'}).key,decide({subject:'HCL'}).key);
  assert.equal(subjectRules({subjectFamilies:[]})({subject:'TL'}).reliefRequired,true);
});

test('Reject overlapping families and ambiguous exceptions',()=>{
  const invalid=structuredClone(config);
  invalid.subjectFamilies[1].subjects.push('  ｃｌ ');
  assert.throws(()=>subjectRules(invalid),/only one family/);
  assert.throws(()=>subjectRules({...config,subjectFamilies:[]}),/exceptions/);
  assert.throws(()=>subjectRules({...config,teachingGroupOverrides:[{groupId:'a'},{groupId:'a'}]}),/unique/);
  const duplicate=subjectRules({...config,teachingGroups:[...teachingGroups,{id:'another',name:'Oak',subject:'ML'}]});
  assert.equal(duplicate({subject:'MTL',groupName:'Oak'}).groupId,null);
  assert.equal(duplicate({subject:'MTL',groupId:'oak'}).reliefRequired,false);
});

function mixed(t,present,required,useRules=true) {
  const f=defaultSchool(t,{busy:9});
  const data=f.read(), day=data.days[date];
  day.lessons=day.lessons.filter(l=>l.teachers.includes(provider));
  day.lessons.push({id:'one',teachers:[absent],periods:'2',subject:'MTL',className:'3A · Ruby',venue:'Room'});
  function add(id,name,away) {
    day.staff.push({...day.staff[0],id,name:'Teacher '+id});
    day.lessons.push({id,teachers:[id],periods:'2',subject:'MTL',className:name,venue:'Room'});
    if (away) day.absences.push({id,staff:id,periods:'2'});
  }
  add('staffC','3B · Oak',!present);
  if (required===2) add('staffD','3D · Ruby',true);
  Object.assign(day.policy,{sharedCoverSubjects:['MTL']},useRules ? config : {subjectFamilies:[]});
  writeRoster(f.sql,data);
  return f;
}

for (const origin of ['automatic','manual']) for (const present of [false,true]) for(const required of [1,2])
  test('Saved '+origin+' duty for '+required+' required lesson(s), exempt teacher present '+present,t=>{
    const f=mixed(t,present,required);
    const state=schedule(f.read().days[date]);
    assert.equal(coverage(state).required,1);
    const d=state.demands.find(row=>row.absentStaffIds.includes(absent));
    assert.equal(d.absentStaffIds.length,required);
    if(origin==='automatic') f.allocate();
    else f.send({manualCell:{date,demandId:d.id,id:crypto.randomUUID(),action:'assign',staffId:provider}},f.state(duty));
    const saved=display(f.read().days[date]).filter(x=>x.coverStaffId===provider);
    assert.equal(saved.length,1);
    assert.equal(saved[0].className,d.classId);
    assert.doesNotMatch(saved[0].className,/Oak/);
  });

test('A prior shared duty keeps both classes after one becomes exempt',t=>{
  const f=mixed(t,false,1,false);
  const day=f.read().days[date];
  const d=schedule(day).demands[0];
  day.assignments=[{demandId:d.id,staffId:provider,origin:'manual',protected:true}];
  const before=display(day);
  assert.match(before[0].className,/Oak/);
  Object.assign(day.policy,config);
  assert.deepEqual(display(day),before);
});
for (const mode of ['auto','fill-only','scheduler']) test('Classless group and language exemptions leave R for other lessons · '+mode,t=>{
  const f=defaultSchool(t,{busy:9});
  const data=f.read(),day=data.days[date];
  day.lessons=day.lessons.filter(l=>l.teachers.includes(provider));
  day.absences=[{id:'report',staff:absent,periods:'1-5'}];
  for(const [n,subject,className,groupOnly] of [[1,'TL','3A'],[2,'MTL','Oak',true],[3,'MTL','3A · Ruby'],[4,'EL','3A'],[5,'PD','']])
    day.lessons.push({id:'source'+n,teachers:[absent],periods:String(n),subject,className,...(groupOnly && {groupOnly:true})});
  Object.assign(day.policy,config);
  data.policy=structuredClone(day.policy);
  writeRoster(f.sql,data);
  assert.deepEqual(display(day).map(row=>row.origin),['No relief','No relief','Unfilled','Unfilled']);
  if(mode==='scheduler') f.wake();
  else f.allocate(duty,mode);
  f.publish();
  assert.deepEqual(f.read().published[date].filter(d=>d.coverStaffId).map(d=>d.period),[3,4]);
});
