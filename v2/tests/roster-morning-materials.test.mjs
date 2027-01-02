import {test} from 'node:test';
import assert from 'node:assert/strict';
import {morningMaterials,morningDecision} from '../server/roster-morning.mjs';
import {GSISRosterOperations as classic} from '../../roster-update/public/edge-roster-domain.js';
import {appliedFixture} from './roster-personal-applied.mjs';
import {monday as date} from './roster-personal-fixture.mjs';
import {personalDay} from '../public/roster-personal-day.js';
import {defaultPeriodStarts,currentDutiesLink} from '../server/wa-roster.mjs';
import {snapshotTemplates,templateFor} from '../server/wa-catalog.mjs';
import {schoolInterval} from '../public/roster-period-time.js';
globalThis.fetch=()=>assert.fail('No remote calls permitted');
const periodTimes=Array.from({length:17},(_,i)=>schoolInterval(defaultPeriodStarts,i));
const all=periodTimes.map((_,i)=>i);
const base={subject:'Music',className:'1A',venue:'Hall',periods:'2'};
const duty={id:'release-row',coverStaffId:'one',absentId:'test-teacher',subject:'Drama',className:'2B',venue:'Library',period:4};
function source({normal=base,moved=false,applied={...normal,venue:'Studio'},assigned=false,note='',absent=[]}={}) {
  const staff=[{id:'a',name:'Same teacher'}];
  const day={date,staplerDate:date,baselineSource:'upload',staff,lessons:[{...(moved?applied:normal),teachers:['a']}],
    baseline:{date,staff:[{id:'b',name:'Same teacher'}],lessons:[{...normal,teachers:['b']}]}};
  const links=new Map([['one',{alias:'a',baseline:'b',baselineTimes:periodTimes}]]);
  const absences=absent.length?[{staff:'one',periods:absent.join(',')}]:[];
  const rows=assigned?[{...duty,instructions:note}]:[];
  return {day,date,links,periodTimes,absences,rows};
}
const material=options=>morningMaterials(source(options)).get('one');
const result=(now,old,state='sent')=>morningDecision(material(now),old?
  {previous:material(old),exposures:[{state,material:material(old)}]}:{});
const template=summary=>templateFor('stapler_timetable',{recipient_name:'Synthetic',duty_date:date,
  change_details:summary,private_timetable_url:currentDutiesLink(date,crypto.randomUUID())},snapshotTemplates);

function oracle(current, prior, status) {
  const project=options=>{
    const {day,rows}=source(options);
    const own=personalDay({date,periodTimes,day:{date,lessons:day.lessons,baseline:day.baseline.lessons,
      absent:options.absent || []},duties:rows});
    const cells=own.modified.cells, baseline=own.baseline.cells;
    const clock=own.periods.map(p=>[p.period,p.start,p.end]);
    const duties=rows.map(r=>[r.id,r.period,r.absentId,...clock[r.period].slice(1),...cells[r.period],r.instructions,'',[]]);
    return {periods:own.periods,row:{staffId:'one',noticeId:'current',cells,baseline,absentPeriods:options.absent || [],
      fingerprint:JSON.stringify([cells,clock,duties])}};
  };
  const {periods,row}=project(current);
  const snap={date,periods,revision:2,teachers:[row]};
  const s={dailyPublicationStates:{[date]:snap},outbox:[],acknowledgements:[],absences:[]};
  if(prior) {
    const old=project(prior).row;
    const event={staffId:'one',date,at:date+'T05:00:00+08:00',timetableNoticeId:'prior',publicationRevision:1,
      attendanceAbsentPeriods:old.absentPeriods};
    if(status==='ack')s.acknowledgements.push({...event,publicationFingerprint:old.fingerprint});
    else s.outbox.push({id:'fictional',recipientId:'one',kind:'stapler_timetable',date,status,createdAt:event.at,
      data:{...event,dailyPublication:true,contentFingerprint:classic.publishedContentFingerprint(s,snap,old)}});
  }
  return classic.dailyNoticeState(s,date,'one');
}
for(const [name,now,old,status] of [
  ['both',{moved:true,assigned:true}],['timetable only',{moved:true}],['relief only',{assigned:true}],['neither',{}],
  ['full absence',{moved:true,assigned:true,absent:all}],['absent when changed',{moved:true,absent:[2]}],
  ['absent during another period',{moved:true,absent:[1]}],['partial relief',{moved:true,assigned:true,absent:[2]}],
  ['canonical class split',{normal:{...base,className:'1A,1B'},moved:true,applied:{...base,className:'1A / 1B'}}],
  ['TG separate from class',{moved:true,applied:{...base,groupOnly:true}}],
  ['return after acknowledgment',{}, {moved:true},'ack'],['return after send',{}, {moved:true},'sent'],
  ['changed back never delivered',{}, {moved:true},'failed'],['uncertain correction',{}, {moved:true},'uncertain'],
  ['unaffected during absence',{absent:[2]},{moved:true},'sent'],
  ['equivalent delivered',{moved:true},{moved:true},'delivered'],
  ['new duty after absence',{assigned:true},{absent:[4]},'sent'],
  ['returned only',{}, {absent:[4]},'sent'],['withdrawn duty',{}, {assigned:true},'sent'],
  ['changed duty instructions',{assigned:true,note:'revised'},{assigned:true,note:'first'},'sent'],
]) test('Classic equivalence · '+name,()=>{
  const actual=result(now,old,status), expected=oracle(now,old,status);
  assert.deepEqual([actual.canNotify,actual.correctionRequired],[expected.canNotify,expected.correctionRequired]);
});
test('Actual V2 applied snapshot has paired aliases, matching bells, original teacher and verified blank',t=>{
  const f=appliedFixture(); t.after(()=>f.db.close());
  f.publish({releaseRelief:false});
  const snapshot=JSON.parse([...f.sql.exec('SELECT content FROM stapler_grid ORDER BY seq')].map(r=>r.content).join(''));
  const links=new Map([...f.sql.exec('SELECT staff,detail FROM stapler_grid_accounts')].map(row=>[row.staff,JSON.parse(row.detail)]));
  const actual=morningMaterials({day:snapshot.snapshot,periodTimes:snapshot.periodTimes,date,links});
  assert.deepEqual(actual.get('ReaderPrivate001').timetablePeriods,[3,5]);
  assert.deepEqual(actual.get('EmptyPrivate003').timetablePeriods,[]);
  const decision=morningDecision(actual.get('ReaderPrivate001'));
  assert.deepEqual(decision.changedPeriods,[3,5]);
  assert.match(decision.summary,/P3 .*No lesson.*P5 .*Math/);
  assert.doesNotMatch(decision.summary,/Private|@|Another teacher/);
});
test('Message contains a single delivery summary, no raw identities or private instruction text',()=>{
  const decision=result({assigned:true,moved:true,note:'Private @ test'});
  assert.deepEqual(decision.changedPeriods,[2,4]);
  assert.match(decision.summary,/Timetable P2 08:00 Music 1A at Studio · Relief P4 09:00 Drama 2B at Library/);
  assert.doesNotMatch(decision.summary,/Private|test-teacher|@|one|release-row/);
  assert.equal(template(decision.summary).name,'gsis_timetable_updated_v1');
});
test('Cancellation after earlier notice describes exactly the newly free period',()=>{
  const old={assigned:true};
  assert.match(result({},old).summary,/Relief cancelled P4 09:00 No lesson/);
  assert.match(result({},{moved:true}).summary,/Restored P2 .*Music/);
});
test('An acknowledged correction ends debt. Reversing it again needs a new notice',()=>{
  const before=material({moved:true}), restored=material({});
  const exposures=[{state:'read',material:before},{state:'ack',material:restored}];
  assert.equal(morningDecision(restored,{exposures}).canNotify,false);
  assert.equal(morningDecision(before,{exposures}).canNotify,true);
});
test('Timing differences compare both ends, older age alone does not invalidate a matching account',()=>{
  const old=source({moved:true}), next=source({moved:true});
  const times=[...periodTimes];
  times[2]='08:00 to 08:20'; times[3]='08:20 to 09:00';
  next.periodTimes=times;next.links.get('one').baselineTimes=times;
  const previous=morningMaterials(old).get('one'), current=morningMaterials(next).get('one');
  const decision=morningDecision(current,{previous,exposures:[{state:'sent',material:previous}]});
  assert.equal(decision.canNotify,true);
  assert.deepEqual(decision.changedPeriods,[2,3]);
});
test('Separate alias namespaces, a removed teacher and a new teacher with no baseline evidence',()=>{
  const data=source();
  data.day.lessons=[]; data.day.staff=[];
  delete data.links.get('one').alias;
  assert.deepEqual(morningMaterials(data).get('one').timetablePeriods,[2]);
  data.links.set('new',{});
  assert.ok(morningMaterials(data).get('new').issue);
});
for(const [name,change] of [
 ['unverified baseline clock',d=>delete d.links.get('one').baselineTimes],
 ['mismatched ends',d=>d.links.get('one').baselineTimes=[...periodTimes.slice(0,2),'08:00 to 08:25',...periodTimes.slice(3)]],
 ['duplicate link',d=>d.links.set('another',{alias:'a',baselineTimes:periodTimes})],
 ['unknown alias',d=>d.links.get('one').alias='unknown'],
 ['missing source',d=>delete d.day.baselineSource],
 ['wrong original date',d=>d.day.baseline.date='2000-01-01'],
 ['invalid absence',d=>d.absences=[{staff:'one',periods:'unknown'}]],
 ['unsupported period',d=>d.day.lessons[0].periods='18'],
 ['duplicate duty',d=>d.rows=[duty,duty]],
])test('Withhold unknowns · '+name,()=>{
  const d=source({moved:true});change(d);
  try{const value=morningMaterials(d).get('one');assert.ok(value.issue);assert.equal(morningDecision(value).canNotify,false);}
  catch(e){assert.match(e.message,/Review the applied timetable|Check the applied and original bell/);}
});
test('A damaged or cross account prior exposure cannot trigger a send',()=>{
  const current=material({moved:true});
  for(const invalid of [{...current,staff:'another'},{...current,signature:'???'},undefined])
    assert.match(morningDecision(current,{exposures:[{state:'delivered',material:invalid}]}).reason,/Review/);
});
test('Long summaries use the existing field limit and exclude private labels',()=>{
  const data=source({moved:true,applied:{...base,periods:'0-16',subject:'Music'.repeat(20)}});
  const {summary}=morningDecision(morningMaterials(data).get('one'));
  assert.ok(summary.length<=750);assert.match(summary,/See Roster for the full list/);
  assert.equal(template(summary).name,'gsis_timetable_updated_v1');
});
test('Equivalent material ignores row ID, origin and names. Conditional rules and represented people still count',()=>{
  const d=source({assigned:true});
  const older=morningMaterials(d).get('one');
  const decision=()=>morningDecision(morningMaterials(d).get('one'),{previous:older,exposures:[{state:'sent',material:older}]});
  Object.assign(d.rows[0],{id:'new duty',cover:'Changed label',absent:'Other label',origin:'automatic'});
  assert.equal(decision().canNotify,false);
  d.rows[0].absentId='different-person';
  assert.equal(decision().canNotify,true);
  d.rows[0].absentId=duty.absentId;
  d.rows[0].conditionalRules=[{text:'Private direction'}];
  assert.equal(decision().canNotify,true);
  assert.doesNotMatch(decision().summary,/Private/);
});
test('Group-only shared relief and combined class both remain distinguishable',()=>{
  const d=source({assigned:true});
  Object.assign(d.rows[0],{period:2,charge:0,members:[{className:'1B'},{className:'Blue',groupOnly:true}]});
  const changed=morningDecision(morningMaterials(d).get('one'));
  assert.match(changed.summary,/Combined relief P2/);
  assert.match(changed.summary,/Music \+ Drama/);
  assert.match(changed.summary,/TG Blue/);
});
test('Absence markers and dismissed absences use original Classic attendance',()=>{
  for(const subject of ['Absent','#abs#','Absent — test','Music (dropped — swapped w/ a)']) {
    const d=source({moved:true,applied:{...base,subject}});
    const current=morningMaterials(d).get('one');
    assert.deepEqual(current.absentPeriods,[2]);
    assert.equal(morningDecision(current).canNotify,false);
  }
  const d=source({moved:true,absent:[2]});
  d.absences[0].deletedAt=date;
  assert.equal(morningDecision(morningMaterials(d).get('one')).canNotify,true);
});
test('Targeted correction is present scoped, and must survive an older unrelated receipt',()=>{
  const old=material({});
  const options={targetedCorrectionPeriods:[2],exposures:[{state:'sent',material:old}]};
  assert.equal(morningDecision(old,options).canNotify,true);
  assert.equal(morningDecision(material({absent:[2]}),options).canNotify,false);
});
test('All four cohorts, one output per identity, no joining on shared names',()=>{
  const d=source();
  d.links.clear(); d.day.staff=[]; d.day.lessons=[];
  d.day.baseline.staff=[]; d.day.baseline.lessons=[];
  for(const id of ['both','timetable','relief','neither']) {
    const alias='T'+id,baseline='B'+id;
    d.links.set(id,{alias,baseline,baselineTimes:periodTimes});
    d.day.staff.push({id:alias,name:'Same'});
    d.day.baseline.staff.push({id:baseline,name:'Same'});
    d.day.lessons.push({...base,teachers:[alias],venue:['both','timetable'].includes(id)?'Studio':base.venue});
    d.day.baseline.lessons.push({...base,teachers:[baseline]});
    if(['both','relief'].includes(id)) d.rows.push({...duty,coverStaffId:id});
  }
  const before=structuredClone(d);
  assert.deepEqual([...morningMaterials(d)].filter(([,m])=>morningDecision(m).canNotify).map(([key])=>key),['both','timetable','relief']);
  assert.deepEqual(d,before);
});
test('Potential contact text in a timetable field never enters a message',()=>{
  const decision=result({moved:true,applied:{...base,venue:'venue@example.invalid'}});
  assert.equal(decision.canNotify,true);assert.match(decision.summary,/See Roster/);
  assert.doesNotMatch(decision.summary,/@/);
});
test('No automatic resend after submission. Uncertain blocks even after a different visible release',()=>{
  const old=material({assigned:true}),next=material({moved:true});
  for(const state of ['sent','accepted','read','delivered','acknowledged','queued','uncertain','sending'])
    assert.equal(morningDecision(old,{exposures:[{state,material:old}]}).canNotify,false);
  assert.equal(morningDecision(next,{previous:next,exposures:[{state:'uncertain',material:old}]}).canNotify,false);
});
