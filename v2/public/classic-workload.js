import {schoolDay} from './classic-absences.js';
import {fromClassic} from './classic-plan.js';
import {dayLoads,projectedLoad} from './stapler-workload.js';

const unavailable=(reason='Refresh the plan to check the selected week.')=>
  ({workloadWarnings:[],workloadStatus:'Weekly workload unavailable. '+reason});

// Keep manager-only evidence outside the Classic plan, undo history and
// exports. Count the V2 rows that Save would receive, not visual ghosts or
// a Classic transfer inferred from the original position of a tile.
export function classicWorkload(data,plan,model) {
  if (data?.canApply!==true || data.initialised!==true || data.canViewPast || data.viewMode==='confirmed')
    return {workloadWarnings:[],workloadStatus:''};
  const week=data.weeklyLoad;
  if (!plan || plan.date!==data.date || week?.date!==data.date ||
      !Number.isSafeInteger(data.version) || data.version<0 || plan.v2Version!==data.version)
    return unavailable();
  if (week.reason) return unavailable(week.reason);
  if (!schoolDay(data,plan)) return unavailable('Use school periods to check the imported week.');
  if (!['odd','even','single'].includes(week.week) || (data.parity && data.parity!==week.week) ||
      !Array.isArray(week.staff) || !Array.isArray(week.categories)) return unavailable();
  const title={odd:'Odd week',even:'Even week',single:'Single week'}[week.week]+' · Weekly workload';
  if (!week.staff.length)
    return {workloadWarnings:[],workloadStatus:title+' · No configured caps for linked teachers.'};
  try {
    const names=new Map(data.staff.filter(p=>!p.guest).map(p=>[p.id,p.name.trim()]));
    const teachers=new Map(plan.teachers.map(t=>[t.staffId,t.name]));
    const seen=new Set();
    const {lessons}=fromClassic(plan,data,model);
    const loads=dayLoads(lessons,new Map(week.categories));
    const workloadWarnings=[];
    for (const person of week.staff) {
      const {alias,cap}=person, name=names.get(alias);
      if (!name || name!==teachers.get(alias) || seen.has(alias)) return unavailable();
      seen.add(alias);
      const result=projectedLoad(person,loads.get(alias));
      if (result.reason) workloadWarnings.push({name,code:'weekly-cap-unverified',reason:result.reason,
        ...(Number.isFinite(cap) ? {periodCap:cap} : {})});
      else if (result.exceeded)
        workloadWarnings.push({name,code:'weekly-cap-exceeded',weeklyTotal:result.total,periodCap:cap});
    }
    const missing=workloadWarnings.filter(w=>w.code==='weekly-cap-unverified').length;
    const status=[title,missing<week.staff.length && (workloadWarnings.length-missing)+' above cap',
      missing && missing+' unavailable'].filter(Boolean).join(' · ');
    return {workloadWarnings,workloadStatus:status+'. This draft replaces '+data.date+
      ' in the imported week. Linked relief is excluded. Regular teaching counts.'};
  } catch {
    return unavailable('Review the timetable and teacher links.');
  }
}
