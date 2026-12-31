// Retain the validated source pattern outside the operational day. Reuse never
// clones an absence, a cover choice, a suspended day or a previous R balance.
import { Problem, uuid } from './classes.mjs';
import { baselineDates } from '../public/roster-import.js';
import { importBaseline } from './roster-operations.mjs';

const check = (ok,message,status=400) => { if (!ok) throw new Problem(message,status); };
function setup(sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS roster_baselines(id TEXT PRIMARY KEY, name TEXT, start TEXT, finish TEXT, week TEXT, sources TEXT, actor TEXT, saved INTEGER)');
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
  const text = JSON.stringify({staffIds:input.staffIds,weekParity:input.weekParity,
    days:source.map(({date,week})=>({date,week,lessons:days[date].lessons}))});
  let seq=0;
  for (let from=0;from<text.length;) {
    let end=Math.min(text.length,from+131072);
    if (end<text.length && /[\uD800-\uDBFF]/.test(text[end-1])) end--;
    sql.exec('INSERT INTO roster_baseline_parts VALUES(?,?,?)',id,seq++,text.slice(from,end));
    from=end;
  }
}

export function listBaselines(sql,user,body) {
  authorise(sql,user);
  check(body.action==='list','Choose saved timetables.');
  return {items:[...sql.exec('SELECT id,name,start,finish,week,sources FROM roster_baselines ORDER BY saved DESC,rowid DESC')]
    .map(row=>({...row,sources:JSON.parse(row.sources)}))};
}

export function reuseBaseline(sql,previous,user,command) {
  authorise(sql,user);
  const input = command.reuseBaseline;
  check(Object.keys(command).length===2 && Object.hasOwn(command,'deployRevision') &&
    uuid(input?.id) && Object.keys(input).every(k=>['id','date','through','week','links','weekParity'].includes(k)) &&
    Array.isArray(input.links) && input.links.length>0 && input.links.length<=10,
    'Review the timetable and its dates.');
  const parts = [...sql.exec('SELECT seq, content FROM roster_baseline_parts WHERE id=? ORDER BY seq',input.id)];
  check(parts.length && parts.every((p,i)=>p.seq===i),'Saved timetable is incomplete. Import again.',409);
  const {staffIds,days}=JSON.parse(parts.map(r=>r.content).join(''));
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
