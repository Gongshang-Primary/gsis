import test from 'node:test';
import assert from 'node:assert/strict';
import { admin,quotaFixture,monday as date } from './roster-quota-fixture.mjs';
import { readRoster,writeRoster } from '../server/suite-roster-storage.mjs';
import { savePreferences,preferences } from '../server/wa-settings.mjs';
import { publishedTimes } from '../server/roster-duty-times.mjs';
import { runScheduledDraft } from '../server/suite-roster-scheduler.mjs';
import { freezeStarted,run } from '../public/suite-roster-policy.js';
import { clockReview,lockStarts } from '../public/roster-issued-hours.js';

const at = time => Date.parse(date+'T'+time+':00+08:00');
const colleague={role:'user',email:'colleague@gsps.edu.sg'};
function fixture(t,visible=true,periods='3,5',initial={}) {
  t.mock.timers.enable({apis:['Date'],now:at('05:00')});
  const {close,suite,sql,publish}=quotaFixture();
  t.after(close);
  sql.exec('UPDATE wa_settings SET enabled=0');
  sql.exec("INSERT INTO suite_documents VALUES('roster',1,'{}')");
  function clocks(changes) {
    const settings=preferences(sql);
    Object.assign(settings.timing.periodStarts,changes);
    savePreferences(sql,settings);
  }
  clocks(initial);
  const id=publish(date,'7',visible,periods);
  const state=(user=admin)=>suite.run('roster','state',user);
  const save=(user,data)=>suite.run('roster','save',user,{revision:1,expectedActor:user.email,data});
  const release=(user,period=3)=>save(user,{releaseAbsence:{date,id:'away',periods:[period],confirmed:true}});
  return {state,save,sql,id,clocks,release};
}

for (const visible of [false,true]) test('Self release respects the saved clock without exposing hidden records · visible '+visible,t=>{
  const {state,sql,id,clocks,release}=fixture(t,visible);
  clocks({3:'08:45',4:'09:20'});
  t.mock.timers.setTime(at('08:29'));
  assert.deepEqual(state(colleague).timetableAbsences[0].periods,[3,5]);
  t.mock.timers.setTime(at('08:30'));
  const own=state(colleague);
  assert.deepEqual(own.timetableAbsences[0].periods,[5]);
  assert.equal(own.issuedClock,undefined);
  if (!visible) {
    assert.equal(publishedTimes(sql,id),undefined);
    assert.equal(own.data.published[date],undefined);
    assert.doesNotMatch(JSON.stringify(own),new RegExp(id));
  }
  assert.throws(()=>release(colleague),{status:409});
  release(colleague,5);
  const data=readRoster(sql);
  assert.deepEqual(data.published[date].map(r=>r.period),[3]);
  assert.equal(data.visibility[date],visible);
  assert.deepEqual(state(colleague).timetableAbsences,[]);
});

test('An earlier current start also locks the period',t=>{
  const {state,clocks,release}=fixture(t);
  clocks({3:'08:15'});
  t.mock.timers.setTime(at('08:15'));
  assert.deepEqual(state().timetableAbsences[0].periods,[5]);
  assert.throws(()=>release(admin),{status:409});
});

test('A legacy publication uses school hours with a warning. A damaged clock cannot reopen cover',t=>{
  const {state,sql,id,release}=fixture(t);
  t.mock.timers.setTime(at('08:10'));
  sql.exec("UPDATE roster_logs SET detail=json_set(detail,'$.periodTimes[3]','09:00 to 09:15') WHERE id=?",id);
  assert.deepEqual(state().timetableAbsences,[]);
  assert.throws(()=>release(admin),{status:409});
  sql.exec("UPDATE roster_logs SET detail=json_remove(detail,'$.periodTimes') WHERE id=?",id);
  const before=state();
  assert.match(clockReview(date,before.periodStarts,before.issuedClock),/not recorded/);
  assert.deepEqual(state().timetableAbsences[0].periods,[3,5]);
  t.mock.timers.setTime(at('08:30'));
  assert.throws(()=>release(admin),{status:409});
  release(admin,5);
  assert.equal(publishedTimes(sql,readRoster(sql).archive.at(-1).id),undefined);
});

test('The worker and officer freeze the same issued periods on auto relief and fill gaps',t=>{
  const {state,clocks,save}=fixture(t);
  clocks({3:'08:45',4:'09:20'});
  t.mock.timers.setTime(at('08:35'));
  const {data,issuedClock,periodStarts}=state();
  const given=lockStarts(date,periodStarts,issuedClock);
  assert.equal(given[3],'08:30');
  assert.equal(given[4],'09:20');
  assert.equal(lockStarts('2099-01-06',periodStarts,issuedClock),periodStarts);
  function draft(mode,hours) {
    const result=run(freezeStarted(data.days[date],hours),crypto.randomUUID(),mode,new Date().toISOString());
    return {...data,days:{[date]:result.day},runs:[result.report]};
  }
  for (const mode of ['auto','fill-only'])
    assert.throws(()=>save(admin,draft(mode,periodStarts)),/Run does not match/);
  save(admin,draft('auto',given));
});

test('The scheduled draft cannot fill a started published gap after changing P0',t=>{
  const {clocks,sql}=fixture(t,true,'0,2',{0:'06:20'});
  const data=readRoster(sql);
  data.days[date].assignments=[];
  writeRoster(sql,data);
  clocks({0:'07:00'});
  assert.equal(runScheduledDraft(sql,at('06:29')),true);
  const after=readRoster(sql);
  assert.equal(after.days[date].started,'0');
  assert.ok(after.days[date].assignments.every(a=>a.demandId!=='one_0:contact1'));
  assert.deepEqual(after.published,data.published);
});

test('P16 in the absence picker agrees with the published end at midnight',async ()=>{
  const {periodTime,schoolInterval}=await import('../public/roster-period-time.js');
  const starts={16:'23:50'};
  assert.deepEqual(periodTime(16,starts),['23:50','24:00']);
  assert.equal(periodTime(16,starts).join(' to '),schoolInterval(starts,16));
  assert.deepEqual(periodTime(16,{16:'15:10'}),['15:10','15:40']);
});
