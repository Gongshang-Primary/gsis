import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { readRoster } from '../server/suite-roster-storage.mjs';
import { runScheduledDraft } from '../server/suite-roster-scheduler.mjs';
import { calculateQuotas } from '../public/roster-quota.js';
import { quotaPreview } from '../public/suite-quota.js';
import { display, freezeStarted, inspectCapacity, run, schedule, withReliefExclusions } from '../public/suite-roster-policy.js';
import { reportedAway } from '../public/roster-confirm.js';

export const date='2027-01-04', sunday='2027-01-03', provider='staffB', absent='staffA';
export const admin={role:'admin',email:'admin@gsps.edu.sg'};
export const duty={role:'user',email:'duty@gsps.edu.sg'};
export const colleague={role:'user',email:'provider@gsps.edu.sg'};
const at=(day,time)=>Date.parse(day+'T'+time+':00+08:00');

// Only publication and contact records are seeded. Import, Apply R, absence,
// approval, automatic allocation and publication all use the Suite contract.
export function defaultSchool(t,{employment='',required=2,busy=3,listed=true,stapler=false}={}) {
  t.mock.timers.enable({apis:['Date'],now:at(sunday,'15:50')});
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec(q,...args) {
    const rows=db.prepare(q).all(...args);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  const suite=new Suite(sql,{ADMIN_EMAILS:admin.email+',second@gsps.edu.sg'});
  db.exec('CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const plan={
    name:'Synthetic staff',revision:3,
    teachers:['A','B'].map((id,i)=>({id,staffId:'staff'+id,status:'Deploy',ttbName:'Teacher '+id,
      employmentIds:i && employment ? 'special' : ''})),
    groups:employment ? [{id:'special',short:employment,employment:true}] : [],
    subjects:[{id:'EL',short:'EL'}],loads:[{level:'P1',EL:'10'}],
    ip:{assignments:['A','B'].map(id=>({rowId:'1'+id,teacherId:id,level:'P1',subjectId:'EL'}))},
  };
  const deploy=()=>sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify(plan));
  deploy();
  for (const p of plan.teachers) sql.exec('INSERT INTO contact_profiles VALUES(?,?)',p.staffId,
    JSON.stringify({directoryName:p.ttbName,directoryStatus:'Active',
      email:p.staffId===provider ? colleague.email : 'absent@gsps.edu.sg'}));
  function transaction(fn) {
    db.exec('BEGIN');
    try {const out=fn();db.exec('COMMIT');return out;}
    catch(error) {db.exec('ROLLBACK');throw error;}
  }
  const state=(user=admin)=>suite.run('roster','state',user);
  const read=()=>readRoster(sql);
  const send=(data,ctx=state(),extra={})=>transaction(()=>suite.run('roster','save',ctx.user,{
    expectedActor:ctx.user.email,expectedRole:ctx.user.role,revision:ctx.revision,data,...extra,
  }));
  const edit=(change,user=admin)=>{
    const ctx=state(user);
    change(ctx.data.days[date],ctx.data,ctx);
    return send(ctx.data,ctx);
  };
  const lessons=[{id:'absent',className:'1A',subject:'EL',periods:String(required),teachers:[absent]}];
  if(listed && busy!=null) lessons.push({id:'busy',className:'1B',subject:'EL',periods:String(busy),teachers:[provider]});
  function fromStapler() {
    const revision=state().revision;
    const call=body=>transaction(()=>suite.run('roster','stapler',admin,{
      expectedActor:admin.email,expectedRole:admin.role,date,revision,...body,
    }));
    const start=call({action:'acquire',version:0,blank:true});
    assert.deepEqual(start.staff.map(row=>row.name),['Teacher A','Teacher B']);
    const guard=({version})=>({version,token:start.token});
    const saved=call({action:'save',...guard(start),lessons:lessons.map((lesson,i)=>({
      ...lesson,teachers:[start.staff[i].id],
    }))});
    const confirmed=call({action:'confirm',...guard(saved)});
    return send({applyStapler:{date,revision,...guard(confirmed),reviewedStarts:confirmed.schoolPeriodStarts}});
  }
  const imported=stapler ? fromStapler() : send({deployRevision:state().quotaInputs.revision,importBaseline:{
    date,week:'single',maxPeriod:16,staffIds:listed ? [absent,provider] : [absent],lessons,
  }});
  assert.equal(imported.data.days[date].staff[0].available,'');
  const ctx=state(),inputs=ctx.quotaInputs;
  const rows=calculateQuotas(inputs);
  const applied=quotaPreview(rows,ctx.data.days[date],inputs.weeklyGivenByDate,{add:true});
  assert.ok(Number(applied.day.staff.find(p=>p.id===provider).quota)>0,'fixture needs real positive R');
  ctx.data.days[date]=applied.day;
  send(ctx.data,ctx,{quotaReview:{edition:inputs.revision,revision:ctx.revision,date}});
  send({onDuty:{[date]:[duty.email]}});
  edit(day=>{
    day.absences=[{id:'confirmed',staff:absent,periods:String(required)}];
  });
  function approve(approved) {
    const ctx=state(),{id,name,group}=ctx.data.days[date].staff.find(p=>p.id===provider);
    return send({workingPeriods:{date,edition:ctx.quotaInputs.revision,revision:ctx.revision,
      bells:Array.from({length:17},(_,i)=>ctx.periodStarts[i]),confirmed:true,updates:[{id,name,group,approved}]}},ctx);
  }
  function planning(ctx) {
    const day=ctx.data.days[date];
    const away=reportedAway(day,ctx.data.absenceCalendar,ctx.absenceContacts,ctx.periodStarts);
    const view=withReliefExclusions(away.length ? {...day,reportedAway:away} : day,
      {blocked:new Set(ctx.reliefExclusions),datedOnly:new Set(ctx.datedReliefOnly),
        defaults:ctx.reliefDefaults?.[day.date]});
    return freezeStarted(view,ctx.periodStarts);
  }
  function capacity(user=admin,period=required) {
    const day=planning(state(user));
    return inspectCapacity(schedule(day),day.policy,[period]).periods[0];
  }
  const allocate=(user=admin,mode='auto')=>edit((_,data,ctx)=>{
    const result=run(planning(ctx),crypto.randomUUID(),mode,new Date().toISOString(),
      key=>ctx.quotaInputs?.weeklyGivenByDate?.[key]);
    const {reportedAway,reliefExclusions,reliefDefaults,...persisted}=result.day;
    data.days[date]=persisted;
    data.runs.push(result.report);
  },user);
  const report=()=>transaction(()=>suite.run('roster','report',colleague,{
    revision:state(colleague).revision,expectedActor:colleague.email,expectedRole:colleague.role,
    requestId:crypto.randomUUID(),absenceEntry:{alias:'provider',date,periods:[required]},
  }));
  const publish=()=>edit((day,data)=>{
    const rows=display(day);
    (data.archive ??= []).push({id:crypto.randomUUID(),date,at:new Date().toISOString(),rows});
    (data.published ??= {})[date]=rows;
    (data.visibility ??= {})[date]=true;
  });
  const wake=(day=sunday,time='16:00')=>{
    const now=at(day,time);
    t.mock.timers.setTime(now);
    return transaction(()=>runScheduledDraft(sql,now));
  };
  return {state,read,send,edit,sql,suite,plan,deploy,approve,capacity,allocate,report,publish,wake};
}
