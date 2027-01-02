// Local, short-lived comparison. Never put a list of staff, lesson details
// or private absence records in the serialisable Classic summary.
const evidence=new WeakMap();
export function rememberEvidence(source,days,weeks) {
  evidence.set(source,{days,weeks});
  return source;
}
export const weeklyEvidence=source=>evidence.get(source)?.weeks || [];
export function classicDuties(source) {
  const out=[];
  for (const [date,day] of evidence.get(source)?.days || []) for (const slot of day.slots || [])
    for (const record of slot.records) out.push({date,duty:describe(record),origin:record.origin,
      status:slot.unknown?'Review required':record.status});
  return out;
}
const key=name=>String(name || '').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const label=(id,name)=>[name,id && '('+id+')'].filter(Boolean).join(' ') || 'Unknown teacher';
const amount=(relief,combined)=>relief+' / '+combined;
const describe=slot=>slot ? [label(slot.staff,slot.name),
  slot.publishedName && 'Published as '+slot.publishedName,'P'+slot.period,slot.kind,
  slot.className,slot.groupName,slot.subject,slot.venue].filter(Boolean).join(' · ') : 'No matching duty';

// A report need not lead to a timetable entry. Keep the two sources in
// separate columns and never include the reason or private instructions.
export function absenceEvidence(source,summary) {
  const details=evidence.get(source)?.days;
  if (!details) return [];
  const dates=new Set(summary.details.map(day=>day.date));
  const current=new Map(),rows=[];
  for (const entry of summary.entries) if (entry.type==='Timetable absence') {
    if (!current.has(entry.date)) current.set(entry.date,new Map());
    current.get(entry.date).set(entry.staff,entry);
  }
  for (const {date,coverage} of source.days) {
    const absences=details.get(date)?.absences;
    // Only JSON has individual Classic records. A workbook total cannot
    // establish that a particular teacher had no report.
    if (!absences) continue;
    const saved=current.get(date) || new Map();
    const missing=['tracked','preserved'].includes(coverage) ? 'No Classic entry' : 'Classic coverage incomplete';
    for (const staff of new Set([...absences.keys(),...saved.keys()])) {
      const record=absences.get(staff),entry=saved.get(staff);
      let teacher='',reported=missing;
      if (record) {
        teacher=label(staff,record.name);
        if (record.aliases.size) teacher+=' · Recorded as '+[...record.aliases].join(' / ');
        const periods=[...record.periods].sort((a,b)=>a-b).join(', ');
        reported=record.unknown ? periods ? periods+' + unknown' : 'Unknown' : periods || 'None recorded';
      }
      rows.push({date,teacher,reported,v2Teacher:entry ? label(staff,entry.name) : '',
        timetable:dates.has(date) ? entry?.slots || 'No timetable entry' : 'Date unavailable'});
    }
  }
  return rows;
}

function compareSlots(classic,current) {
  const rows=[];
  const at=slot=>JSON.stringify([slot.staff,slot.period]);
  const remaining=new Map(current.map(slot=>[at(slot),slot]));
  for (const slot of classic) {
    const next=remaining.get(at(slot));
    remaining.delete(at(slot));
    const reason=slot.unknown ? 'Check Classic duty' : !next ? 'Teacher ID or period differs' :
      slot.kind!==next.kind ? 'Relief type differs' :
      new Set([slot.name,...slot.records.map(record=>record.name),next.name,next.publishedName]
        .filter(Boolean).map(key)).size>1 ? 'Check name for this ID' :
      ['className','subject','venue'].some(k=>slot[k] && next[k] && key(slot[k])!==key(next[k])) ?
        'Lesson differs' : '';
    if (reason) rows.push({classic:describe(slot),v2:describe(next),reason});
  }
  for (const next of remaining.values())
    rows.push({classic:'No matching duty',v2:describe(next),reason:'Only in V2'});
  return {rows,scope:'Teacher IDs, periods and relief type'};
}

function compareMatrix(classic,daily,duties,rangeNames) {
  const grouped=new Map(),changed=new Map(),matched=new Set();
  function index(id,name) {
    const k=key(name);
    if (!grouped.has(k)) grouped.set(k,new Set());
    grouped.get(k).add(id);
  }
  for (const [id,name] of daily.labels) index(id,name);
  // Either label can appear in the matrix. Flag a change even when the
  // counts agree. Never treat a match on either name as proof of identity.
  for (const {staff,name,publishedName} of duties) {
    if (!publishedName || key(name)===key(publishedName)) continue;
    index(staff,publishedName);
    if (!changed.has(staff)) changed.set(staff,new Set());
    changed.get(staff).add(publishedName);
  }
  const names=id=>daily.labels.get(id)+' · Published as '+[...changed.get(id)].join(' / ');
  const rows=[];
  for (const [name,relief,combined] of classic) {
    const ids=[...(grouped.get(key(name)) || [])];
    for (const id of ids) matched.add(id);
    const activity=ids.map(id=>daily.activity.get(id)).filter(Boolean);
    const covered=activity.reduce((sum,p)=>sum+p.relief,0);
    const both=activity.reduce((sum,p)=>sum+p.combined,0);
    if (!(covered || relief || combined)) continue;
    const candidates=rangeNames.get(key(name))?.size || 0;
    const reason=ids.length>1 ? 'Ambiguous name' : !ids.length ? 'No matching name' :
      candidates>1 ? 'Check identities across dates' :
      changed.has(ids[0]) ? 'Check published name' :
      covered!==relief+combined || both!==combined ? 'Teacher counts differ' : '';
    if (reason) rows.push({classic:name+' · '+amount(relief+combined,combined),
      v2:ids.length>1 ? ids.length+' possible staff IDs' : !ids.length ? 'Unavailable' :
        candidates>1 ? candidates+' possible staff IDs across dates · '+amount(covered,both) :
        (changed.has(ids[0]) ? names(ids[0])+' · ' : '')+amount(covered,both),reason});
  }
  for (const [id,p] of daily.activity) {
    if (!p.relief || matched.has(id)) continue;
    rows.push({classic:'No matching name',
      v2:(changed.has(id) ? names(id) : label(id,daily.labels.get(id)))+' · '+amount(p.relief,p.combined),
      reason:changed.has(id) ? 'Check published name' : 'Only in V2'});
  }
  return {rows,scope:'Teacher names and counts only. IDs and periods unavailable.'};
}

export function comparisonEvidence(source,summary) {
  const details=evidence.get(source)?.days;
  const byDate=new Map();
  if (details) for (const row of summary.entries || []) {
    if (!['Relief','Combined'].includes(row.type)) continue;
    const {date,staff,name,publishedName,className,subject,venue}=row;
    if (!byDate.has(date)) byDate.set(date,[]);
    byDate.get(date).push({staff,name,publishedName,period:Number(row.slots),kind:row.type==='Relief'?'relief':'combine',
      className,subject,venue});
  }
  // A matrix has one row per name, even if a different person with the
  // same name worked on each date. Keep counts local to the individual day.
  const rangeNames=new Map();
  function remember(id,name) {
    const k=key(name);
    if (!k) return;
    if (!rangeNames.has(k)) rangeNames.set(k,new Set());
    rangeNames.get(k).add(id);
  }
  for (const day of summary.details) {
    if (!details?.get(day.date)?.matrix) continue;
    for (const [id,name] of day.labels || []) remember(id,name);
    for (const duty of byDate.get(day.date) || []) remember(duty.staff,duty.publishedName);
  }
  return day=>{
    const proof=details?.get(day.date);
    if (!proof) return {scope:'Date totals only. Teacher IDs and periods unavailable.',rows:[]};
    const duties=byDate.get(day.date) || [];
    return proof.slots ? compareSlots(proof.slots,duties) : compareMatrix(proof.matrix,day,duties,rangeNames);
  };
}
