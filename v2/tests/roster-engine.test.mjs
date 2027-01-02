import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultPolicy, validatePolicy, runEngine, inspectCapacity, deriveDemands, blockKey } from '../public/suite-roster-engine.js';
import { display, emptyDay, run, schedule } from '../public/suite-roster-policy.js';

const date = '2099-05-18';
const periodRange = (n, first=1) => Array.from({length:n}, (_,i)=>first+i);
function person(staffId, { group='EO', quota=6, busy=[], available=periodRange(16), ...extra }={}) {
  return { staffId, active:true, eo:true, employment:group, available, occupied:busy.map(period=>({period,subject:'Math'})),
    hasBaseline:group!=='dailyAdhoc', dailyAdhoc:group==='dailyAdhoc', adhocEligible:group==='dailyAdhoc',
    weekly:{quality:'verified',remaining:quota}, ...extra };
}
const demand = (period, subject='Math') => ({ id:'d'+period, period, subject, lessonId:'L', classId:'1R', absentStaffIds:['away'] });
const snapshot = (staff, periods=[1], subject) => ({ schemaVersion:1, schoolId:'school', date, runId:'run', inputDigest:'fixture',
  observedAt:1, assignments:[], staff, demands:periods.map(p=>demand(p,subject)) });
const capacity = () => ({ ...defaultPolicy(),ranking:'capacity' });
function fixed(d, staffId, origin='manual') {
  return { id:'fixed:'+d.id,demandId:d.id,staffId,origin,period:d.period,subject:d.subject,lessonId:d.lessonId,classId:d.classId,blockKey:blockKey(d) };
}

test('AL01 and AL02 exhaust layers and spiral across different opportunities', ()=>{
  const workers = ['A','B','C','D'].map((id,i)=>person(id,{group:'FAJT',quota:i?2:8}));
  const s=snapshot([person('P',{group:'dailyAdhoc',available:[1]}),...workers,person('E')],periodRange(7));
  const result=runEngine(s,capacity());
  assert.deepEqual(result.assignments.map(x=>x.layer),[1,2,2,2,2,2,2]);
  assert.equal(new Set(result.assignments.slice(1,5).map(x=>x.staffId)).size,4);
  const split=snapshot([person('A',{group:'FAJT',available:[1,2]}),person('B',{group:'FAJT',available:[3]})],[1,2,3]);
  assert.deepEqual(runEngine(split,capacity()).assignments.map(a=>a.period),[1,3,2]);
});

test('AL03 lighter day wins ahead of weekly R, rotation and annual utilisation only in capacity mode', ()=>{
  const s=snapshot([person('A',{busy:[3,5,7,9],quota:3,rotation:7,annualPercent:200}),
    person('B',{busy:[3,5,7,9,11],quota:8,rotation:1,annualPercent:0})]);
  const policy=capacity();
  assert.equal(policy.layers[2].spiral,false);
  assert.equal(runEngine(s,policy).assignments[0].staffId,'A');
  assert.equal(runEngine(s,defaultPolicy()).assignments[0].staffId,'B');
  policy.layers[2].preferences=['rotation','dailyCapacity'];
  assert.equal(runEngine(s,policy).assignments[0].staffId,'B');
  policy.layers[2].preferences=[];
  assert.equal(runEngine(s,policy).assignments[0].staffId,'A');
});

test('Saved pre-upgrade rules keep gap ranking and caps. Unknown ranking fails closed.', ()=>{
  const old=defaultPolicy();
  delete old.ranking;
  old.layers[2].preferences.unshift('annualUtilisation');
  old.layers[2].preferenceOrder.unshift('annualUtilisation');
  old.layers[2].maxTotal=9;
  const next=validatePolicy(old);
  assert.equal(next.ranking,'gap');
  assert.equal(next.layers[2].maxTotal,9);
  assert.ok(!next.layers[2].preferences.includes('annualUtilisation'));
  assert.throws(()=>validatePolicy({...old,ranking:'bad'}));
});

test('AL04 and AL05 enforce all daily limits. Exact BLK interrupts a run but still occupies a period.', ()=>{
  const s=snapshot([person('A',{busy:[1,2,3,4,5,7,9]})],[6]);
  const policy=capacity();
  assert.deepEqual(inspectCapacity(s,policy,[6]).periods[0].green,[]);
  s.staff[0].occupied[2].subject='BLK';
  assert.deepEqual(inspectCapacity(s,policy,[3,6]).periods.map(p=>p.green),[[],['A']]);
  s.staff[0].occupied.push({period:11,subject:'Science'});
  assert.equal(runEngine(s,policy).assignments.length,0);
  s.staff[0].occupied=[];
  s.demands=periodRange(4).map(p=>demand(p));
  assert.equal(runEngine(s,policy).assignments.length,3);
  const lessons=['A','B'].map(id=>({id,staffIds:[id],period:3,subject:'Form',classId:'1A',venueId:'1A'}));
  const absences=['A','B'].map(staffId=>({staffId,periods:[3]}));
  assert.equal(deriveDemands(lessons,absences,policy).length,1);
  assert.equal(deriveDemands(lessons,absences.slice(1),policy).length,0);
  assert.equal(deriveDemands([{...lessons[0],subject:'PD2'}],absences,policy).length,0);
});

for (const [label, options] of [
  ['daily ad hoc without weekly R', {group:'dailyAdhoc',dateActive:true,weekly:undefined}],
  ['timetabled SRE with spare weekly R', {group:'SRE',busy:[9],quota:6}],
]) {
  test(`AL04 ${label} uses the layer default of three relief periods`, ()=>{
    const s=snapshot([person('A',options)],[1,3,5,7]);
    const policy=defaultPolicy();
    const layer=policy.layers.find(l=>l.groups.includes(options.group));
    assert.deepEqual([layer.maxTotal,layer.maxRelief,layer.maxConsecutive],[8,3,5]);
    const result=runEngine(s,policy);
    assert.equal(result.assignments.length,3);
    assert.equal(result.unresolved.length,1);
    layer.maxRelief=4;
    assert.equal(runEngine(s,policy).assignments.length,4);
  });
}

test('AL06 manual anchor and partial continuity cannot be split by a lower layer', ()=>{
  const s=snapshot([person('A',{group:'FAJT',available:[1]}),person('B')],[1,2],'FORM');
  s.assignments=[fixed(s.demands[0],'A')];
  const policy=capacity();
  policy.layers[2].continuity.FORM=1;
  const blocked=runEngine(s,policy);
  assert.equal(blocked.assignments.length,0);
  assert.equal(blocked.unresolved.length,1);
  s.staff[0].available=[1,2];
  assert.equal(runEngine(s,policy).assignments[0].staffId,'A');
});

test('AL07 missing, exhausted and inactive staff are ineligible, activated ad hoc is date scoped', ()=>{
  const s=snapshot([person('A',{quota:0}),person('B',{weekly:undefined}),person('C',{active:false}),
    person('D',{group:'dailyAdhoc',dateActive:true,active:false,available:[1],weekly:undefined})],[1,2]);
  const result=runEngine(s,capacity());
  assert.deepEqual(result.assignments.map(a=>a.staffId),['D']);
  s.staff.push(s.staff[0]);
  assert.throws(()=>runEngine(s,capacity()),/duplicate/);
});

test('AL08 backfill preserves use of higher layer and logs the remaining gap', ()=>{
  const s=snapshot([person('A',{group:'FAJT',quota:1,available:[2,3]}),person('B',{available:[2]})],[2,3,4]);
  const result=runEngine(s,capacity());
  assert.equal(result.backfill.length,1);
  assert.deepEqual(result.assignments.map(a=>[a.period,a.staffId]),[[3,'A'],[2,'B']]);
  assert.equal(result.unresolved[0].demandId,'d4');
});

test('Backfill uses the same period and demand order when source lessons arrive in reverse',()=>{
  const s=snapshot([person('X',{quota:1,available:[1,2]}),person('Y',{quota:1,available:[1],rotation:1})],[1,2]);
  s.demands.push({...demand(2),id:'other',lessonId:'other',classId:'1B'});
  const forward=runEngine(s,defaultPolicy());
  assert.equal(forward.backfill.length,1);
  assert.deepEqual(forward.unresolved.map(row=>row.demandId),['other']);
  s.demands.reverse();
  const reverse=runEngine(s,defaultPolicy());
  for(const key of ['assignments','unresolved','backfill'])assert.deepEqual(reverse[key],forward[key]);
});

test('Backfill can complete an exchange chain without releasing protected duties',()=>{
  const s=snapshot([person('A',{quota:1,available:[1,2]}),
    person('B',{quota:1,available:[2,3],rotation:1}),person('C',{quota:1,available:[1],rotation:2})],[1,2,3]);
  const plan=()=>runEngine(s,defaultPolicy());
  const result=plan();
  assert.deepEqual(result.assignments.map(a=>[a.period,a.staffId]).sort(),[[1,'C'],[2,'A'],[3,'B']]);
  assert.deepEqual(result.backfill.map(m=>[m.movedStaffId,m.replacementStaffId]),[['B','A'],['A','C']]);
  assert.equal(runEngine(s,defaultPolicy(),{backfill:false}).unresolved.length,1);
  s.peerReservations=[{staffId:'C',periods:[1],status:'pending'}];
  assert.equal(plan().unresolved.length,1);
  s.peerReservations=[];
  for (const origin of ['manual','peer','automatic']) {
    s.assignments=[{...fixed(s.demands[0],'A',origin),protected:true}];
    assert.equal(plan().unresolved.length,1);
    assert.equal(plan().retained[0].staffId,'A');
  }
});

test('An earlier FORM pair stays together while its separate third period can move',()=>{
  const s=snapshot([person('First',{group:'FAJT',quota:2,available:[1,2]}),
    person('Flexible',{quota:1,available:[3,4]}),person('Limited',{quota:1,available:[3],rotation:1})],
    [1,2,3],'FORM');
  s.demands.push({...demand(4),lessonId:'other',classId:'2A'});
  const policy=defaultPolicy();
  policy.layers[2].continuity.FORM=1;
  for (const ranking of ['gap','capacity']) {
    const result=runEngine(s,{...policy,ranking});
    assert.deepEqual(result.assignments.map(a=>[a.period,a.staffId]).sort(),
      [[1,'First'],[2,'First'],[3,'Limited'],[4,'Flexible']]);
  }
});

test('A single guest anchor still protects the adjacent vacancy within its teaching block',()=>{
  const s=snapshot([person('Fixed',{quota:2,available:[1,2]}),
    person('Guest',{group:'dailyAdhoc',available:[3]}),
    person('Flexible',{group:'FAJT',quota:1,available:[4,5]}),
    person('Other',{group:'FAJT',quota:1,available:[5],rotation:1})],[1,2,3,4],'FORM');
  s.demands.push({...demand(5),lessonId:'other',classId:'2A'});
  s.assignments=[fixed(s.demands[0],'Fixed')];
  const policy=defaultPolicy();
  policy.layers[0].continuity.FORM=policy.layers[1].continuity.FORM=1;
  const result=runEngine(s,policy);
  assert.deepEqual(result.unresolved.map(r=>r.demandId),['d4']);
  assert.equal(result.retained[0].staffId,'Fixed');
  assert.equal(result.assignments.find(a=>a.period===3).staffId,'Guest');
});

test('A displaced FORM singleton cannot be handed to a layer where it would split an anchored block',()=>{
  const s=snapshot([person('First',{group:'dailyAdhoc',available:[1,2]}),
    person('Guest',{group:'FAJT',quota:1,available:[3]}),
    person('Flexible',{group:'FAJT',quota:1,available:[4,5]}),
    person('Other',{quota:1,available:[4],rotation:1}),
    person('Extra',{group:'FAJT',quota:1,available:[5,6],rotation:1})],[1,2,3,4],'FORM');
  for(const period of [5,6])s.demands.push({...demand(period),lessonId:'other',classId:'2A'});
  const policy=defaultPolicy();
  policy.layers[1].continuity.FORM=policy.layers[2].continuity.FORM=1;
  const result=runEngine(s,policy);
  assert.deepEqual(result.unresolved.map(r=>r.demandId),['d6']);
  assert.deepEqual(result.assignments.map(a=>a.staffId),['First','First','Guest','Flexible','Extra']);
  assert.deepEqual(result.backfill,[]);
});

test('AL09 and AL10 preserve fixed work and independently reject corrupt proposals', ()=>{
  const s=snapshot([person('A',{quota:1}),person('B')],[1,2,3]);
  s.assignments=[fixed(s.demands[0],'A','automatic'),fixed(s.demands[1],'B','automatic')];
  s.assignments[1].protected=true;
  assert.equal(runEngine(s,capacity(),{mode:'fill-only'}).retained.length,2);
  const proposal=runEngine(s,capacity());
  assert.equal(proposal.retained.length,1);
  proposal.assignments[0].period=8;
  assert.throws(()=>runEngine(s,capacity(),{},()=>proposal),/invalid/);
});

function dayPlan() {
  const day = emptyDay(date);
  day.policy=capacity();
  day.staff=['A','B','C'].map(id=>({id,name:id,group:'EO',quota:1,available:'1-12'}));
  day.lessons=[{id:'lesson',className:'1R',subject:'Math',periods:'1-3',teachers:['A']},
    {id:'other',className:'2R',subject:'Math',periods:'1',teachers:['B']}];
  day.absences=[{id:'leave',staff:'A',periods:'1-3'}];
  return day;
}
test('Combined cover stays attached, consumes no R, protected gaps and pending peer reservations survive reruns', ()=>{
  const day=dayPlan();
  day.assignments=[{demandId:'lesson_1:A',staffId:'B',origin:'smc',overrideReason:'Shared room',charge:0}];
  day.manualNoCover=['lesson_3:A'];
  day.peerReservations=[{staffId:'C',periods:[2],status:'pending'}];
  const result=run(day,'R','auto','09:00');
  const rows=display(result.day);
  assert.deepEqual(rows.map(r=>r.coverStaffId),['B','B',null]);
  assert.equal(rows[0].charge,0);
  assert.equal(rows[2].origin,'No relief');
  assert.match(result.report.text,/Daily capacity/i);
  assert.doesNotMatch(result.report.text,/largest eligible gap first/);
  assert.equal(result.day.assignments[0].charge,0);
  day.assignments[0].staffId='C';
  assert.throws(()=>schedule(day));
});

test('Busy morning, deterministic, within comparison budget, does not mutate inputs', ()=>{
  const s=snapshot(periodRange(180).map(n=>person('T'+n,{busy:[1+(n%5),7+(n%4)]})));
  s.demands=periodRange(120).map(n=>({...demand(n%12+1),id:'d'+n,lessonId:'L'+n}));
  const before=structuredClone(s);
  for(const policy of [defaultPolicy(),capacity()]){
    const result=runEngine(s,policy);
    assert.equal(result.assignments.length,120);
    assert.ok(result.search.comparisons<policy.maxComparisons);
    assert.deepEqual(runEngine(s,policy).assignments,result.assignments);
  }
  assert.deepEqual(s,before);
});

test('Zero-charge combination counts once as a duty and never against published weekly R', async ()=>{
  const { publishedCounts, reconcileDuties }=await import('../public/suite-roster-policy.js');
  const { quotaPreview }=await import('../public/suite-quota.js');
  const day=dayPlan();
  day.assignments=[{demandId:'lesson_1:A',staffId:'B',origin:'manual',overrideReason:'Combine',charge:0}];
  const publication=display(day);
  assert.deepEqual(publishedCounts(publication),{B:0});
  assert.equal(reconcileDuties(publication,publication)('B').published,1);
  const next={...day,date:'2099-05-19'};
  const rows=[{id:'B',name:'B',quota:1},{id:'C',name:'C',quota:0}];
  const result=quotaPreview(rows,next,{[date]:publishedCounts(publication)},{overwrite:true});
  assert.deepEqual(result.entries.map(e=>e.opening),['1','0']);
  const corrupt=quotaPreview(rows,next,{[date]:{B:null}},{overwrite:true});
  assert.equal(corrupt.unknown,true);
  assert.equal(corrupt.changes,0);
});

test('Peer request reserves only its periods. Withdrawal, decline, acceptance and stale block release it.', async ()=>{
  const { exchangeAction, exchangeView, withPeerReservations }=await import('../server/roster-exchange.mjs');
  const now=Date.parse(date+'T05:59:00+08:00');
  const starts={1:'07:30'};
  const day=dayPlan();
  const data={days:{[date]:day}};
  const contacts=day.staff.map(({id})=>({id,email:id.toLowerCase()+'@gsps.edu.sg'}));
  const [asker,,recipient]=contacts;
  const id=exchangeView(data,contacts,asker,starts,now)[date].blocks[0].id;
  const asked=exchangeAction(data,contacts,asker,{date,id,action:'ask',recipientId:'C'},starts,now);
  const request=asked.exchange.requests[0];
  assert.deepEqual(asked.days[date].peerReservations,[{staffId:'C',periods:[1,2,3],status:'pending',
    holds:[1,2,3].map(period=>({demandId:'lesson_'+period+':A',period,until:now+60000}))}]);
  for (const mode of ['auto','fill-only']) {
    const draft=run(asked.days[date],'waiting',mode,'05:59');
    assert.deepEqual(draft.day.assignments,[]);
    assert.match(draft.report.text,/3 unfilled/);
  }
  assert.ok(!run(asked.days[date],'peer','auto','06:00').day.assignments.some(a=>a.staffId==='C'));
  for (const action of ['withdraw','decline','accept']) {
    const reply={date,id:request.id,action,...(action==='decline'?{reason:'Unavailable'}:{})};
    const sql={exec:(_,id,reason)=>assert.deepEqual([id,reason],[request.id,'Unavailable'])};
    const next=exchangeAction(asked,contacts,action==='withdraw'?asker:recipient,reply,starts,now+1,undefined,sql);
    assert.equal(next.days[date].peerReservations,undefined);
    if(action==='accept'){
      const after=run(next.days[date],'R','auto','06:00');
      assert.ok(after.day.assignments.length===3 && after.day.assignments.every(a=>a.origin==='peer'&&a.staffId==='C'));
    }
  }
  const changed=structuredClone(asked);
  changed.days[date].lessons[0].subject='Science';
  const noClaim = (source, when=now, config=starts) =>
    assert.equal(withPeerReservations(source,config,when).days[date].peerReservations,undefined);
  noClaim(changed);
  noClaim(asked,request.expiresAt);
  noClaim(asked,request.expiresAt,{1:'09:00'});
  noClaim(asked,now,{1:'05:00'});
  noClaim({...asked,visibility:{[date]:true}});
  noClaim({...asked,exchange:{requests:[]}});
  noClaim({...asked,days:{[date]:{...asked.days[date],manualNoCover:['lesson_1:A']}}});
  assert.equal(day.peerReservations,undefined);
});

test('Activated recess needs real cover for each class without inventing absent staff', ()=>{
  const day=dayPlan();
  day.absences=[];
  day.recess={baseName:'Duty',activations:[{id:'week',from:date,to:date,levels:[1],periodsByLevel:{1:[6]}}]};
  const result=run(day,'R','auto','06:00');
  const rows=display(result.day);
  assert.equal(rows.length,1);
  assert.equal(rows[0].id,'recess:1r:6');
  assert.equal(rows[0].subject,'Recess');
  assert.equal(rows[0].absent,'');
  assert.ok(rows[0].coverStaffId);
  assert.equal(display({...day,schoolDay:false}).length,0);
});

test('AL06 deliberate No relief period does not block its contiguous neighbour', ()=>{
  const s=snapshot([person('A')],[1,2],'FORM');
  s.manualNoCover=['d1'];
  const result=runEngine(s,capacity());
  assert.deepEqual(result.assignments.map(a=>a.period),[2]);
});

test('AL10 an adapter cannot split a higher-layer manual anchor by silently lowering its continuity rule', ()=>{
  const s=snapshot([person('A',{group:'FAJT',available:[1]}),person('B')],[1,2],'FORM');
  s.assignments=[fixed(s.demands[0],'A')];
  const policy=capacity();
  policy.layers[2].continuity.FORM=1;
  const fake=runEngine(s,policy);
  const weak=structuredClone(policy);
  weak.layers[1].continuity.FORM=1;
  fake.assignments=runEngine(s,weak).assignments;
  fake.unresolved=[];
  assert.throws(()=>runEngine(s,policy,{},()=>fake),/block/);
});

test('Published automatic choice is retained with its metadata and No relief survives subject settings edits', ()=>{
  const day=dayPlan();
  const published={demandId:'lesson_2:A',staffId:'B',origin:'automatic',protected:true};
  day.assignments=[published];
  day.manualNoCover=['lesson_3:A'];
  day.policy.noReliefSubjects.push('Math');
  const after=run(day,'release','auto','06:00').day;
  assert.deepEqual(after.assignments,[published]);
  assert.deepEqual(display(after).map(row=>row.origin),['automatic','No relief']);
});

function splitLesson(subject = 'FORM', count = 2) {
  const day = dayPlan();
  for (const member of day.staff) member.quota = 8;
  day.lessons = periodRange(count).map(n => ({
    id:'row' + n, className:'1R', subject, venue:'Hall', periods:String(n), teachers:['A'],
  }));
  day.absences = [{id:'absent', staff:'A', periods:'1-' + count}];
  return day;
}

test('AL06 contiguous FORM and PAL cells use one teacher regardless of row IDs or row order', () => {
  for (const [subject, count] of [['FORM', 2], ['PAL', 3], ['Science', 2]]) {
    for (const policy of [defaultPolicy(), capacity()]) {
      const split = splitLesson(subject, count);
      split.policy = policy;
      if (subject === 'Science') for (const layer of policy.layers) layer.continuity.SCIENCE = count;
      split.lessons.reverse();
      const single = structuredClone(split);
      single.lessons = [{...split.lessons[0], periods:'1-' + count}];
      const plan = day => display(run(day,'run','auto','06:00').day).map(row => row.coverStaffId);
      assert.deepEqual(plan(split), plan(single));
      assert.equal(new Set(plan(split)).size, 1);
      assert.ok(plan(split)[0]);
      const demands = schedule(split).demands;
      assert.deepEqual(demands.map(d => d.lessonId), periodRange(count).map(n => 'row' + n));
      assert.equal(new Set(demands.map(blockKey)).size, 1);
    }
  }
});

test('AL06 separate rows cannot bypass a fixed anchor, quota or atomic block validation', () => {
  const day = splitLesson();
  const [one, two] = schedule(day).demands;
  day.assignments = [{demandId:one.id, staffId:'C', origin:'manual'}];
  assert.deepEqual(display(run(day,'run','auto','06:00').day).map(row => row.coverStaffId), ['C','C']);
  day.staff[2].quota = 1;
  const anchored = runEngine(schedule(day), day.policy);
  assert.deepEqual(anchored.unresolved.map(row => row.demandId), [two.id]);
  day.assignments = [];
  day.staff[1].quota = 1;
  assert.equal(runEngine(schedule(day), day.policy).unresolved.length, 2);
  day.staff[1].quota = day.staff[2].quota = 8;
  const snapshot = schedule(day);
  const bad = runEngine(snapshot, day.policy);
  bad.assignments[1].staffId = 'C';
  assert.throws(() => runEngine(snapshot, day.policy, {}, () => bad), /split a continuous block/);
});

test('AL06 source continuity stops at a gap or change of room, class, subject, teacher or shared roster', () => {
  const away = [{staffId:'A', periods:[1,2,3]}, {staffId:'B', periods:[1,2,3]}];
  const first = {id:'first',lessonId:'row1',period:1,subject:'FORM',classId:'1R',venueId:'Hall',staffIds:['A']};
  const second = {...first,id:'second',lessonId:'row2',period:2};
  const keys = (a,b) => deriveDemands([a,b],away).map(blockKey);
  for (const change of [{period:3}, {venueId:'Field'}, {classId:'1S'}, {groupId:'TG2'}, {subject:'PAL'},
    {staffIds:['B']}, {staffIds:['A','B']}, {sharedGroupId:'G3'}])
    assert.equal(new Set(keys(first,{...second,...change})).size,2);
  assert.equal(new Set(keys({...first,staffIds:['A','B']},{...second,staffIds:['B','A']})).size,1);
  const partner = (lesson, classId = '1S') =>
    ({...lesson, id:'partner' + lesson.period, classId, staffIds:['B']});
  const shared = [first, partner(first), partner(second), second];
  assert.equal(new Set(deriveDemands(shared, away).map(blockKey)).size, 1);
  shared[2] = partner(second, '2A');
  assert.equal(new Set(deriveDemands(shared, away).map(blockKey)).size, 2);
  const day = splitLesson('PAL', 3);
  day.absences[0].periods = '2-3';
  const result = run(day,'run','auto','06:00');
  assert.deepEqual(display(result.day).map(row => row.coverStaffId), ['B','B']);
});

function sharedRoom(venue) {
  const day = emptyDay(date);
  day.staff = ['A','B','C'].map(id => ({ id, name:'Teacher ' + id, group:'EO', quota:5, available:'1-12' }));
  day.lessons = ['4A · Blue','5B · Green'].map((className,i) => ({
    id:i ? 'second' : 'first', subject:'PAL', className, venue, teachers:[day.staff[i].id], periods:'1',
  }));
  day.absences = ['A','B'].map(staff => ({id:'away' + staff, staff, periods:'1'}));
  return day;
}

test('Shared supervision requires one identified physical venue and an identified form class', () => {
  for (const room of ['', 'N/A', 'na', 'nil','—', '-', 'TBC', 'Tbd', 'unknown', 'unassigned',
    'NONE', '?', 'Hall, Lab', 'Hall;Lab', 'Hall/Lab', 'Hall，Lab']) {
    const day = sharedRoom(room);
    assert.deepEqual(display(day).map(r => r.id), ['first_1:A', 'second_1:B'], room);
    day.absences.pop();
    assert.deepEqual(display(day).map(r => r.id), ['first_1:A'], room);
  }
  const day = sharedRoom('Hall');
  day.lessons[0].groupOnly = true;
  day.lessons[0].className = 'TG3';
  assert.deepEqual(schedule(day).staff[0].levels, []);
  assert.deepEqual(display(day).map(r => r.id), ['first_1:A','second_1:shared']);
  assert.equal(display(day)[0].groupOnly,true);
});

test('Shared PAL retains both class memberships and the same charge across timetable order', () => {
  const day = sharedRoom('Hall');
  day.assignments = [{demandId:'first_1:shared',staffId:'C',origin:'manual'}];
  const rows = display(day);
  assert.equal(rows.length,1);
  assert.equal(rows[0].className,'4A · Blue + 5B · Green');
  assert.deepEqual(rows[0].members,[{className:'4A · Blue'},{className:'5B · Green'}]);
  assert.equal(rows[0].absent,'Teacher A, Teacher B');
  assert.equal(schedule(day).assignments.length, 1);
  day.lessons.reverse();
  assert.deepEqual(display(day),rows);
  day.assignments = [];
  assert.deepEqual(schedule(day).demands[0].levels,[4,5]);
  assert.equal(display(day)[0].id,'first_1:shared');
  day.absences.pop();
  assert.deepEqual(display(day),[]);
});

test('Existing separate decisions retain all class vacancies when sharing becomes enabled', () => {
  for (const id of ['first_1:A','second_1:B']) {
    const day = sharedRoom('Hall');
    day.manualNoCover = [id];
    const rows = display(day);
    assert.deepEqual(rows.map(r=>r.id),['first_1:A','second_1:B']);
    assert.equal(rows.find(r=>r.id===id).origin,'No relief');
    assert.equal(rows.filter(r=>r.origin==='Unfilled').length,1);
  }
});

test('Previously saved shared IDs remain readable and unsafe venues require release before reassignment', () => {
  for (const venue of ['TBC','Hall']) {
    const day = sharedRoom(venue);
    day.assignments = [{demandId:'second_1:shared',staffId:'C',origin:'manual'}];
    const state = schedule(day);
    assert.equal(state.demands.length,1);
    assert.equal(state.demands[0].id,'second_1:shared');
    if (venue === 'TBC') {
      assert.equal(state.demands[0].retainedOnly,true);
      assert.equal(state.demands[0].reviewVenue,true);
      assert.equal(state.assignments[0].protected,true);
      day.assignments = [];
      assert.equal(display(day).length,2);
    }
  }
});

test('Editor evidence observes the original priority pool without changing comparisons, ranking or cutoff',()=>{
  const s=snapshot([
    person('A',{quota:5,rotation:2}),person('B',{quota:5,rotation:5}),
    person('C',{quota:5,rotation:2,busy:[6]}),person('D',{quota:4}),person('E',{quota:6,busy:[1]}),
  ],[1,3,4,5,6]);
  for (const policy of [defaultPolicy(),capacity()]) {
    for (const limit of [5,50000]) {
      policy.maxComparisons=limit;
      const normal=runEngine(s,policy);
      const reviewed=runEngine(s,policy,{review:true});
      if (limit===50000 && policy.ranking==='gap') {
        const choice=reviewed.comparisons.find(row=>row.selected && row.demandIds.includes('d1'));
        assert.equal(choice.pool.eligible,4);
        assert.equal(choice.eligible,2);
        assert.deepEqual(choice.pool.alternatives,[
          {staffId:'C',compared:true,reason:'dailyCapacity'},
          {staffId:'B',compared:false,reason:'later rotation'},
          {staffId:'D',compared:false,reason:'lower remaining R'},
        ]);
      }
      for (const row of reviewed.comparisons) delete row.pool;
      assert.deepEqual(reviewed,normal);
    }
  }
});

test('Reviewer evidence counts shared cover once and preserves the actual backfill instead of a superseded choice',()=>{
  const shared=run(sharedRoom('Hall'),'shared','auto','now').report;
  assert.equal(shared.review.rows.length,1);
  assert.match(shared.review.rows[0].text,/Shared cover for 2 teachers.*1 eligible/);
  const day=emptyDay(date);
  day.policy=capacity();
  day.staff=[
    {id:'away',name:'Away',group:'EO',quota:6,available:'0-16'},
    {id:'A',name:'Alpha',group:'FAJT',quota:1,available:'2,3'},
    {id:'B',name:'Beta',group:'EO',quota:6,available:'2'},
  ];
  day.lessons=[{id:'one',subject:'Math',className:'1T',teachers:['away'],periods:'2-4'}];
  day.absences=[{id:'absence',staff:'away',periods:'2-4'}];
  const report=run(day,'backfill','auto','now').report;
  assert.match(report.review.summary,/1 backfill/);
  for (const row of report.review.rows.slice(0,2)) assert.match(row.text,/Backfill moved Alpha from P2 to P3.*Beta/);
  assert.match(report.review.rows[2].text,/No valid assignment found/);
});

test('An intermediate duty keeps both exchanges in one reviewer row and the actual final winner',()=>{
  const day=emptyDay(date);
  day.staff=['Away','Alpha','Beta','Charlie'].map((name,i)=>({
    id:name,name,group:'EO',quota:'1',rotation:i,available:['1-3','1-2','2-3','1'][i],
  }));
  day.lessons=[{id:'one',subject:'Math',className:'1T',teachers:['Away'],periods:'1-3'}];
  day.absences=[{id:'absence',staff:'Away',periods:'1-3'}];
  const {report}=run(day,'chain','auto','now');
  assert.equal(report.review.rows.length,3);
  assert.match(report.review.rows.find(r=>r.id==='one_2:Away').text,
    /Beta from P2 to P3.*Alpha filled.*Alpha from P1 to P2.*Charlie filled/);
  assert.equal(report.selections.find(r=>r.demandId==='one_2:Away').staffId,'Alpha');
  assert.ok(report.selections.every(row=>row.why.includes('Backfill')));
});

test('Alternative review remains bounded for many periods and long labels',()=>{
  const day=emptyDay(date);
  day.staff=Array.from({length:90},(_,i)=>({id:'p'+i,name:'曹'.repeat(110)+i,group:'EO',quota:6,available:'0-16'}));
  for (let i=0;i<8;i++) {
    day.lessons.push({id:'l'+i,subject:'Math',className:'1T',teachers:['p'+i],periods:'0-16'});
    day.absences.push({id:'a'+i,staff:'p'+i,periods:'0-16'});
  }
  const {review,selections}=run(day,'large','auto','now').report;
  assert.ok(selections.length>64);
  assert.ok(review.rows.length<64 && review.rows.length>0);
  assert.ok(Buffer.byteLength(JSON.stringify(review))<=16384);
});

test('A continuity block records one check per candidate with overlapping reasons and private conflicts grouped',()=>{
  const day=emptyDay(date);
  day.policy=capacity();
  day.policy.layers[2].preferences=['dailyCapacity'];
  day.staff=['away','B','C'].map(id=>({id,name:id,group:'EO',quota:'6',available:'0-16'}));
  Object.assign(day.staff[1],{available:'2',quota:'1'});
  day.staff[0].available='6';
  day.lessons=[{id:'block',subject:'Form',className:'1T',teachers:['away'],periods:'2,3'}];
  day.absences=[{id:'abs',staff:'away',periods:'2,3',note:'Private'}];
  const {review}=run(day,'block','auto','now').report;
  assert.equal(review.rows.length,2);
  assert.equal(review.rows[0].text,review.rows[1].text);
  assert.match(review.rows[0].text,/1 eligible in this layer.*2 rejected for this block/);
  assert.match(review.rows[0].text,/2 schedule conflicts/);
  assert.match(review.rows[0].text,/1 insufficient R/);
  assert.doesNotMatch(review.rows[0].text,/Private|absent|away|unavailable/i);
  assert.match(review.rules,/Capacity ranking/);
  assert.match(review.rules,/counts can overlap/);
});

test('A bounded review distinguishes unchecked members from rejected checks',()=>{
  const day=emptyDay(date);
  day.staff=['A','B','C','D','E'].map(id=>({id,name:id,group:'EO',quota:id==='B'?'7':'2',available:'0-16'}));
  day.policy.maxComparisons=1;
  day.lessons=[{id:'one',subject:'Math',className:'1T',teachers:['A'],periods:'2'}];
  day.absences=[{id:'abs',staff:'A',periods:'2'}];
  const {selections,review}=run(day,'small','auto','now').report;
  assert.equal(selections[0].staffId,'B');
  assert.match(review.rows[0].text,/Layer count incomplete.*1 rejected for this period.*3 unchecked/);
  assert.doesNotMatch(review.rows[0].text,/none eligible|4 rejected/);
});

test('Earlier layer restrictions stay separate from the winning layer and later layers are unchecked',()=>{
  const day=emptyDay(date);
  day.policy.reliefPeriods=[2,13];
  day.staff=['A','B','C'].map(id=>({id,name:'Person '+id,group:id==='B'?'FAJT':'EO',quota:'6',available:'0-16'}));
  day.lessons=[{id:'one',subject:'Math',className:'1T',teachers:['A'],periods:'2,13'}];
  day.absences=[{id:'abs',staff:'A',periods:'2,13'}];
  const {review}=run(day,'groups','auto','now').report;
  const [early,late]=review.rows;
  assert.match(early.text,/1 eligible in this layer/);
  assert.doesNotMatch(early.text,/Earlier layers|schedule conflict|employment period/);
  assert.match(late.text,/1 rejected for this period.*1 schedule conflict.*Earlier layers.*1 rejected check.*1 hit employment period/);
  assert.doesNotMatch(late.text,/Person [AB]/);
});

test('The exclusion counters cannot identify an inactive, exempt, reserved or absent person',()=>{
  const s=snapshot([
    person('private1',{active:false,exempt:true}), person('private2',{busy:[1]}),
    person('private3',{quota:4}), person('winner'),
  ]);
  s.absences=[{staffId:'private2',periods:[1]}];
  s.peerReservations=[{staffId:'private3',periods:[1],status:'pending'}];
  const result=runEngine(s,defaultPolicy(),{review:true});
  const pool=result.comparisons.find(row=>row.selected).pool;
  assert.deepEqual(pool.checks,{rejected:3,unchecked:0,rules:{'other eligibility check':1,'schedule conflict':2}});
  assert.doesNotMatch(JSON.stringify(pool),/private|exempt|inactive|reserved|absent|peer/);
});

test('Capacity is a ranking estimate. Weekly and consecutive limits still constrain later choices',()=>{
  for (const weekly of [true,false]) {
    const day=emptyDay(date);
    day.policy=capacity();
    day.staff=['A','B','C'].map(id=>({id,name:id,group:'EO',quota:'6',available:'0-16'}));
    day.lessons=[{id:'lesson',subject:'Math',className:'1T',teachers:['A'],periods:'2-4'}];
    day.absences=[{id:'abs',staff:'A',periods:'2-4'}];
    if (weekly) {
      Object.assign(day.staff[1],{group:'UT',employmentCapRequired:true,actualWeeklyCap:25,actualWeeklyOccupied:24});
      day.staff[2].quota='1';
    } else day.policy.layers[2].maxConsecutive=1;
    const {selections,review}=run(day,'scores','auto','now').report;
    assert.deepEqual(selections.map(s=>s.staffId),weekly ? ['B','C'] : ['B','C','B']);
    assert.match(selections[0].why,/capacity ranking score 3/);
    assert.doesNotMatch(selections[0].why,/capacity for/);
    assert.match(review.rules,/Weekly and consecutive limits are checked again/);
    const second=review.rows.find(row=>row.id===selections[1].demandId);
    assert.match(second.text,weekly ? /would exceed the weekly cap/ : /hit the consecutive limit/);
  }
});
test('dates without an active absence still reject malformed effective lessons',()=>{
  const row={id:'valid',staffIds:['staff'],period:2,subject:'Form'};
  for(const absences of [[],[{staffId:'staff',periods:[2],deletedAt:1}]]) {
    assert.deepEqual(deriveDemands([row],absences),[]);
    for (const invalid of [{period:40},{staffIds:'staff'},{id:'-'}])
      assert.throws(()=>deriveDemands([row,{...row,...invalid}],absences),/Invalid effective lesson/);
  }
  assert.equal(deriveDemands([row],[{staffId:'staff',periods:[2]}]).length,1);
});
for (const clock of ['06:00','05:45','00:15']) test('two peer clocks and an unfilled late reply · '+clock,async()=>{
  const {exchangeAction,exchangeView,withPeerReservations}=await import('../server/roster-exchange.mjs');
  const {releaseDueHolds}=await import('../public/roster-peer-clock.js');
  const day=dayPlan();
  if (clock!=='06:00') day.policy.peerCutoff=clock;
  day.staff[2].quota=0;
  const data={days:{[date]:day}};
  const starts={1:'07:30'},boundary=Date.parse(date+'T'+clock+':00+08:00');
  const contacts=day.staff.map(({id})=>({id,email:id.toLowerCase()+'@gsps.edu.sg'}));
  const [asker,,recipient]=contacts;
  const view=(data,actor,now)=>exchangeView(data,contacts,actor,starts,now)[date];
  const block=view(data,asker,boundary-1).blocks[0];
  assert.equal(block.reserveUntil,boundary);
  const ask=(data,now)=>exchangeAction(data,contacts,asker,{date,id:block.id,action:'ask',recipientId:'C'},starts,now);
  const early=ask(data,boundary-1);
  const request=early.exchange.requests[0];
  assert.equal(request.reserveUntil,boundary);
  assert.equal(view(early,recipient,boundary-1).requests[0].reserveUntil,boundary);
  for (const status of [{schoolDay:false},{verified:false}]) {
    const closed={...early,days:{[date]:{...early.days[date],...status}}};
    assert.equal(withPeerReservations(closed,starts,boundary-1).days[date].peerReservations,undefined);
    assert.throws(()=>ask(closed,boundary),/unavailable|Refresh/);
  }
  const first=early.days[date];
  assert.equal(first.peerReservations[0].holds.length,3);
  const before=run(first,'before','auto','early');
  assert.deepEqual(before.day.assignments,[]);
  assert.match(before.report.text,/pending-peer/);
  const accepted=(data,now)=>exchangeAction(data,contacts,recipient,
    {date,id:data.exchange.requests[0].id,action:'accept'},starts,now);
  const released=withPeerReservations(early,starts,boundary);
  assert.deepEqual(releaseDueHolds(first,boundary),released.days[date]);
  assert.equal(released.days[date].peerReservations,undefined);
  assert.equal(view(released,recipient,boundary).requests[0].status,'pending');
  const late=ask(data,boundary);
  assert.equal(late.days[date].peerReservations,undefined);
  const assigned=run(released.days[date],'after','auto','now').day;
  assert.ok(assigned.assignments.length);
  const changed={...released,days:{[date]:assigned}};
  assert.throws(()=>accepted(changed,boundary+1),/expired/);
  assert.throws(()=>ask({...data,days:{[date]:assigned}},boundary),/unavailable/);
  for (const [offer,at] of [[early,boundary-1],[released,boundary],[late,boundary+1]]) {
    const agreed=accepted(offer,at);
    assert.equal(agreed.days[date].peerReservations,undefined);
    for (const mode of ['auto','fill-only']) {
      const result=run(agreed.days[date],'accepted',mode,'after cutoff');
      assert.deepEqual(result.day.assignments.map(a=>[a.staffId,a.origin]),Array(3).fill(['C','peer']));
      const state=schedule(result.day);
      const {manualLoad}=await import('../public/suite-roster-engine.js');
      assert.equal(manualLoad(state.staff[2],state.assignments,day.policy).remaining,-3);
    }
  }
  assert.throws(()=>accepted(late,late.exchange.requests[0].expiresAt),/expired/);
  const revised=structuredClone(late);
  revised.days[date].policy.peerCutoff='07:10';
  assert.equal(withPeerReservations(revised,starts,boundary+2).days[date].peerReservations,undefined);
});

test('peer cutoff validates wall time and holds a prior automatic fallback only once',async()=>{
  for (const peerCutoff of ['25:00','24:00','6:00','06:60',600,'06:00Z',null])
    assert.throws(()=>validatePolicy({...defaultPolicy(),peerCutoff}),/cutoff/);
  const day=dayPlan();
  const id=schedule(day).demands[1].id;
  day.assignments=[{demandId:id,staffId:'B',origin:'automatic'}];
  day.peerReservations=[{staffId:'C',periods:[2],status:'pending',
    holds:[{demandId:id,period:2,until:Date.parse(date+'T06:00:00+08:00')}]}];
  for (const mode of ['auto','fill-only']) {
    const result=runEngine(schedule(day,'held'),day.policy,{mode});
    assert.equal(result.retained.filter(a=>a.demandId===id).length,1);
    assert.equal(result.unresolved.some(a=>a.demandId===id),false);
    assert.equal(result.assignments.some(a=>a.demandId===id),false);
  }
});
