import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyDay,schedule,includeWeeklyDuties } from '../public/suite-roster-policy.js';
import { manualRanks,warningText,loadText } from '../public/roster-manual-ranks.js';

function fixture() {
  const day=emptyDay('2099-01-05');
  day.staff=['away','Zulu','Able','already','blank','D','busy'].map(id=>({
    id,name:id,group:'EO',available:'0-12',quota:'2',
  }));
  day.staff[4].quota='';
  day.staff[5].group='Daily ad hoc';
  day.staff[5].quota='0';
  day.lessons=[
    {id:'lesson',className:'3C',subject:'Science',periods:'5-6',teachers:['away']},
    {id:'second',className:'2D',subject:'EL',periods:'5',teachers:['already']},
    {id:'third',className:'2E',subject:'Duty',periods:'5',teachers:['busy']},
  ];
  day.absences=[{staff:'away',id:'absent',periods:'5-6'}];
  return day;
}

test('available daily teacher, source order, unknown R, explicit Combine and genuine blocks stay distinct',()=>{
  const day=fixture();
  const state=schedule(day);
  const ranks=manualRanks(day,state,state.demands[0].id);
  assert.deepEqual(ranks.slice(0,4).map(r=>r.id),['D','Zulu','Able','blank']);
  assert.match(loadText(ranks[0].after,true),/^No R entitlement/);
  assert.equal(warningText(ranks[3].after),'R unverified');
  const combine=ranks.find(r=>r.id==='already');
  assert.equal(combine.combine,true);
  assert.equal(combine.after.remaining,2);
  assert.equal(combine.after.total,1);
  assert.equal(combine.after.charged,0);
  assert.deepEqual(ranks.filter(r=>r.unavailable).map(r=>r.id),['away','busy']);
});

test('replacement restores the old charge, reserves later published work once and keeps the signed balance',()=>{
  const day=fixture();
  const [first,second]=schedule(day).demands;
  Object.assign(day.staff[1],{quota:'0',actualWeeklyOccupied:18,actualWeeklyCap:20});
  day.assignments=[first,second].map(d=>({demandId:d.id,staffId:'Zulu',origin:'smc'}));
  const state=schedule(day);
  includeWeeklyDuties(day,state,date=>date==='2099-01-06'?{Zulu:2}:{});
  const ranks=manualRanks(day,state,first.id);
  const teacher=ranks.find(r=>r.id==='Zulu');
  assert.equal(teacher.before.remaining,-1);
  assert.equal(teacher.after.remaining,-2);
  assert.equal(teacher.after.relief,2);
  assert.match(warningText(teacher.after),/R -2 below zero.*Weekly workload 22 exceeds 20/);
  assert.equal(day.staff[1].actualWeeklyOccupied,18);
  assert.equal(teacher.unavailable,false);
});

test('manual choice flags all three load limits and respects actual breaks and other bookings',()=>{
  const day=fixture();
  day.policy.layers[2].maxRelief=1;
  day.lessons.push({id:'regular',className:'2B',subject:'EL',periods:'0-4,7-9',teachers:['Zulu']});
  const [first,second]=schedule(day).demands;
  day.assignments=[{demandId:second.id,staffId:'Zulu',origin:'smc'}];
  const rank=id=>manualRanks(day,schedule(day),first.id).find(r=>r.id===id);
  assert.match(warningText(rank('Zulu').after),/Daily total 10 exceeds 8.*Daily relief 2 exceeds 1.*Consecutive periods 10 exceeds 5/);
  day.policy.consecutiveBreakSubjects=['EL'];
  assert.equal(rank('Zulu').after.consecutive,2);
  day.peerReservations=[{staffId:'Able',periods:[5],status:'pending'}];
  assert.equal(rank('Able').unavailable,true);
  assert.equal(rank('Able').combine,false);
});
