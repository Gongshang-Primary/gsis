import { Problem } from './classes.mjs';
import { contacts } from './wa.mjs';
import { preferences } from './wa-settings.mjs';
import { confirmationDay, readRoster } from './suite-roster-storage.mjs';
import { absenceDirectory, providerAvailability } from './roster-availability.mjs';
import { withPeerReservations } from './roster-exchange.mjs';
import { previewRelief } from '../public/roster-confirm.js';
import { schedule, periods } from '../public/suite-roster-policy.js';
import { matches } from '../public/suite-roster-engine.js';
import { lessonDetails, combinationDetails, lessonScope } from '../public/roster-arrangements.js';

const empty = message => ({name:'', lessons:[], colleagues:[], message});

export function arrangementPreview(sql,user,{date,email,periods:requested,reportId}) {
  if (typeof date!=='string' || !/^20\d\d-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0,10)!==date || typeof email!=='string' ||
      !/^[a-z0-9][a-z0-9._-]*@gsps\.edu\.sg$/i.test(email) ||
      !Array.isArray(requested) || requested.length>17 || !requested.every(p=>Number.isInteger(p) && p>=0 && p<=16))
    throw new Problem('Check the teacher, date and periods.');
  email=email.toLowerCase();
  const data=confirmationDay(sql,date)?.data ?? readRoster(sql);
  if (user.email!==email && !['admin','power'].includes(user.role) && !data.onDuty?.[date]?.includes(user.email))
    throw new Problem('You cannot review this report.',403);
  const saved = reportId !== undefined;
  if (saved) {
    const report = data.absenceCalendar?.find(r => r.id === reportId && r.date === date && r.email === email);
    if (!report || report.reliefRequired === false || !report.periods?.length ||
        JSON.stringify(report.periods) !== JSON.stringify(requested))
      throw new Problem('This report changed. Refresh before editing instructions.',409);
  }
  const locked = 'These periods are unavailable or already confirmed. Use Lesson cover for confirmed relief.';
  const day=data.days?.[date];
  if (!day?.lessons?.length || day.schoolDay===false) return empty('No active timetable for this date.');
  const profiles=contacts(sql);
  const directory=absenceDirectory(sql,profiles,[day]);
  const starts=preferences(sql).timing.periodStarts;
  const project=providerAvailability(sql,data.absenceCalendar || [],profiles);
  let preview;
  try {
    preview=previewRelief({date,email,periods:requested},day,directory,starts);
  } catch {
    return empty(saved ? locked : 'No eligible lessons. Check the teacher, date and selected periods.');
  }
  if (saved && (preview.selected.length !== requested.length || data.visibility?.[date] ||
      data.exchange?.proposals?.some(p => p.date === date && p.reportId === reportId))) return empty(locked);
  if (!preview.lessons.length) return empty('No lessons need relief for these periods.');
  const lessons=preview.lessons.map(d=>({id:d.lessonId,period:d.period,subject:d.subject,className:d.classId,venue:d.venueId || '',
    ...(d.groupOnly && {groupOnly:true}),
    ...(d.members && {members:d.members.map(({className,groupOnly})=>({className,...(groupOnly && {groupOnly:true})}))})}));
  const state=schedule(project(preview.draft));
  const reservations=withPeerReservations({...data,days:{[date]:day}},starts,Date.now(),project).days[date].peerReservations || [];
  // Build a public timetable per colleague. Never return staff records, absence details or assignments.
  const rows=new Map();
  for (const l of day.lessons) {
    if (l.suspended) continue;
    for (const id of l.teachers) {
      if (!rows.has(id)) rows.set(id,[]);
      for (const period of periods(l.periods)) rows.get(id).push({
        id:l.id,period,subject:l.subject,className:l.className,venue:l.venue || '',...(l.groupOnly && {groupOnly:true}),
      });
    }
  }
  const names=new Map(day.staff.map(p=>[p.id,p.name]));
  const colleagues=[];
  for (const person of state.staff) {
    const id=person.staffId;
    if (!person.eo || id===preview.staff.id) continue;
    const timetable=(rows.get(id) || []).sort((a,b)=>a.period-b.period);
    const available=[], combine=[];
    for (const {period} of lessons) {
      if (!person.available.includes(period) ||
          state.absences.some(a=>a.staffId===id && a.periods.includes(period)) ||
          state.assignments.some(a=>a.staffId===id && a.period===period) ||
          reservations.some(a=>a.staffId===id && a.periods.includes(period))) continue;
      const base=timetable.find(l=>l.period===period);
      if (!base) available.push(period);
      else if (base.className.trim() && !matches(base.subject,['BLK*','BLOCK','PD*','DUTY*','IMP'])) combine.push(period);
    }
    if (available.length || combine.length)
      colleagues.push({id,name:names.get(id),lessons:timetable,available,combine});
  }
  return {staffId:preview.staff.id,name:preview.staff.name,lessons,colleagues};
}

export function checkPlan(view,items) {
  const verified = new Map();
  for (const {period,lessonId,staffId,combine,lessonDetails:reviewed,combineDetails} of items) {
    const lesson=view.lessons.find(l=>l.period===period && l.id===lessonId);
    if (!lesson || ((reviewed!==undefined || lessonScope(lesson)) &&
        JSON.stringify(reviewed)!==JSON.stringify(lessonDetails(lesson))))
      throw new Problem('The lesson changed. Review your arrangements again.',409);
    const colleague=view.colleagues.find(c=>c.id===staffId);
    if ((staffId || combine) && !colleague?.[combine ? 'combine' : 'available'].includes(period))
      throw new Problem('The colleague is no longer available for this period. Review your arrangements again.',409);
    const other=combine && colleague.lessons.find(l=>l.period===period);
    if ((combineDetails!==undefined || (other && lessonScope(other))) &&
        (!other || JSON.stringify(combineDetails)!==JSON.stringify(combinationDetails(colleague,period))))
      throw new Problem('The colleague’s lesson changed. Review your arrangements again.',409);
    verified.set(period,lessonDetails(lesson));
  }
  return verified;
}
