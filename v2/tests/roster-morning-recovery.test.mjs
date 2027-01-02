import test from 'node:test';
import assert from 'node:assert/strict';
import {school,date} from './roster-morning-school.mjs';
import {display} from '../public/suite-roster-policy.js';
import {verifyRestore} from '../scripts/roster-recovery-checks.mjs';

// Synthetic SQLite records from Apply and two reviewed publications. No
// WhatsApp dispatch or transport is needed to exercise a real exposure.
async function fixture(t) {
  const s=school(t);
  s.apply(s.move);
  s.absence();
  const issue=async()=>{
    const {release}=await s.preview();
    s.publish(release);
    return release.id;
  };
  const first=await issue();
  for (const id of ['move','both']) await s.ack(id,first);
  const data=s.read(),day=data.days[date];
  day.assignments=[];
  day.absences=day.absences.filter(row=>row.staff!=='away');
  s.write(data);
  const removed=await issue();
  return {...s,first,removed,issue};
}

const readOrigins=s=>new Map(JSON.parse(s.sql.exec('SELECT origins FROM roster_duty_basis WHERE day=?',date)[0].origins));
function change(s,edit) {
  const map=readOrigins(s);
  edit(map.get('both'),map);
  s.sql.exec('UPDATE roster_duty_basis SET origins=? WHERE day=?',JSON.stringify([...map]),date);
}
const verify=s=>verifyRestore(s.db,()=>{});

test('A restored combined release retains its owner, exposure and final relief cancellation',async t=>{
  const s=await fixture(t);
  await s.issue();
  const before=readOrigins(s);
  assert.equal(before.get('both').coverCancelledBy,s.removed);
  assert.deepEqual(before.get('both').morning.seen.reliefPeriods,[4]);
  assert.deepEqual(before.get('both').morning.material.reliefPeriods,[]);
  const result=verify(s);
  assert.equal(result.currentRoundTrip,true);
  assert.equal(result.publications,3);
  assert.deepEqual(readOrigins(s),before);
  assert.equal(s.own('move').acknowledged,true);
  assert.equal(s.own('both').acknowledged,false);
  assert.equal(globalThis.fetch.mock.callCount(),0);
});

const damaged=[
  ['morning material from another teacher',s=>change(s,o=>o.morning.material.staff='move')],
  ['morning evidence from a different date',s=>change(s,o=>o.morning.material.date='2030-03-03')],
  ['earlier exposure from another teacher',s=>change(s,o=>o.morning.seen.staff='cover')],
  ['incomplete recorded school hours',s=>change(s,o=>o.morning.material.signature='[]')],
  ['clock inconsistent with recorded period',s=>change(s,o=>{
    const cells=JSON.parse(o.morning.material.signature);
    cells[2][0]='08:01 to 08:30';
    o.morning.material.signature=JSON.stringify(cells);
  })],
  ['relief not in this release',s=>change(s,o=>o.morning.material.reliefPeriods=[4])],
  ['duplicate changed period',s=>change(s,o=>o.morning.material.timetablePeriods=[2,2,3])],
  ['missing personal timetable flag',s=>s.sql.exec("UPDATE roster_personal_links SET detail=json_remove(detail,'$.timetableChanged') WHERE publication=? AND staff='move'",s.removed)],
  ['unexpected personal timetable flag',s=>s.sql.exec("UPDATE roster_personal_links SET detail=json_set(detail,'$.timetableChanged',json('true')) WHERE publication=? AND staff='still'",s.removed)],
  ['missing current morning receipt',s=>change(s,(_,map)=>map.delete('move'))],
  ['missing current personal link',s=>s.sql.exec("DELETE FROM roster_personal_links WHERE publication=? AND staff='move'",s.removed)],
  ['mismatched current account',s=>s.sql.exec("UPDATE roster_personal_links SET email='other@gsps.edu.sg' WHERE publication=? AND staff='move'",s.removed)],
  ['unknown cancellation release',s=>change(s,o=>o.coverCancelledBy=crypto.randomUUID())],
  ['cancellation referring to a release that still assigned the duty',s=>change(s,o=>o.coverCancelledBy=s.first)],
  ['cancellation for a teacher never assigned',s=>change(s,(_,map)=>map.get('move').coverCancelledBy=s.removed)],
  ['removed final cancellation reference',s=>change(s,o=>delete o.coverCancelledBy)],
  ['false acknowledgment for a teacher with no published work',s=>s.sql.exec("INSERT INTO wa_ack VALUES(?,'still',?)",s.removed,Date.now())],
  ['changed summary with unchanged underlying timetable',s=>change(s,o=>o.morning.summary='Unrelated private instruction')],
];

test('Offline recovery rejects inconsistent combined notice evidence',async t=>{
  const s=await fixture(t);
  assert.equal(verify(s).currentRoundTrip,true);
  for (const [name,damage] of damaged) await t.test(name,()=>{
    s.db.exec('SAVEPOINT probe');
    try {
      damage(s);
      assert.throws(()=>verify(s));
    } finally {
      s.db.exec('ROLLBACK TO probe; RELEASE probe');
    }
  });
});

for (const mode of ['no timetable alerts','first issue','quiet restoration','inactive exposure','interim absence','fresh cover'])
  test('Recovery reads legitimate morning evidence for '+mode,async t=>{
    const s=school(t);
    s.apply(s.move);
    s.absence();
    if (mode==='no timetable alerts') s.category(false);
    const issue=async()=>{
      const {release}=await s.preview();
      s.publish(release);
      return release.id;
    };
    const first=await issue();
    if (mode==='no timetable alerts') {
      await s.ack('both',first);
      assert.equal(readOrigins(s).get('both').morning,undefined);
    }
    if (['quiet restoration','inactive exposure'].includes(mode)) {
      await s.ack('move',first);
      s.apply(l=>l.subject==='Art'?{...l,periods:'6'}:l);
      if (mode==='inactive exposure') s.category(false);
      s.publish({noticeMode:'quiet',id:crypto.randomUUID()});
      const evidence=readOrigins(s).get('move').morning;
      assert.equal(evidence.active,mode==='quiet restoration');
      assert.equal(evidence.seen.staff,'move');
    }
    if (mode==='interim absence') {
      await s.ack('both',first);
      const data=s.read(),day=data.days[date];
      day.assignments=[];
      day.absences=[{id:'b',staff:'both',periods:'3'}];
      s.write(data);
      const partial=await issue();
      await s.ack('both',partial);
      s.apply(l=>l.subject==='Drama'?{...l,periods:'2'}:l);
      const changed=s.read();
      changed.days[date].absences=[];
      s.write(changed);
      await issue();
      assert.match(readOrigins(s).get('both').morning.summary,/Restored P3/);
    }
    if (mode==='fresh cover') {
      const data=s.read(),day=data.days[date];
      day.assignments=[];
      day.absences=[];
      s.write(data);
      await issue();
      s.absence();
      await issue();
      assert.equal(readOrigins(s).get('both').coverCancelledBy,undefined);
    }
    assert.equal(verify(s).currentRoundTrip,true);
  });

test('A later Apply and changed directory do not rewrite released morning records',async t=>{
  const s=await fixture(t);
  const before=readOrigins(s);
  s.apply(l=>l.subject==='Art'?{...l,periods:'9'}:l);
  s.contact('move',{email:'different@gsps.edu.sg'});
  const data=s.read();
  data.visibility[date]=false;
  s.write(data);
  assert.equal(verify(s).currentRoundTrip,true);
  assert.deepEqual(readOrigins(s),before);
});

test('A confirmed report without instructions can be recovered for a combined release',async t=>{
  const s=school(t);
  s.apply(s.move);
  const alias=s.who('away').email;
  const {rows}=s.run('report',{revision:s.revision(),requestId:crypto.randomUUID(),
    absenceEntry:{date,alias,periods:[4,5],instructionsNA:true}});
  const id=rows.find(row=>row.email===alias).id;
  s.run('save',{revision:s.revision(),data:{confirmRelief:{id,date,staffId:'away',periods:[4,5],confirmed:true}}});
  const data=s.read(),day=data.days[date];
  day.assignments=display(day).map(row=>({demandId:row.id,staffId:row.period===4?'both':'cover',origin:'manual'}));
  s.write(data);
  const {release}=await s.preview();
  s.publish(release);
  assert.equal(s.own('both').periods[0].instruction,'Instructions not applicable.');
  const detail=(id,staff)=>JSON.parse(s.sql.exec('SELECT detail FROM roster_personal_links WHERE publication=? AND staff=?',id,staff)[0].detail);
  assert.equal(verify(s).currentRoundTrip,true);
  await s.ack('both',release.id);
  s.run('save',{revision:s.revision(),data:{releaseAbsence:{date,id:day.absences[0].id,periods:[4],confirmed:true}}});
  const latest=s.read().archive.at(-1);
  assert.equal(detail(latest.id,'both').omissions,undefined);
  assert.equal(s.own('both').acknowledged,false);
  assert.equal(s.own('both').timetableChanged,true);
  assert.deepEqual(detail(latest.id,'cover').omissions,detail(release.id,'cover').omissions);
  assert.equal(s.own('cover').periods[0].instruction,'Instructions not applicable.');
  // Existing releases written before pruning retained the original omission.
  const restoreDetail=link=>s.sql.exec('UPDATE roster_personal_links SET detail=? WHERE staff=? AND publication=?',
    JSON.stringify(link),'both',latest.id);
  const link=detail(latest.id,'both');
  restoreDetail({...link,omissions:detail(release.id,'cover').omissions});
  assert.throws(()=>verify(s));
  restoreDetail({...link,omissions:detail(release.id,'both').omissions});
  assert.equal(verify(s).currentRoundTrip,true);
});

for (const revised of [false,true]) test('Releasing only P4 preserves an unchanged teacher timetable and acknowledgment'+(revised?' after a newer Apply':''),async t=>{
  const s=school(t);
  s.apply(s.move);
  s.absence();
  const {release}=await s.preview();
  s.publish(release);
  const receipt=await s.ack('move',release.id);
  if (revised) s.apply(l=>l.subject==='Art'?{...l,periods:'9'}:l);
  const before=s.read().days[date];
  const id=before.absences.find(row=>row.staff==='away').id;
  s.run('save',{revision:s.revision(),data:{releaseAbsence:{date,id,periods:[4],confirmed:true}}});
  const latest=s.read().archive.at(-1);
  assert.notEqual(latest.id,release.id);
  const own=s.own('move');
  assert.equal(own?.publication,latest.id);
  assert.equal(own.timetableChanged,true);
  assert.equal(own.acknowledgedAt,receipt.acknowledgedAt);
  assert.equal(verify(s).currentRoundTrip,true);
  const visible=s.daily('move',{publication:latest.id}).daily.modified.cells;
  assert.equal(visible[7][0],'Art');
  assert.equal(visible[9][0],'');
  const next=await s.preview();
  assert.equal(next.messages.some(m=>m.name==='Fixture move'),revised);
});
const further=[
 ['all current basis evidence missing',s=>s.sql.exec('DELETE FROM roster_duty_basis')],
 ['basis points at earlier visible release',s=>s.sql.exec('UPDATE roster_duty_basis SET publication=?',s.first)],
 ['claimed shown with outstanding correction',s=>change(s,o=>o.morning.alreadyShown=true)],
 ['inactive timetable flagged as current for a different staff member',s=>change(s,(_,map)=>{map.get('cover').morning={active:false,seen:map.get('move').morning.seen}})],
 ['same format material shown in place of unassigned lesson',s=>change(s,o=>{const cells=JSON.parse(o.morning.material.signature);cells[7][1]=['Drama','2A','',''];o.morning.material.signature=JSON.stringify(cells)})],
 ['undelivered extra changed period absent from summary',s=>change(s,o=>o.morning.material.timetablePeriods.push(13))],
 ['missing all current changed periods despite live timetable change',s=>change(s,o=>o.morning.material.timetablePeriods=[])],
 ['changed historical assignment is not same exposure',s=>change(s,o=>{const cells=JSON.parse(o.morning.seen.signature);cells[4][2][0]=['still'];o.morning.seen.signature=JSON.stringify(cells)})],
 ['missing current active release details',s=>change(s,o=>delete o.morning.material)],
 ['changed historical membership in personal timetable',s=>s.sql.exec("UPDATE roster_personal_links SET email='different@gsps.edu.sg' WHERE publication=? AND staff='both'",s.first)],
];
test('Recovery checks the released cells and previous exposure against issued personal links',async t=>{
 const s=await fixture(t);
 for(const [name,damage] of further) await t.test(name,()=>{
  s.db.exec('SAVEPOINT second');
  try {damage(s);assert.throws(()=>verify(s))}
  finally {s.db.exec('ROLLBACK TO second; RELEASE second')}
 })
});
