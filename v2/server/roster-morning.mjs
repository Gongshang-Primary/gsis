import {personalDay} from '../public/roster-personal-day.js';
import {directions} from '../public/roster-notices.js';
import {periods} from '../public/roster-periods.js';

// Server only. Never put signatures (private duty instructions and identities)
// in a preview, a queue body, shared log, or client side acknowledgement.
const text=x=>typeof x==='string' && x.trim().length>0;
const validPeriod=p=>Number.isInteger(p) && p>=0 && p<17;
const validClock=times=>Array.isArray(times) && times.length===17 &&
  Array.from(times).every((time,i)=>typeof time==='string' &&
    /^(?:[01]\d|2[0-3]):[0-5]\d to (?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/.test(time) &&
    time.slice(0,5)<time.slice(-5) && (!i || times[i-1].slice(-5)<=time.slice(0,5)));
const canonical=cell=>cell.map((v,i)=>i===1 ?
  v.split(/[\n,;\/]+/).map(x=>x.trim()).filter(Boolean).join(', ') : v.trim());
const absentCell=([subject])=>/^(?:absent|#abs#|absent — .+|.+ \((?:absent|dropped) — .+\))$/i.test(subject.trim());
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const check=(ok,message)=>{if(!ok) throw Error(message);};
const invalidSource='Review the applied timetable and original day before notifying teachers.';
const invalidClock='Check the applied and original bell times before comparing lessons.';
const invalidLink='Review this teacher’s dated timetable links.';
const invalidDuty='Review this teacher’s released duty and period.';

function index(grid,date) {
  check(grid?.date===date && Array.isArray(grid.staff) && Array.isArray(grid.lessons),invalidSource);
  const byAlias=new Map(grid.staff.map(({id})=>[id,[]]));
  check(byAlias.size===grid.staff.length && [...byAlias.keys()].every(text),invalidSource);
  for(const row of grid.lessons) {
    check(Array.isArray(row.teachers) && row.teachers.length &&
      new Set(row.teachers).size===row.teachers.length && row.teachers.every(id=>byAlias.has(id)) &&
      text(row.subject) && [row.venue,row.className].every(x=>x==null || typeof x==='string') &&
      !row.pit && !row.mat && !row.recess,invalidSource);
    check(periods(row.periods,false).every(validPeriod),invalidClock);
    for(const alias of row.teachers) byAlias.get(alias).push(row);
  }
  return byAlias;
}

function group(rows,key) {
  const grouped=new Map();
  for(const row of rows) {
    if(!grouped.has(row[key])) grouped.set(row[key],[]);
    grouped.get(row[key]).push(row);
  }
  return grouped;
}

function identity(row) {
  // The V2 display row's absent field is a display label. Use only an
  // explicitly supplied identity, never a name, assignment ID or actor.
  const absent=row.absentStaffIds ?? (row.absentId ? [row.absentId] : []);
  const rules=(row.conditionalRules ?? []).map(r=>typeof r==='string' ? r : r.text);
  check(Array.isArray(absent) && absent.every(text) &&
    rules.every(r=>typeof r==='string') &&
    [row.instructions,row.customInstructions].every(s=>s==null || typeof s==='string'),invalidDuty);
  return [[...absent].sort(),row.instructions || '',row.customInstructions || '',rules,row.combined===true || row.charge===0];
}

// Supply only frozen, already account-verified links for this applied version.
// Projected grids omit staff with no placed lessons. An absent alias means
// a genuine blank ONLY when the saved account has its original clock.
export function morningMaterials({date,day,baselineSource=day?.baselineSource,periodTimes,links,absences=[],rows=[]}) {
  check(typeof date==='string' && /^20\d\d-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0,10)===date && day?.staplerDate===date &&
    ['working','upload'].includes(baselineSource) && links instanceof Map,invalidSource);
  check(validClock(periodTimes),invalidClock);
  const current=index(day,date),original=index(day.baseline,date);
  const accounts=[...links.values()];
  const currentLinks=group(accounts,'alias'),originalLinks=group(accounts,'baseline');
  const duties=group(rows.filter(r=>r.coverStaffId!=null),'coverStaffId');
  const away=group(absences,'staff');
  const result=new Map();
  for(const staff of new Set([...links.keys(),...duties.keys()])) {
    const link=links.get(staff);
    if(!text(staff) || !link ||
      (link.alias!==undefined && (!current.has(link.alias) || currentLinks.get(link.alias).length!==1)) ||
      (link.baseline!==undefined && (!original.has(link.baseline) || originalLinks.get(link.baseline).length!==1))) {
      result.set(staff,{issue:invalidLink});
      continue;
    }
    if(!validClock(link.baselineTimes)) {
      result.set(staff,{issue:invalidClock});
      continue;
    }
    try {
      const absent=new Set(link.absent || []);
      for(const a of away.get(staff) || []) {
        if(a.deletedAt) continue;
        check(!a.date || a.date===date,invalidSource);
        for(const p of periods(a.periods,false)) absent.add(p);
      }
      check([...absent].every(validPeriod),invalidClock);
      const own={date,lessons:current.get(link.alias) || [],baseline:original.get(link.baseline) || [],
        baselineTimes:link.baselineTimes};
      const raw=personalDay({date,day:own,periodTimes});
      check(!raw.unmatchedPeriods?.length,invalidClock);
      const assigned=duties.get(staff) || [];
      const byPeriod=new Map();
      for(const row of assigned) {
        check(validPeriod(row.period) && !byPeriod.has(row.period) && text(row.subject),invalidDuty);
        byPeriod.set(row.period,identity(row));
      }
      const issued=assigned.length ? personalDay({date,day:own,periodTimes,duties:assigned}) : raw;
      const timetablePeriods=[],reliefPeriods=[];
      const cells=periodTimes.map((time,p)=>{
        if(absentCell(raw.modified.cells[p])) absent.add(p);
        const lesson=canonical(raw.modified.cells[p]);
        if(!absent.has(p)) {
          if(!same(lesson,canonical(raw.baseline.cells[p]))) timetablePeriods.push(p);
          if(byPeriod.has(p)) reliefPeriods.push(p);
        }
        return [time,canonical(issued.modified.cells[p]),byPeriod.get(p) ?? null];
      });
      result.set(staff,{date,staff,signature:JSON.stringify(cells),timetablePeriods,reliefPeriods,
        absentPeriods:[...absent].sort((a,b)=>a-b),fullyAbsent:absent.size===cells.length});
    } catch(error) {
      result.set(staff,{issue:[invalidClock,invalidSource].includes(error.message)?error.message:invalidDuty});
    }
  }
  return result;
}

const clean=value=>value.replace(/[\s\u0000-\u001f]+/gu,' ').trim();
// A partial withdrawal can only remove rows. Match remaining duties to
// their saved assignment before reusing any private identity information.
export function frozenMorning(record,day,periodTimes,links,rules,previous) {
  const rows=record.rows.map(row=>{
    const saved=previous.get(row.coverStaffId)?.[row.period]?.[2];
    const ids=saved?.[0] || [];
    return {...row,absentStaffIds:ids,conditionalRules:directions(rules,row)};
  });
  return morningMaterials({date:record.date,day,periodTimes,links,rows});
}

function summary(cells,periods,restored,cancelled) {
  const lines=periods.map(p=>{
    const [time,[subject,classes,venue,group],duty]=cells[p];
    const kind=duty ? (duty[4]?'Combined relief':'Relief') :
      cancelled.has(p) ? 'Relief cancelled' : restored.has(p) ? 'Restored' : 'Timetable';
    const heading=kind+' P'+p+' '+time.slice(0,5);
    const detail=clean([subject || 'No lesson',classes,group && 'TG '+group,venue && 'at '+venue]
      .filter(Boolean).join(' '));
    if(/@|https?:|www\.|(?:\d[ ().+-]*){8}/i.test(detail)) return heading+' · See Roster for details.';
    return heading+' '+detail;
  });
  const value=lines.join(' · ');
  if(value.length<=750) return value;
  const end='… See Roster for the full list.';
  let out='';
  for(const line of lines) {
    const next=out ? out+' · '+line : line;
    if(next.length+end.length>750) break;
    out=next;
  }
  return (out || 'Changed periods '+periods.map(p=>'P'+p).join(', '))+end;
}

const confirmed=new Set(['accepted','sent','delivered','read','acknowledged','ack']);
const unresolved=new Set(['sending','uncertain']);
const none=new Set(['quiet','failed','rejected','cancelled','blocked']);
const review='Review this teacher’s earlier notice and account before sending.';
function decode(current,material) {
  check(material?.staff===current.staff && material.date===current.date &&
    Array.isArray(material.absentPeriods) && material.absentPeriods.every(validPeriod) &&
    new Set(material.absentPeriods).size===material.absentPeriods.length,review);
  const cells=JSON.parse(material.signature);
  check(Array.isArray(cells) && validClock(cells.map(c=>c[0])) &&
    cells.every(c=>Array.isArray(c) && c.length===3 && Array.isArray(c[1]) && c[1].length===4 &&
      c[1].every(v=>typeof v==='string') && (c[2]===null ||
        (Array.isArray(c[2]) && c[2].length===5 && Array.isArray(c[2][0]) && c[2][0].every(text) &&
          typeof c[2][1]==='string' && typeof c[2][2]==='string' && Array.isArray(c[2][3]) &&
          c[2][3].every(r=>typeof r==='string') && typeof c[2][4]==='boolean'))),review);
  return cells;
}

// previous is the last visible release. Exposures are ordered by effective
// submission / acknowledgment, not callback arrival. Supply one current
// outcome per attempt, never a digital history inferred from draft changes.
export function morningDecision(current,{previous,exposures=[],targetedCorrectionPeriods=[]}={}) {
  const blocked=reason=>({canNotify:false,reason,changed:false,eligible:false,changedPeriods:[],correctionRequired:false,summary:''});
  if(!current || current.issue) return blocked(current?.issue || invalidLink);
  if(current.fullyAbsent) return blocked('Absent for the full school day.');
  try {
    const cells=decode(current,current);
    const present=cells.map((_,i)=>i).filter(i=>!current.absentPeriods.includes(i));
    const changed=new Set([...current.timetablePeriods,...current.reliefPeriods]);
    const due=new Set();
    const exposed=new Set();
    const cancelled=new Set();
    function differences(old,seen) {
      const prior=old && decode(current,old);
      return present.filter(p=>{
        if(!prior || old.absentPeriods.includes(p)) return changed.has(p);
        if(seen && prior[p][2] && !cells[p][2]) cancelled.add(p);
        return !same(prior[p],cells[p]);
      });
    }
    const changedPeriods=differences(previous,false);
    let hold=false;
    for(const {state,material} of exposures) {
      if(none.has(state)) continue;
      if(state==='queued') {hold=true;continue;}
      check(confirmed.has(state) || unresolved.has(state),review);
      check(material,review);
      // A later confirmed receipt supersedes the earlier presentation only
      // for periods the teacher was present to see.
      const diff=new Set(differences(material,true));
      hold ||= unresolved.has(state);
      for(const p of present) {
        if(material.absentPeriods.includes(p)) continue;
        exposed.add(p);
        if(diff.has(p)) due.add(p);
        else if(confirmed.has(state)) {due.delete(p);cancelled.delete(p);}
      }
    }
    // The caller supplies outstanding targeted withdrawals only. A much
    // older matching receipt is no proof that this withdrawal was seen.
    for(const p of targetedCorrectionPeriods) if(present.includes(p)) due.add(p);
    const correctionRequired=!changed.size && !!due.size;
    const needed=present.some(p=>due.has(p) || changed.has(p) && !exposed.has(p));
    const detail=present.filter(p=>due.has(p) || changed.has(p));
    const reason=hold ? 'Check pending or uncertain delivery before sending again.' :
      needed ? '' : exposed.size && changed.size ? 'The current notice was sent or acknowledged.' :
      'No timetable or relief change during present periods.';
    const restored=detail.filter(p=>!changed.has(p));
    return {canNotify:!reason,reason,changed:!!changed.size,eligible:!!changed.size || correctionRequired,changedPeriods,correctionRequired,
      alreadyShown:!!exposed.size && !needed && !hold,correctionOwed:due.size>0,
      parts:{periods:detail,restored,cancelled:[...cancelled].filter(p=>detail.includes(p))},
      summary:summary(cells,detail,new Set(restored),cancelled)};
  } catch {return blocked(review);}
}
// Restore must be able to prove the reviewed text from the recorded cells.
// Reject unrelated text, invalid period references and account substitutions.
export function verifyMorningNote(note,date,staff,times,rows) {
  const scope={date,staff};
  const unique=values=>Array.isArray(values) && values.every(validPeriod) && new Set(values).size===values.length;
  check(typeof note.active==='boolean',review);
  if (note.seen) decode(scope,note.seen);
  if (!note.material) {
    check(!note.active && note.seen,review);
    return;
  }
  const {material,parts}=note;
  const cells=decode(scope,material);
  check(same(cells.map(c=>c[0]),times) && unique(material.timetablePeriods) && unique(material.reliefPeriods) &&
    material.fullyAbsent===(material.absentPeriods.length===cells.length),review);
  const present=p=>!material.absentPeriods.includes(p);
  const covered=rows.filter(r=>r.coverStaffId===staff).map(r=>r.period).sort((a,b)=>a-b);
  check(same(cells.flatMap((c,i)=>c[2]?[i]:[]),covered) && same(covered.filter(present),material.reliefPeriods) &&
    material.timetablePeriods.every(present),review);
  if (note.active) {
    check(typeof note.alreadyShown==='boolean' && unique(parts?.periods) && parts.periods.length &&
      [...material.timetablePeriods,...material.reliefPeriods].every(p=>parts.periods.includes(p)) &&
      (!note.alreadyShown || note.seen && morningDecision(material,{exposures:[{state:'ack',material:note.seen}]}).alreadyShown) &&
      parts.periods.every(present) && unique(parts.restored) && unique(parts.cancelled) &&
      [...parts.restored,...parts.cancelled].every(p=>parts.periods.includes(p)) &&
      note.summary===summary(cells,parts.periods,new Set(parts.restored),new Set(parts.cancelled)),review);
  }
}
