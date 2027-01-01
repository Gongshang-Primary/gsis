import { periods } from './suite-roster-policy.js';
import { el } from './ui.js';

// Keep the legacy activity codes as fallbacks. A configured activity takes
// precedence, and an unfamiliar code cannot silently become a free period.
const teaching = new Set('EL ENG ENGLISH MA MATH MATHS MATHEMATICS SCI SCIENCE MT MTL HMT HMTL CL ML TL HCL HML HTL PE PHE ART MUSIC CCE RRP SDR FT FTT FTGP ASSEMBLY'.split(' '));
export function activityCode(value) {
  const code=String(value || '').toUpperCase().trim().replace(/\s+\((?:FOR|SWAPPED W\/) .+\)$/,'')
    .replace(/\s*\([^)]*\)\s*$/,'').trim();
  return code==='TTT' ? 'PD' : code;
}

function classify(subject,catalogue) {
  if (/^(?:Absent — .+|.+ \((?:absent|dropped) — .+\))$/i.test(subject)) return 'skip';
  const code=activityCode(subject);
  if (['BLK','BLOCK','RECESS','BREAK'].includes(code)) return 'skip';
  if (catalogue.has(code)) return catalogue.get(code);
  if (teaching.has(code) || /^FORM(?:\s|\d|$)/.test(code)) return 'teaching';
  if (['PD','DUTY','INVIGILATION'].includes(code)) return 'other';
  return 'unknown';
}

// The caller supplies one day at a time. A co-taught lesson consumes one
// period per teacher. Unresolved clashes cannot establish an exact workload.
export function dayLoads(lessons,catalogue) {
  const totals=new Map(), used=new Map();
  for (const row of lessons) {
    if (row.suspended || row.pit || row.mat || row.recess) continue;
    const type=classify(row.subject,catalogue), code=activityCode(row.subject);
    const slots=periods(row.periods,false);
    for (const [index,teacher] of row.teachers.entries()) {
      const original=row.coverFor?.[index];
      if (!totals.has(teacher)) {
        totals.set(teacher,{teaching:0,other:new Map()});
        used.set(teacher,new Set());
      }
      const counts=totals.get(teacher), seen=used.get(teacher);
      for (const period of slots) {
        if (seen.has(period)) counts.reason='Overlapping lessons need review.';
        seen.add(period);
        // Legacy accounts for a transferred slot as relief, separately
        // from a regular lesson. A co-teacher who stayed still counts.
        if (original && original!==teacher) continue;
        if (type==='teaching') counts.teaching++;
        if (type==='other') counts.other.set(code,(counts.other.get(code) || 0)+1);
        if (type==='unknown') counts.reason='An activity has no verified classification.';
      }
    }
  }
  return totals;
}

// Other weekdays already include the weekly reservations. Only excess
// printed periods of the same activity increase the total on this day.
export function projectedLoad(person,today) {
  if (person.reason || today?.reason) return {reason:person.reason || today.reason};
  if (!['teaching','total'].includes(person.basis) || !Number.isFinite(person.otherDays) ||
      !Number.isFinite(person.cap) || (person.basis==='total' && !Array.isArray(person.remaining)))
    return {reason:'Check the weekly cap and workload.'};
  let total=person.otherDays+(today?.teaching ?? 0);
  if (person.basis==='total') {
    const remaining=new Map(person.remaining);
    for (const [code,count] of today?.other || []) total+=Math.max(0,count-(remaining.get(code) || 0));
  }
  return {total,exceeded:total>person.cap};
}

export function weeklyLoadAdvisory(host,state,lessons,view) {
  if (!state.canApply || !state.initialised) return;
  const evidence=state.weeklyLoad;
  if (!evidence || evidence.date!==state.date || evidence.reason) {
    host.append(el('p','Weekly workload unavailable. '+(evidence?.reason || 'Refresh the plan to check the selected week.'),'hint'));
    return;
  }
  const title={odd:'Odd week',even:'Even week',single:'Single week'}[evidence.week]+' · Weekly workload';
  if (!evidence.staff.length) {
    host.append(el('p',title+' · No configured caps for linked teachers.','hint'));
    return;
  }
  let counts;
  try { counts=dayLoads(lessons,new Map(evidence.categories)); }
  catch {
    host.append(el('p',title+' unavailable. Check lesson periods.','ops-warning'));
    return;
  }
  const names=new Map(state.staff.filter(p=>!p.guest).map(p=>[p.id,p.name]));
  const checks=evidence.staff.filter(p=>names.has(p.alias)).map(p=>({
    ...p,name:names.get(p.alias),...projectedLoad(p,counts.get(p.alias)),
  }));
  const over=checks.filter(p=>p.exceeded), missing=checks.filter(p=>p.reason);
  const panel=el('details');
  panel.dataset.weeklyLoad='';
  const status=[title,checks.length>missing.length && over.length+' above cap',
    missing.length && missing.length+' unavailable'].filter(Boolean).join(' · ');
  panel.append(el('summary',status,over.length || missing.length ? 'ops-warning' : 'hint'));
  panel.append(el('p','This draft replaces '+state.date+' in the imported week. Other dates use baseline lessons. '+
    'Linked relief is excluded. Cover converted to regular teaching counts. Warnings do not block Save or Confirm.','hint'));
  const list=el('ul');
  list.style.maxHeight='min(15rem,35dvh)';
  list.style.overflowY='auto';
  for (const row of [...over,...missing,...checks.filter(p=>!p.exceeded && !p.reason)]) {
    const item=el('li');
    item.append(el('strong',row.name+' · '));
    if (row.reason) item.append('Unavailable. '+row.reason);
    else item.append([row.total+' periods', 'cap '+row.cap, row.basis==='total' ? 'total workload' : 'teaching and form time',
      row.baseline==null ? 'baseline unavailable' : 'baseline '+row.baseline,
      row.exceeded ? (row.total-row.cap)+' over cap' : 'within cap'].join(' · '));
    list.append(item);
  }
  panel.append(list);
  panel.open=view.loadOpen ?? (over.length>0 && checks.length<=5);
  panel.ontoggle=()=>{ if (panel.isConnected) view.loadOpen=panel.open; };
  host.append(panel);
}
