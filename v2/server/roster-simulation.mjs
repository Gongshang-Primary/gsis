import {Problem} from './classes.mjs';
import {validReview} from '../public/roster-review-scope.js';
import {schoolInterval} from '../public/roster-period-time.js';
import {noticeRoster} from './suite-roster-storage.mjs';
import {staffBaseline} from './roster-staff-baseline.mjs';
import {verifiedAppliedGrid} from './roster-public-timetable.mjs';
import {appliedMembers} from './roster-stapler.mjs';
import {issuedClock} from './roster-duty-times.mjs';
import {preferences} from './wa-settings.mjs';
import {capReader} from './roster-caps.mjs';
import {providerAvailability} from './roster-availability.mjs';
import {verifiedContacts} from './roster-duty-accounts.mjs';
import {contactsVersion} from './contacts-source.mjs';
import {replay} from './roster-simulation-replay.mjs';

const valid=date=>validReview({reviewDate:date});
const stale=()=>new Problem('The source changed. Reload the simulation to start a new copy.',409);

// Complete the entire read inside the Suite transaction. The replay receives
// no storage, clock, provider, lease, queue, session or publication handles.
export function captureSimulation(storage,user,body,revision,now) {
  const {date,source,virtual,events,snapshot}=body;
  if (body.expectedRole!==user.role) throw new Problem('Refresh Roster to check access.',403);
  if (!valid(date) || !valid(virtual) || !['baseline','applied'].includes(source) || !Array.isArray(events))
    throw new Problem('Choose a source, school date and simulation date.');
  const sql={readOnly:true,exec(statement,...args){
    if (!/^\s*SELECT\b/i.test(statement)) throw new Problem('This source cannot be read in a simulation.',409);
    return storage.exec(statement,...args);
  }};
  const tables=new Set([...sql.exec("SELECT name FROM sqlite_master WHERE type='table'")].map(r=>r.name));
  const records=tables.has('suite_roster_data') ? noticeRoster(sql,date,date) : {};
  if (user.role!=='admin' && !(['user','power'].includes(user.role) && records.onDuty?.[date]?.includes(user.email)))
    throw new Problem('Choose a date you manage as Duty SMC.',403);
  if (body.revision!==revision || ((events.length || body.review!==undefined || body.releasePreview!==undefined) && !snapshot)) throw stale();
  const saved=records.days?.[date];
  if (!saved || saved.date!==date || saved.verified===false || saved.schoolDay===false)
    throw new Problem('Choose a verified school day with a saved timetable.',409);
  const configuration=preferences(sql);
  const starts=configuration.timing.periodStarts;
  const times=Array.from({length:17},(_,period)=>schoolInterval(starts,period));
  const issued=issuedClock(sql,records,date);
  if (times.some(t=>!t) || issued && !issued.times?.length)
    throw new Problem('Check the school clock and earlier published times first.',409);
  const grid=saved.staplerDate===date && verifiedAppliedGrid(sql,saved,source==='applied');
  const baseline=staffBaseline(sql,date);
  // Copy the dated policy, employment and R evidence only. No real reports,
  // agreements, protected cells, recipients or published rows enter replay.
  let day={date,policy:saved.policy,staff:saved.staff,assignments:[],absences:[],started:''};
  if (source==='baseline') {
    if (!baseline) throw new Problem('No verified upload or reuse for this date.',409);
    const ids=new Set(baseline.day.staff.map(person=>person.id));
    const staff=day.staff.filter(p=>ids.has(p.id) || p.group==='Daily ad hoc');
    if (staff.filter(p=>ids.has(p.id)).length!==ids.size)
      throw new Problem('Some baseline teachers have no dated staff record. Review the source.',409);
    day={...day,staff,lessons:baseline.day.lessons};
  } else {
    const members=grid && appliedMembers(sql,date);
    if (!members?.size || times.some((time,p)=>time!==grid.times[p]))
      throw new Problem('No verified applied grid with matching bells. A saved or confirmed plan is separate.',409);
    day={...day,lessons:saved.lessons,staplerDate:date,appliedRecess:saved.appliedRecess};
  }
  if (saved.recess) day.recess={baseName:saved.recess.baseName,
    activations:saved.recess.activations.filter(a=>a.from<=date && a.to>=date)
      .map(a=>({...a,from:virtual,to:virtual}))};
  day.formClasses=saved.formClasses;
  day.baselineRecess=saved.baselineRecess;
  const projected=providerAvailability(sql,[])(day);
  // A duty officer may not see the other six days of this week. As in
  // peer selection, withhold guarded openings instead of exposing loads.
  const caps=capReader(sql,user.role!=='admin')(projected);
  // A teacher offer has the teacher's weekly visibility even when the
  // operator running a rehearsal can also review restricted publications.
  const peerStaff=user.role==='admin' ? capReader(sql,true)(projected).day.staff : caps.day.staff;
  const deploy=tables.has('publications') ? [...sql.exec('SELECT MAX(rowid) AS edition FROM publications')][0].edition : null;
  const directory=tables.has('contacts_source') ? contactsVersion(sql) : null;
  const evidence={date,virtual,revision,source,deploy,contacts:directory?.revision ?? null,
    appliedVersion:grid?.version || null,week:baseline?.dates.find(d=>d.date===date)?.week || null,
    settings:configuration.revision,withheld:caps.withheld,times};
  const directoryLinks=verifiedContacts(sql);
  const verified=new Set(directoryLinks.values());
  // Only the saved starting grid can support a comparison after Apply.
  // Resolve its aliases against the original account link here. No real
  // email address or link crosses into the isolated rehearsal.
  const original=[];
  if (grid?.original && tables.has('stapler_grid_accounts')) {
    for (const {staff:id,email,detail} of sql.exec(
      'SELECT staff,email,detail FROM stapler_grid_accounts WHERE day=? AND version=?',date,grid.version)) {
      if (!id || directoryLinks.get(email)!==id) continue;
      const {baseline:alias,baselineTimes}=JSON.parse(detail);
      if (!alias || !Array.isArray(baselineTimes)) continue;
      original.push({id,baselineTimes,baselineSource:grid.baselineSource,
        baseline:grid.original.lessons.filter(l=>l.teachers.includes(alias))});
    }
  }
  const accounts=day.staff.filter(p=>verified.has(p.id)).map(p=>p.id);
  const notifications={enabled:configuration.enabled,reminderMinutes:configuration.timing.reminderMinutes,
    escalationMinutes:configuration.timing.escalationMinutes,summaryTimes:configuration.smcSummaryTimes};
  const input={accounts,original,peerStaff,notifications,day:{...caps.day,date:virtual,...(source==='applied' && {staplerDate:virtual})},
    issued:issued && {...issued,date:virtual},starts,evidence};
  return async()=>{
    // No application state persists between requests. Refuse to replay a
    // local sequence against any changed inputs, even with the same revision.
    const bytes=new TextEncoder().encode(JSON.stringify([input,directory?.epoch]));
    const digest=await crypto.subtle.digest('SHA-256',bytes);
    const key=btoa(String.fromCharCode(...new Uint8Array(digest)));
    if (snapshot!==undefined && snapshot!==key) throw stale();
    return {simulation:true,...evidence,snapshot:key,capturedAt:now,...replay(input,events,body.actor,body.review,body.releasePreview)};
  };
}
