import test from 'node:test';
import assert from 'node:assert/strict';
import model from '../../shared/roster-stapler.js';
import {defaultPeriodStarts} from '../server/wa-roster.mjs';
import {toClassic,importClassic} from '../public/classic-plan.js';
import {classicWorkload} from '../public/classic-workload.js';

const date='2099-01-05', schoolPeriodStarts=Object.values(defaultPeriodStarts);
const lesson={id:'team',className:'4A',subject:'NUM',periods:'1-2',teachers:['T0','T1'],venue:'Hall'};
const lessons=[lesson,{...lesson,id:'training',teachers:['T0'],subject:'TTT',periods:'3-4'}];
const week={date,week:'odd',categories:[['NUM','teaching'],['PD','other']],staff:[
  {alias:'T0',cap:12,basis:'total',otherDays:11,remaining:[['PD',2]],baseline:13},
  {alias:'T1',cap:8,basis:'teaching',otherDays:6,baseline:8},
]};
const state={date,version:2,schoolPeriodStarts,staff:[{id:'T0',name:'Alex'},{id:'T1',name:'Kim'}],
  canApply:true,initialised:true,parity:'odd',weeklyLoad:week,lessons,startLessons:lessons};
const check=(data=state,plan=toClassic(data,model))=>classicWorkload(data,plan,model);

test('Classic uses the reviewed V2 weekly caps for the edited day, including co-teaching and reserved PD',()=>{
  const plan=toClassic(state,model), before=structuredClone({plan,state});
  const result=check(state,plan);
  assert.deepEqual(result.workloadWarnings,[{name:'Alex',code:'weekly-cap-exceeded',weeklyTotal:13,periodCap:12}]);
  assert.match(result.workloadStatus,/Odd week .*1 above cap/);
  assert.deepEqual({plan,state},before);
  const tileId=plan.tiles.find(t=>t.teacherId==='T0' && t.period===1).id;
  const pit=model.apply(plan,{type:'pit',tileId});
  assert.deepEqual(check(state,pit).workloadWarnings,[]);
  assert.match(check(state,pit).workloadStatus,/0 above cap/);
  const moved=model.apply(plan,{type:'move',tileId,teacherId:'T1',period:5});
  assert.deepEqual(check(state,moved).workloadWarnings,[{name:'Kim',code:'weekly-cap-exceeded',weeklyTotal:9,periodCap:8}]);
  const extra=model.apply(plan,{type:'addTile',tile:{subject:'PD',teacherId:'T0',classIds:[],period:6}});
  assert.equal(check(state,extra).workloadWarnings[0].weeklyTotal,14);
  assert.deepEqual(check(state,plan),result);
  assert.doesNotMatch(JSON.stringify(plan),/weeklyLoad|weeklyTotal|otherDays|remaining|periodCap/);
});

test('Classic follows linked relief and pending imports without counting relief as ordinary teaching',()=>{
  const cover={...lesson,id:'cover',periods:'7',teachers:['T1'],coverFor:['T0'],coverRefs:[{period:7}]};
  const regular={...lesson,id:'new',teachers:['T1'],periods:'8'};
  const imported=importClassic(state,model,[...lessons,cover,regular]);
  assert.deepEqual(check(state,imported).workloadWarnings.map(w=>[w.name,w.weeklyTotal]),[['Alex',13],['Kim',9]]);
  const invalid=model.apply(imported,{type:'move',tileId:'block:cover:0',period:10});
  assert.deepEqual(check(state,invalid).workloadWarnings,[]);
  assert.match(check(state,invalid).workloadStatus,/unavailable/);
});

test('A missing teacher calculation or unknown activity is shown as unverified, never free',()=>{
  const plan=toClassic(state,model);
  const edit=model.apply(plan,{type:'edit',tileId:plan.tiles[0].id,patch:{subject:'UNKNOWN'}});
  const missing={alias:'T1',reason:'Teacher missing from the imported week.'};
  const result=check({...state,weeklyLoad:{...week,staff:[week.staff[0],missing]}},edit);
  assert.equal(result.workloadWarnings.length,2);
  assert.match(result.workloadStatus,/2 unavailable/);
  assert.doesNotMatch(result.workloadStatus,/above cap/);
  const [first,second]=result.workloadWarnings;
  assert.equal(first.code,'weekly-cap-unverified');
  assert.equal(first.periodCap,12);
  assert.match(first.reason,/classification/);
  assert.deepEqual(second,{name:'Kim',code:'weekly-cap-unverified',reason:missing.reason});
  assert.match(check({...state,weeklyLoad:{date,reason:'All five dates required.'}}).workloadStatus,/All five dates/);
  assert.match(check({...state,weeklyLoad:{...week,staff:[]}}).workloadStatus,/No configured caps/);
  assert.match(check({...state,parity:'even',weeklyLoad:{...week,week:'even'}}).workloadStatus,/Even week/);
  assert.match(check({...state,parity:undefined,weeklyLoad:{...week,week:'single'}}).workloadStatus,/Single week/);
});

test('Classic clears workload advice on lost rights, stale evidence, ambiguous links or a different clock',()=>{
  const plan=toClassic(state,model);
  for (const patch of [{canApply:false},{canViewPast:true},{initialised:false},{viewMode:'confirmed'}])
    assert.deepEqual(check({...state,...patch},plan),{workloadWarnings:[],workloadStatus:''});
  const unavailable=(patch,draft=plan)=>{
    const result=check({...state,...patch},draft);
    assert.deepEqual(result.workloadWarnings,[]);
    assert.match(result.workloadStatus,/unavailable/);
    assert.doesNotMatch(JSON.stringify(result),/Alex|Kim|T0|T1/);
  };
  for (const evidence of [undefined,{...week,date:'2099-01-06'},{...week,week:'even'},
      {...week,staff:[...week.staff,week.staff[0]]},{...week,staff:[{...week.staff[0],alias:'other'}]}])
    unavailable({weeklyLoad:evidence});
  for (const patch of [{version:3},{schoolPeriodStarts:undefined},{starts:['06:59',...schoolPeriodStarts.slice(1)]},
      {staff:[{...state.staff[0],guest:true},state.staff[1]]}]) unavailable(patch);
  for (const change of [p=>p.teachers[0].name='Changed',p=>p.periods[0].endMinutes--,p=>p.endOfDayMinutes++]) {
    const draft=structuredClone(plan);
    change(draft);
    unavailable({},draft);
  }
});
