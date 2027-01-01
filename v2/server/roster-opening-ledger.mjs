import { Problem, uuid } from './classes.mjs';
import { openingEligible } from '../public/roster-opening-source.js';
import { knownOpening, openingDifferences, openingSources, openingValue } from '../public/roster-opening-record.js';
import { copyPreview } from '../public/suite-roster-copy.js';
import { emptyDay } from '../public/suite-roster-policy.js';
import { plusDays } from '../public/suite-calendar-ui.js';

const admin=user=>{ if (user.role!=='admin') throw new Problem('Only administrators can review opening balances.',403); };
const validDate=d=>typeof d==='string' && /^20\d\d-\d\d-\d\d$/.test(d) &&
  Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10)===d;
const fields=(obj,keys)=>obj && typeof obj==='object' && !Array.isArray(obj) &&
  Object.keys(obj).length===keys.length && keys.every(k=>Object.hasOwn(obj,k));
const phrase=(value,max)=>typeof value==='string' && value===value.trim() && !!value.length &&
  value.length<=max && !/[\x00-\x1f]/.test(value);
const check=(ok,message)=>{if (!ok) throw new Problem(message || 'Check the reviewed opening balances.');};
const exists=sql=>[...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='roster_opening_history'")].length;
const annual=['given','entitlement','annual'];

export function openingHistory(sql,user,{date,before=Number.MAX_SAFE_INTEGER}) {
  admin(user);
  check(validDate(date) && Number.isSafeInteger(before) && before>0);
  if (!exists(sql)) return {items:[]};
  const records=[...sql.exec(`SELECT revision,actor,saved,request,detail FROM roster_opening_history
    WHERE date=? AND revision<? ORDER BY revision DESC LIMIT 11`,date,before)];
  const items=records.slice(0,10).map(({detail,...record})=>({...record,...JSON.parse(detail)}));
  return {items,...(records.length>10 && {before:items.at(-1).revision})};
}

// A retry can return the previous receipt, never reapply the old balances
// over a later correction. A receipt belongs to one actor and exact command.
export function openingReplay(sql,user,input) {
  admin(user);
  check(fields(input,['openingBalance']) && uuid(input.openingBalance?.requestId));
  if (!exists(sql)) return;
  const command=input.openingBalance;
  const [saved]=sql.exec('SELECT actor,revision,detail FROM roster_opening_history WHERE request=?',command.requestId);
  if (!saved) return;
  const {command:original}=JSON.parse(saved.detail);
  if (saved.actor!==user.email || JSON.stringify(original)!==JSON.stringify(command))
    throw new Problem('That receipt belongs to another review. Refresh the balances.',409);
  return {id:command.requestId,revision:saved.revision};
}

function checkEdits(command) {
  check(fields(command,['requestId','date','through','confirmed','reason','edits']));
  check(phrase(command.reason,1000),'Give a reason for the opening balances.');
  check(Array.isArray(command.edits) && command.edits.length && command.edits.length<=1536);
  const seen=new Set();
  for (const edit of command.edits) {
    check(fields(edit,['id','field','before','after','source','dated','reference']));
    const {id,field,before,after,source,dated,reference}=edit;
    check(typeof id==='string' && /^[a-zA-Z0-9_-]{1,54}$/.test(id) && ['given','entitlement','quota'].includes(field) &&
      !seen.has(id+'/'+field),'Check each active teacher and balance once.');
    seen.add(id+'/'+field);
    check(amount(field,before) && amount(field,after) && after.length<=24 && after!==before);
    check(typeof source==='string' && Object.hasOwn(openingSources,source) && !['copy','staff'].includes(source) && typeof dated==='boolean');
    if (source==='proposal') check(phrase(reference,200),'Check the Classic archive reference.');
    else check(reference==='');
    if (!['manual','workbook'].includes(source)) {
      check(field!=='quota' && /^\d{1,4}$/.test(after),'A Classic or pasted balance cannot change weekly R.');
      check((dated && command.through.slice(0,4)===command.date.slice(0,4)) || (!dated && source==='paste'),
        'Use a dated source from the same accounting year.');
    } else check(!dated);
  }
}

function amount(field,value) {
  return typeof value==='string' && (!value || knownOpening(value,field));
}

function applyFields(day,command) {
  check(day,'Choose an existing roster date.');
  const next=structuredClone(day), staff=new Map(next.staff.map(p=>[p.id,p]));
  for (const {id,field,before,after} of command.edits) {
    const person=staff.get(id);
    check(person && openingEligible(person),'Check each active teacher and balance once.');
    if (openingValue(person,field)!==before)
      throw new Problem('An opening value changed. Refresh and review the balance.',409);
    person[field]=after;
  }
  return next;
}

function checkCommand(command) {
  const {date,through,confirmed}=command;
  check(uuid(command.requestId) && confirmed===true && validDate(date) && through===plusDays(date,-1),
    'Review the cutoff immediately before this roster date.');
  if (Object.hasOwn(command,'copyFrom')) {
    check(fields(command,['requestId','date','through','confirmed','copyFrom','weekly','annual']) &&
      validDate(command.copyFrom) && typeof command.weekly==='boolean' && typeof command.annual==='boolean' &&
      command.copyFrom<date && (command.weekly || command.annual));
  } else checkEdits(command);
}

export function prepareOpening(previous,user,command) {
  admin(user);
  checkCommand(command);
  const date=command.date, prior=previous.days?.[date];
  let day,edits,publications;
  if (command.copyFrom) {
    const target=prior || {...emptyDay(date),...(previous.policy && {policy:previous.policy}),
      ...(previous.recess && {recess:previous.recess})};
    const result=copyPreview(previous,target,command.copyFrom,command);
    if ((command.annual && !result.canAnnual) || (command.weekly && !result.canWeekly))
      throw new Problem('Check the source opening and published periods before copying balances.',409);
    day=result.day;
    publications=result.publications;
    const source=new Map(previous.days[command.copyFrom].staff.map(person=>[person.id,person]));
    edits=openingDifferences([],day.staff).map(edit=>({...edit,
      sourceValue:openingValue(source.get(edit.id),edit.field),
      charged:result.credits.get(edit.id) || 0,
    }));
    check(edits.length,'No balances are available to carry forward.');
  } else day=applyFields(prior,command);
  return {
    next:{runs:[],published:{},...previous,days:{...previous.days,[date]:day}},
    detail:{command,...(edits && {edits,publications})},
  };
}

// A normal Staff save still supports first entry, including existing clients.
// Annual corrections through that route require an explicit reason as well.
// Weekly-only SMC adjustments are operational decisions, not annual openings.
export function recordOpening(sql,previous,data,user,revision,body,detail) {
  const records=[];
  if (detail) {
    records.push([detail.command.date,detail.command.requestId,detail]);
  } else if (user.role==='admin' && body.data.days) {
    for (const [date,day] of Object.entries(data.days || {})) {
      const prior=previous.days?.[date]?.staff;
      if (day.staff===prior) continue;
      const edits=openingDifferences(prior,day.staff,annual);
      if (!edits.length) continue;
      const reason=body.openingReason ?? '';
      if (reason || edits.some(e=>e.before!==''))
        check(phrase(reason,1000),'Give a reason for correcting annual opening balances.');
      records.push([date,null,{source:'staff',through:plusDays(date,-1),reason,edits}]);
    }
  }
  if (!records.length) return;
  sql.exec(`CREATE TABLE IF NOT EXISTS roster_opening_history(
    date TEXT, revision INTEGER, actor TEXT, saved INTEGER, request TEXT UNIQUE, detail TEXT, PRIMARY KEY(date,revision))`);
  const now=Date.now();
  for (const [date,request,record] of records)
    sql.exec('INSERT INTO roster_opening_history VALUES(?,?,?,?,?,?)',date,revision,user.email,now,request,JSON.stringify(record));
  return 'Reviewed opening balances · '+records.map(([date])=>date).join(', ');
}

// Offline recovery checks each private record against the public revision.
// No names, receipt IDs or field values are needed in the recovery report.
export function checkOpeningRecord(row) {
  const record=JSON.parse(row.detail), {command,edits}=record;
  check(validDate(row.date) && Number.isSafeInteger(row.saved) && row.saved>0);
  if (command) {
    checkCommand(command);
    check(command.date===row.date && row.request===command.requestId);
    if (!command.copyFrom) return check(fields(record,['command']));
    check(fields(record,['command','edits','publications']) &&
      Number.isInteger(record.publications) && record.publications>=0 && record.publications<=366);
  } else {
    check(fields(record,['source','through','reason','edits']) && record.source==='staff' &&
      row.request===null && record.through===plusDays(row.date,-1) &&
      (phrase(record.reason,1000) || (record.reason==='' && edits.every(e=>e.before===''))));
  }
  const seen=new Set();
  check(Array.isArray(edits) && edits.length);
  for (const edit of edits) {
    const {id,field,before,after}=edit;
    check(fields(edit,command ? ['id','field','before','after','sourceValue','charged'] : ['id','field','before','after']) &&
      typeof id==='string' && /^[a-zA-Z0-9_-]{1,54}$/.test(id) && !seen.has(id+'/'+field) &&
      amount(field,before) && amount(field,after) && before!==after);
    seen.add(id+'/'+field);
    if (command) {
      const {sourceValue,charged}=edit;
      check(before==='' && amount(field,sourceValue) && sourceValue!=='' && Number.isInteger(charged) &&
        charged>=0 && charged<=40*record.publications && (field==='quota' ? command.weekly :
          command.annual && ['given','entitlement'].includes(field)));
      const expected=field==='quota' ? Math.max(0,+sourceValue-charged) :
        field==='given' ? +sourceValue+charged : +sourceValue;
      check(+after===expected);
    } else check(annual.includes(field));
  }
}
