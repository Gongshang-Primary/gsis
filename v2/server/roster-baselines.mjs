// Retain the validated source pattern outside the operational day. Reuse never
// clones an absence, a cover choice, a suspended day or a previous R balance.
import { Problem, uuid } from './classes.mjs';
import { baselineDates } from '../public/roster-import.js';
import { quotaInputs } from '../public/roster-quota.js';
import { importBaseline, rosterPublication } from './roster-operations.mjs';

const check = (ok,message,status=400) => { if (!ok) throw new Problem(message,status); };
function setup(sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS roster_baselines(id TEXT PRIMARY KEY, name TEXT, start TEXT, finish TEXT, week TEXT, sources TEXT, actor TEXT, saved INTEGER)');
  sql.exec(`CREATE TABLE IF NOT EXISTS roster_baseline_versions(
    id TEXT,revision INTEGER,name TEXT,start TEXT,finish TEXT,teachers INTEGER,pruned INTEGER,
    actor TEXT,at INTEGER,PRIMARY KEY(id,revision))`);
  sql.exec('CREATE TABLE IF NOT EXISTS roster_baseline_parts(id TEXT, seq INTEGER, content TEXT, PRIMARY KEY(id,seq))');
}
function authorise(sql,user) {
  check(user.role==='admin','Only an administrator can manage timetable versions.',403);
  setup(sql);
}

// Called only after importBaseline validated all source lessons and Deploy IDs.
export function rememberBaseline(sql,user,input,days) {
  authorise(sql,user);
  const id = crypto.randomUUID();
  const source = input.days || [input];
  const index = source.map(({date,week})=>({date,week,count:days[date].lessons.length}));
  const name = 'Timetable · ' + input.date;
  sql.exec('INSERT INTO roster_baselines VALUES(?,?,?,?,?,?,?,?)',id,name,input.date,
    input.through||input.date,input.week,JSON.stringify(index),user.email,Date.now());
  record(sql,user,{id,name,start:input.date,finish:input.through||input.date,
    teachers:input.staffIds.length,revision:0,pruned:false});
  const names=new Map((days[input.date]?.staff || days[source[0].date]?.staff || []).map(p=>[p.id,p.name]));
  const text = JSON.stringify({staffIds:input.staffIds,names:input.staffIds.map(id=>names.get(id)),
    weekParity:input.weekParity,
    days:source.map(({date,week})=>({date,week,lessons:days[date].lessons}))});
  let seq=0;
  for (let from=0;from<text.length;) {
    let end=Math.min(text.length,from+131072);
    if (end<text.length && /[\uD800-\uDBFF]/.test(text[end-1])) end--;
    sql.exec('INSERT INTO roster_baseline_parts VALUES(?,?,?)',id,seq++,text.slice(from,end));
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
  return JSON.parse(parts.map(r=>r.content).join(''));
}
function legacyCount(sql,id) {
  // Old imports write up to 400 validated IDs first, within the first chunk.
  // Avoid loading every term's lessons just to count those teachers.
  const [part]=sql.exec('SELECT content FROM roster_baseline_parts WHERE id=? AND seq=0',id);
  const ids=/^\{"staffIds":(\[[^\]]*\])/.exec(part?.content);
  return ids ? JSON.parse(ids[1]).length : pattern(sql,id).staffIds.length;
}
function metadata(sql,id) {
  const rows=[...sql.exec(`SELECT b.id,b.week,b.sources,b.start AS originalStart,
      coalesce(v.name,b.name) AS name,coalesce(v.start,b.start) AS start,coalesce(v.finish,b.finish) AS finish,
      coalesce(v.revision,0) AS revision,v.teachers,v.pruned
    FROM roster_baselines b LEFT JOIN roster_baseline_versions v
      ON b.id=v.id AND v.revision=(SELECT max(revision) FROM roster_baseline_versions WHERE id=b.id)
    ${id?'WHERE b.id=?':''} ORDER BY b.saved DESC,b.rowid DESC`,...(id?[id]:[]))];
  return rows.map(row=>({...row,sources:JSON.parse(row.sources),pruned:!!row.pruned,
    teachers:row.teachers ?? legacyCount(sql,row.id)}));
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
  if (action==='list') return {items:metadata(sql).filter(r=>body.showPruned===true || !r.pruned)};
  check(['save','prune','restore','export'].includes(action),'Choose saved timetables.');
  const item=reviewed(sql,id,revision);
  if (action==='export') {
    const {staffIds,days,weekParity,names}=pattern(sql,id);
    // Original imports predate stored display names. Match only by stable ID.
    const fallback=names ? [] : quotaInputs(rosterPublication(sql).plan).staff;
    const staff=staffIds.map((id,i)=>({id,name:names?.[i] || fallback.find(p=>p.id===id)?.name || id}));
    return {item,staffIds,staff,days,weekParity};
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
    uuid(input?.id) && Object.keys(input).every(k=>['id','date','through','week','links','weekParity','sourceRevision'].includes(k)) &&
    Array.isArray(input.links) && input.links.length>0 && input.links.length<=10,
    'Review the timetable and its dates.');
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
    chosen.push({date,week,lessons:source.lessons});
  }
  check(chosen.length===input.links.length,'Check duplicate or out of range dates.');
  const importInput = expected.length===1 ? {...chosen[0],staffIds} :
    {date:input.date,through:input.through,week:input.week,weekParity:input.weekParity,staffIds,days:chosen,skipped};
  return importBaseline(sql,previous,user,{importBaseline:importInput,deployRevision:command.deployRevision});
}

export function sourceWeeks(sql,date) {
  if (![...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='roster_baselines'")].length) return null;
  for (const row of sql.exec('SELECT id,sources FROM roster_baselines WHERE start<=? AND finish>=? ORDER BY saved DESC,rowid DESC',date,date)) {
    const sources=JSON.parse(row.sources);
    if (sources.some(s=>s.date===date)) return {sources,load:()=>pattern(sql,row.id)};
  }
  return null;
}
