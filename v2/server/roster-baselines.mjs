// Retain the validated source pattern outside the operational day. Reuse never
// clones an absence, a cover choice, a suspended day or a previous R balance.
import {sourceText} from '../public/roster-source-pattern.js';
import {sourceEvidence,validateSavedPattern} from './roster-source-evidence.mjs';
import { Problem, uuid } from './classes.mjs';
import { baselineDates, buildBaseline } from '../public/roster-import.js';
import { quotaInputs } from '../public/roster-quota.js';
import { importBaseline, rosterPublication } from './roster-operations.mjs';

const check = (ok,message,status=400) => { if (!ok) throw new Problem(message,status); };
function setup(sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS roster_baselines(id TEXT PRIMARY KEY, name TEXT, start TEXT, finish TEXT, week TEXT, sources TEXT, actor TEXT, saved INTEGER)');
  sql.exec(`CREATE TABLE IF NOT EXISTS roster_baseline_versions(
    id TEXT,revision INTEGER,name TEXT,start TEXT,finish TEXT,teachers INTEGER,pruned INTEGER,
    actor TEXT,at INTEGER,PRIMARY KEY(id,revision))`);
  sql.exec('CREATE TABLE IF NOT EXISTS roster_baseline_reuse(date TEXT PRIMARY KEY,id TEXT,source TEXT,batch TEXT)');
  sql.exec('CREATE INDEX IF NOT EXISTS roster_baseline_reuse_batch ON roster_baseline_reuse(batch,date)');
  sql.exec('CREATE TABLE IF NOT EXISTS roster_baseline_patterns(id TEXT, seq INTEGER, content TEXT, PRIMARY KEY(id,seq))');
  sql.exec('CREATE TABLE IF NOT EXISTS roster_baseline_parts(id TEXT, seq INTEGER, content TEXT, PRIMARY KEY(id,seq))');
}
function authorise(sql,user) {
  check(user.role==='admin','Only an administrator can manage timetable versions.',403);
  setup(sql);
}

// Store only original source fields. Reuse can never import an applied
// plan, an activation, an absence or a later operational change.
function sourceDay(date,week,source) {
  const {lessons,baselineRecess,formClasses}=source;
  return {date,week,lessons,...(baselineRecess ? {baselineRecess} : {}),...(formClasses ? {formClasses} : {})};
}

// Called only after importBaseline validated all source lessons and Deploy IDs.
export function rememberBaseline(sql,user,input,days) {
  authorise(sql,user);
  const id = input.requestId===undefined ? crypto.randomUUID() : input.requestId;
  check(uuid(id),'Review the timetable import request.');
  check(![...sql.exec('SELECT 1 FROM roster_baselines WHERE id=?',id)].length,
    'This import request has already been saved. Refresh and review the timetable.',409);
  const source = input.days || [input];
  const index = source.map(({date,week})=>({date,week,count:days[date].lessons.length}));
  const name = 'Timetable · ' + input.date;
  sql.exec('INSERT INTO roster_baselines VALUES(?,?,?,?,?,?,?,?)',id,name,input.date,
    input.through||input.date,input.week,JSON.stringify(index),user.email,Date.now());
  record(sql,user,{id,name,start:input.date,finish:input.through||input.date,
    teachers:input.staffIds.length,revision:0,pruned:false});
  // The range may begin on a skipped, occupied date. Only an included
  // source day is evidence for the reviewed Deploy names.
  const firstDate=source[0].date, staff=days[firstDate].staff;
  // Historical recovery can contain lessons and IDs only. Keep those
  // records unnamed instead of borrowing another day's staff.
  const names=staff && new Map(staff.map(p=>[p.id,p.name]));
  if (names) check(names.size===staff.length && input.staffIds.every(id=>names.get(id)),
    'Check the teacher names in the imported timetable.');
  const header={staffIds:input.staffIds,names:names && input.staffIds.map(id=>names.get(id)),
    nameDate:names && firstDate!==input.date ? firstDate : undefined,
    weekParity:input.weekParity,maxPeriod:input.maxPeriod};
  const selected=source.map(({date,week})=>sourceDay(date,week,days[date]));
  if (input.sourcePattern) {
    check(names,'Review the source teacher links.');
    const text=JSON.stringify(input.sourcePattern);
    header.sourceEvidence=sourceEvidence(id,{...header,days:selected},text,input.sourcePattern.slots.length);
    writeParts(sql,'INSERT INTO roster_baseline_patterns VALUES(?,?,?)',id,text);
  }
  writeParts(sql,'INSERT INTO roster_baseline_parts VALUES(?,?,?)',id,JSON.stringify({...header,days:selected}));
}

function writeParts(sql,statement,id,text) {
  let seq=0;
  for (let from=0;from<text.length;) {
    let end=Math.min(text.length,from+131072);
    if (end<text.length && /[\uD800-\uDBFF]/.test(text[end-1])) end--;
    sql.exec(statement,id,seq++,text.slice(from,end));
    from=end;
  }
}

// Save changes separately. The original date range and pattern are still
// needed for recovery, even after a rename, a date change or a prune.
function record(sql,user,item) {
  sql.exec('INSERT INTO roster_baseline_versions VALUES(?,?,?,?,?,?,?,?,?)',
    item.id,item.revision,item.name,item.start,item.finish,item.teachers,Number(item.pruned),user.email,Date.now());
}
function pattern(sql,id) {
  const parts=[...sql.exec('SELECT seq,content FROM roster_baseline_parts WHERE id=? ORDER BY seq',id)];
  check(parts.length && parts.every((p,i)=>p.seq===i),'Saved timetable is incomplete. Import again.',409);
  try { return JSON.parse(parts.map(r=>r.content).join('')); }
  catch { throw new Problem('Saved timetable is incomplete. Check its original source.',409); }
}
function readSource(sql,id,base) {
  try {
    const rows=[...sql.exec('SELECT seq,content FROM roster_baseline_patterns WHERE id=? ORDER BY seq',id)];
    if (rows.length && rows.every((row,i)=>row.seq===i && row.content)) {
      const source=JSON.parse(rows.map(row=>row.content).join(''));
      validateSavedPattern(id,base,source);
      return source;
    }
  } catch { /* Do not return unverified labels or private details. */ }
  throw new Problem('Complete source unavailable. The saved dates are separate.',409);
}
export function baselineTeacherOrder(sql,id) {
  // Old imports write up to 400 validated IDs first, within the first chunk.
  // Avoid loading every term's lessons just to count those teachers.
  const [part]=sql.exec('SELECT content FROM roster_baseline_parts WHERE id=? AND seq=0',id);
  const ids=/^\{"staffIds":(\[[^\]]*\])/.exec(part?.content);
  return ids ? JSON.parse(ids[1]) : pattern(sql,id).staffIds;
}
// A week can be completely skipped even though it has a reviewed override.
// Read the small header before the lessons, never all the saved terms.
function metadata(sql,id) {
  const rows=[...sql.exec(`SELECT b.id,b.week,b.sources,b.start AS originalStart,
      substr(p.content,1,instr(p.content,',"days":[')-1) AS header,
      coalesce(v.name,b.name) AS name,coalesce(v.start,b.start) AS start,coalesce(v.finish,b.finish) AS finish,
      coalesce(v.revision,0) AS revision,v.teachers,v.pruned
    FROM roster_baselines b
    LEFT JOIN roster_baseline_parts p ON p.id=b.id AND p.seq=0
    LEFT JOIN roster_baseline_versions v
      ON b.id=v.id AND v.revision=(SELECT max(revision) FROM roster_baseline_versions WHERE id=b.id)
    ${id?'WHERE b.id=?':''} ORDER BY b.saved DESC,b.rowid DESC`,...(id?[id]:[]))];
  return rows.map(({header,...row})=>{
    const sources=JSON.parse(row.sources);
    const {weekParity,nameDate,sourceEvidence}=header ? JSON.parse(header+'}') : header==='' ? pattern(sql,row.id) : {};
    const first=sources[0]?.date;
    return {...row,sources,pruned:!!row.pruned,
      ...(sourceEvidence ? {sourceSlots:sourceEvidence.slots} : {}),
      ...(first && first!==row.originalStart && first!==nameDate ? {reviewNames:true} : {}),
      ...(weekParity ? {weekParity} : {}),teachers:row.teachers ?? baselineTeacherOrder(sql,row.id).length};
  });
}
function reviewed(sql,id,revision) {
  check(uuid(id) && Number.isSafeInteger(revision) && revision>=0,'Review the saved timetable first.');
  const [item]=metadata(sql,id);
  check(item && revision===item.revision,'Saved timetable changed. Refresh and review it again.',409);
  return item;
}

const validDate = value => typeof value==='string' && /^20\d\d-\d\d-\d\d$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value;
export function listBaselines(sql,user,body) {
  authorise(sql,user);
  const {action,id,revision}=body;
  if (action==='receipt') {
    const {requestId,dates,sourceId}=body;
    check(uuid(requestId) && Array.isArray(dates) && dates.length && dates.length<=60 &&
      dates.every(validDate),'Check the timetable save receipt.');
    // These immutable keys are written once within the same transaction as
    // the new days. A check never repeats an import or a booking change.
    if (sourceId!==undefined) {
      check(body.sourcePattern===undefined && body.sourceStaff===undefined && uuid(sourceId),'Check the saved source.');
      const links=[...sql.exec('SELECT date,id,source FROM roster_baseline_reuse WHERE batch=? ORDER BY date',requestId)];
      return {verified:links.length===dates.length && links.every((link,i)=>
        link.id===sourceId && link.date===dates[i] && link.source===body.sources?.[i])};
    }
    const [saved]=sql.exec('SELECT sources FROM roster_baselines WHERE id=? AND actor=?',requestId,user.email);
    const sources=saved ? JSON.parse(saved.sources) : [];
    if (sources.length!==dates.length || sources.some((row,i)=>row.date!==dates[i])) return {verified:false};
    try {
      const base=pattern(sql,requestId);
      if (!base.sourceEvidence && body.sourcePattern===undefined && body.sourceStaff===undefined)
        return {verified:![...sql.exec('SELECT 1 FROM roster_baseline_patterns WHERE id=? LIMIT 1',requestId)].length};
      if (!base.sourceEvidence || JSON.stringify(body.sourceStaff)!==JSON.stringify(base.staffIds))
        return {verified:false};
      const expected=sourceText(body.sourcePattern);
      return {verified:JSON.stringify(readSource(sql,requestId,base))===expected};
    } catch { return {verified:false}; }
  }
  if (action==='list') return {items:metadata(sql).filter(r=>body.showPruned===true || !r.pruned)};
  check(['save','prune','restore','export','source'].includes(action),'Choose saved timetables.');
  const item=reviewed(sql,id,revision);
  if (action==='source') {
    const base=pattern(sql,id);
    const sourcePattern=readSource(sql,id,base);
    const {formClasses,baselineRecess}=base.days[0];
    return {item,names:base.names,sourcePattern,formClasses,baselineRecess};
  }
  if (action==='export') {
    const {staffIds,days,weekParity,names,maxPeriod}=pattern(sql,id);
    // Original imports predate stored display names. Match only by stable ID.
    const fallback=names ? [] : quotaInputs(rosterPublication(sql).plan).staff;
    const staff=staffIds.map((id,i)=>({id,name:names?.[i] || fallback.find(p=>p.id===id)?.name || id}));
    return {item,staffIds,staff,days,weekParity,...(maxPeriod!==undefined ? {maxPeriod} : {})};
  }
  check(item.pruned===(action==='restore'),'Check whether this timetable is pruned.',409);
  if (action==='save') {
    const {name,start,finish}=body;
    check(typeof name==='string' && name.trim() && name.length<=160 && !/[\x00-\x1F]/.test(name),
      'Enter a timetable name of 1 to 160 characters.');
    check(validDate(start) && validDate(finish) && start<=finish,'Check the start and end dates.');
    Object.assign(item,{name:name.trim(),start,finish});
  } else item.pruned=action==='prune';
  item.revision++;
  record(sql,user,item);
  return {item};
}

export function reuseBaseline(sql,previous,user,command) {
  authorise(sql,user);
  const input = command.reuseBaseline;
  check(Object.keys(command).length===2 && Object.hasOwn(command,'deployRevision') &&
    uuid(input?.id) && Object.keys(input).every(k=>['id','date','through','week','links','weekParity','sourceRevision','requestId'].includes(k)) &&
    Array.isArray(input.links) && input.links.length>0 && input.links.length<=10,
    'Review the timetable and its dates.');
  const batch=input.requestId===undefined ? crypto.randomUUID() : input.requestId;
  check(uuid(batch),'Review the timetable reuse request.');
  check(![...sql.exec('SELECT 1 FROM roster_baseline_reuse WHERE batch=?',batch)].length,
    'This reuse request has already been saved. Refresh and review the timetable.',409);
  const item=reviewed(sql,input.id,input.sourceRevision===undefined ? 0 : input.sourceRevision);
  check(!item.pruned,'Restore this saved timetable before reusing it.',409);
  const {staffIds,days}=pattern(sql,input.id);
  const expected = baselineDates(input.date,input.through,input.week,2,input.weekParity);
  check(expected[0].week===input.week,'Check the first timetable week.');
  const chosen=[], skipped=[];
  for (const {date,week} of expected) {
    const link=input.links[chosen.length];
    if (date!==link?.date) { skipped.push(date); continue; }
    const source=days.find(r=>r.date===link.source);
    check(Object.keys(link).length===2 && source?.week===week &&
      new Date(source.date).getUTCDay()===new Date(date).getUTCDay(),
      'Choose the matching weekday and timetable week for '+date+'.');
    chosen.push(sourceDay(date,week,source));
  }
  check(chosen.length===input.links.length,'Check duplicate or out of range dates.');
  const importInput = expected.length===1 ? {...chosen[0],staffIds} :
    {date:input.date,through:input.through,week:input.week,weekParity:input.weekParity,staffIds,days:chosen,skipped};
  const result=importBaseline(sql,previous,user,{importBaseline:importInput,deployRevision:command.deployRevision});
  // The immutable source survives edits and pruning. Link only the dates
  // actually created within this save transaction, never a skipped day.
  for (const {date,source} of input.links)
    sql.exec('INSERT INTO roster_baseline_reuse VALUES(?,?,?,?)',date,item.id,source,batch);
  return result;
}

// Keep explicit weekday choices together. Complete the two weeks from the
// nearest original source weekdays, without creating extra operational days.
function reusedWeeks(sql,date,identity) {
  const links=[...sql.exec(`SELECT date,id,source,batch FROM roster_baseline_reuse
    WHERE batch=(SELECT batch FROM roster_baseline_reuse WHERE date=?) ORDER BY date`,date)];
  const anchor=links.find(row=>row.date===date);
  if (!anchor) return null;
  const [row]=sql.exec('SELECT sources FROM roster_baselines WHERE id=?',anchor.id);
  check(row,'Original timetable is missing.',409);
  const index=JSON.parse(row.sources), slots=new Set();
  const slot=entry=>entry.week+'/'+new Date(entry.date).getUTCDay();
  const offset=entry=>Math.abs(Date.parse(entry.date)-Date.parse(anchor.source));
  const sources=links.map(link=>{
    const entry=index.find(s=>s.date===link.source);
    check(entry && link.id===anchor.id,'Original timetable day is missing.',409);
    slots.add(slot(entry));
    return {...entry,date:link.date};
  });
  for (const entry of index.sort((a,b)=>offset(a)-offset(b))) {
    if (slots.has(slot(entry))) continue;
    slots.add(slot(entry));
    // Public weekly views may use only the reused dates themselves.
    sources.push({...entry,fallbackOriginal:true});
  }
  const remap=new Map(links.map(link=>[link.date,link.source]));
  return {sources,...(identity ? {importId:anchor.id,reuseBatch:anchor.batch} : {}),load:()=>{
    const {staffIds,days,maxPeriod}=pattern(sql,anchor.id);
    // Reuse linked current Deploy staff. The caller resolves display names
    // by stable ID on the target date, not the older saved teacher labels.
    return {staffIds,...(maxPeriod!==undefined ? {maxPeriod} : {}),days:sources.map(({date,week})=>{
      const day=days.find(d=>d.date===(remap.get(date) || date));
      check(day,'Original timetable day is missing.',409);
      return sourceDay(date,week,day);
    })};
  }};
}

// Resolve a full staff review by import, not by reading the same term for
// each of its dates. Newer sources win even if damaged or later pruned.
// Reuse has a separate date mapping and goes through the normal reader.
export function reviewImports(sql,dates) {
  const chosen=new Map();
  const tables=new Set([...sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('roster_baselines','roster_baseline_versions','roster_baseline_reuse')")].map(r=>r.name));
  if (!tables.has('roster_baselines') || !dates.size) return chosen;
  const ordered=[...dates].sort();
  const first=ordered[0],last=ordered.at(-1);
  const reuse=tables.has('roster_baseline_reuse') ?
    new Set([...sql.exec('SELECT date FROM roster_baseline_reuse WHERE date BETWEEN ? AND ?',first,last)].map(r=>r.date)) : new Set();
  const versions=tables.has('roster_baseline_versions');
  const query=`SELECT b.id,b.start,b.finish,b.sources${versions ? ',v.start AS validFrom,v.finish AS validUntil,v.pruned' : ''}
    FROM roster_baselines b ${versions ? `LEFT JOIN roster_baseline_versions v ON v.id=b.id AND
      v.revision=(SELECT MAX(revision) FROM roster_baseline_versions WHERE id=b.id)` : ''}
    WHERE b.finish>=? AND b.start<=? ORDER BY b.saved DESC,b.rowid DESC`;
  for (const row of sql.exec(query,first,last)) {
    let sources;
    try { sources=JSON.parse(row.sources); } catch { sources=null; }
    if (!Array.isArray(sources) || sources.some(entry=>typeof entry?.date!=='string')) {
      for (const date of dates) if (date>=row.start && date<=row.finish && !chosen.has(date) && !reuse.has(date))
        chosen.set(date,null);
      continue;
    }
    const wanted=[];
    for (const {date} of sources) {
      if (!dates.has(date) || chosen.has(date) || reuse.has(date) || date<row.start || date>row.finish) continue;
      chosen.set(date,null);
      if (!row.pruned && !(date<row.validFrom || date>row.validUntil)) wanted.push(date);
    }
    if (!wanted.length) continue;
    let saved;
    try { saved=pattern(sql,row.id); } catch(error) {
      if (error instanceof Problem) continue;
      throw error;
    }
    // A caller validates each dated slice against the same source rules
    // used when resolving one date. Do not retain unrelated term data.
    const byDate=new Map();
    if (!Array.isArray(saved?.days)) continue;
    for (const day of saved.days) if (day?.date) byDate.set(day.date,byDate.has(day.date) ? null : day);
    for (const date of wanted) if (byDate.get(date)) chosen.set(date,{sources,
      saved:{staffIds:saved.staffIds,names:saved.names,maxPeriod:saved.maxPeriod,days:[byDate.get(date)]}});
  }
  return chosen;
}

// Identity stays inside the planning transaction. A normal weekly reader
// receives exactly the same limited index and loader as before.
export function sourceWeeks(sql,date,identity=false) {
  const tables=new Set([...sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('roster_baselines','roster_baseline_reuse')")].map(r=>r.name));
  if (!tables.has('roster_baselines')) return null;
  if (tables.has('roster_baseline_reuse')) {
    const mapping=reusedWeeks(sql,date,identity);
    if (mapping) return mapping;
  }
  for (const row of sql.exec('SELECT id,sources FROM roster_baselines WHERE start<=? AND finish>=? ORDER BY saved DESC,rowid DESC',date,date)) {
    const sources=JSON.parse(row.sources);
    if (sources.some(s=>s.date===date)) return {sources,...(identity ? {importId:row.id} : {}),load:()=>pattern(sql,row.id)};
  }
  return null;
}

// Validate the selected date and the original Deploy IDs once for both
// personal publication and a new STAPLER start. No fallback weekday.
export function checkedImportDay(source,date,saved) {
  const selected=source.sources.filter(row=>row.date===date && !row.fallbackOriginal);
  const {staffIds,days,maxPeriod}=saved;
  const matches=days.filter(day=>day.date===date);
  check(selected.length===1 && matches.length===1 && selected[0].week===matches[0].week &&
    selected[0].count===matches[0].lessons.length,'Check the original timetable for this date.',409);
  const day=buildBaseline({...matches[0],staffIds,maxPeriod},
    staffIds.map((id,i)=>({id,name:'Teacher '+i,employment:'Full time'})));
  return {day,staffIds};
}

// No import means a regular timetable. A broken import must not certify
// an amended lesson.
export function importedLessonsByTeacher(sql,date) {
  let source,saved;
  try {
    source=sourceWeeks(sql,date);
    if (!source) return;
    saved=source.load();
  } catch (error) {
    // Damaged imports are unavailable. Storage faults still abort the save.
    if (error instanceof Problem || error instanceof SyntaxError || error instanceof TypeError) return new Map();
    throw error;
  }
  try {
    const {day:{lessons},staffIds}=checkedImportDay(source,date,saved);
    const byTeacher=new Map(staffIds.map(id=>[id,[]]));
    for (const {teachers,subject,className,groupOnly,venue,periods} of lessons)
      byTeacher.get(teachers[0]).push({subject,className,...(groupOnly ? {groupOnly:true} : {}),venue,periods});
    return byTeacher;
  } catch {
    // A missing or invalid source leaves the comparison unavailable.
    return new Map();
  }
}
