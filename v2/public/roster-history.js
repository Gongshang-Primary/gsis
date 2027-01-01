// Read only, in memory. Classic activity and V2 publications are different
// records. Compare dates, never join by name or transfer a charge.
import { comparisonEvidence, rememberEvidence } from './roster-history-evidence.js';
import { daysBetween, plusDays } from './suite-calendar-ui.js';
import { requireThat } from './suite-roster-policy.js';

export const coverageKinds = ['tracked','preserved','partial','partial-preserved','unknown','future'];
export const validDate = v => typeof v==='string' && /^20\d\d-\d\d-\d\d$/.test(v) &&
  Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,10)===v;
const validId = v => typeof v==='string' && !!v.trim() && v.length<=256;
const period = n => Number.isInteger(n) && n>=0 && n<=39;
const array = v => Array.isArray(v) && v.length<=50000;
const revision = n => Number.isSafeInteger(n) && n>=0;
export const validStamp = t => typeof t==='string' && Number.isFinite(Date.parse(t)) &&
  new Date(t).toISOString()===t.replace(/(T\d\d:\d\d:\d\d)Z$/,'$1.000Z');
export function historyDates(from,to) {
  requireThat(validDate(from) && validDate(to) && from<=to && daysBetween(from,to)<366,
    'Use one Classic report covering 1 to 366 days.');
  return Array.from({length:daysBetween(from,to)+1},(_,i)=>plusDays(from,i));
}

export function checkWeek(week,end,periods,from,to) {
  requireThat(validDate(week) && new Date(week).getUTCDay()===1 && end===plusDays(week,6) &&
    week<=to && end>=from && Number.isFinite(periods) && periods>=0 && periods<=500,
    'Check the imported Monday, week end and weekly relief amount.');
}

function parse(text) {
  try { return JSON.parse(text); } catch { throw Error('Choose a valid Classic Statistics JSON file.'); }
}

// Bound the decompressed size while streaming, before parsing the report.
async function unpack(wire) {
  requireThat(wire.schema===1 && !wire.unchanged && Number.isSafeInteger(wire.bytes) &&
    wire.bytes>0 && wire.bytes<=12000000 && typeof wire.data==='string' &&
    ['json-v1','gzip-base64-v1'].includes(wire.encoding),'Choose a complete Classic Statistics response.');
  let text=wire.data;
  if (wire.encoding==='gzip-base64-v1') {
    try {
      const bytes=Uint8Array.from(atob(text),c=>c.charCodeAt(0));
      const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
      const decoder=new TextDecoder('utf-8',{fatal:true});
      let length=0;
      text='';
      for (;;) {
        const {done,value}=await reader.read();
        if (done) break;
        length+=value.byteLength;
        if (length>wire.bytes) { await reader.cancel(); throw Error(); }
        text+=decoder.decode(value,{stream:true});
      }
      text+=decoder.decode();
    } catch { throw Error('The compressed Statistics response is incomplete or too large.'); }
  }
  requireThat(new TextEncoder().encode(text).length===wire.bytes,'The Statistics response is incomplete.');
  const report=parse(text);
  requireThat(report?.revision===wire.revision && report?.today===wire.today,
    'The Statistics revision or reporting date changed.');
  return report;
}

export async function historyJson(text) {
  let report=parse(text);
  if (report?.ok===true) report=report.data;
  if (report?.encoding) report=await unpack(report);
  requireThat(report?.schema===1 && revision(report.revision) && validDate(report.today) &&
    validStamp(report.checkedAt) && [report.people,report.activityRows,report.absenceRows,report.importedWeekly,
      report.coverage].every(array),'Choose a complete Classic Statistics report.');
  const {from,to,today,checkedAt,archive}=report, dates=historyDates(from,to);
  if (archive!==undefined) requireThat(archive?.readOnly===true && validId(archive.id) &&
    archive.throughDate===today && to<=today,'Check the archive cutoff and source.');
  const people=new Map();
  const details=new Map(dates.map(date=>[date,{slots:[],absences:new Map()}])),weekly=[];
  for (const row of report.people) {
    requireThat(validId(row?.id) && !people.has(row.id),'Missing or duplicate Classic teacher ID.');
    people.set(row.id,validId(row.name) ? row.name : '');
  }
  const days=new Map(dates.map(date=>[date,{date,relief:0,combined:0,unknown:0,absent:0,recorded:0}]));
  for (const row of report.coverage) {
    const d=days.get(row?.date);
    requireThat(d && !d.coverage && coverageKinds.includes(row.status) && (row.date>today)===(row.status==='future'),
      'Check the Classic coverage dates and status.');
    d.coverage=row.status;
  }
  requireThat(report.coverage.length===dates.length,'Some Classic coverage dates are missing.');
  function each(rows,visit) {
    const ids=new Set();
    for (const row of rows) {
      requireThat(validId(row?.id) && !ids.has(row.id) && people.has(row.staffId),
        'Unknown teacher or duplicate Classic record.');
      ids.add(row.id);
      visit(row);
    }
  }
  const slots=new Map(), weeks=new Map();
  each(report.absenceRows,row=>{
    const d=days.get(row.date);
    requireThat(d && (row.periods===null || (Array.isArray(row.periods) && row.periods.every(period))),
      'Check the Classic absence dates and periods.');
    const {absences}=details.get(row.date);
    if (!absences.has(row.staffId)) {
      d.absent++;
      absences.set(row.staffId,{name:people.get(row.staffId),aliases:new Set(),periods:new Set()});
    }
    const record=absences.get(row.staffId);
    if (validId(row.name) && row.name!==record.name) record.aliases.add(row.name);
    // Classic distinguishes a known empty timetable from a missing snapshot.
    if (row.periods===null) record.unknown=true;
    else for (const period of row.periods) record.periods.add(period);
  });
  each(report.activityRows,row=>{
    const d=days.get(row.date);
    requireThat(d && period(row.period) && ['relief','combine'].includes(row.kind) &&
      ['published','completed','unconfirmed'].includes(row.status),'Check the Classic duty date, period and status.');
    const key=JSON.stringify([row.date,row.staffId,row.period]);
    const slot=slots.get(key) || {d,recorded:true,records:[]};
    slot.records.push(row);
    slot.recorded &&= row.status==='completed';
    slot.combined ||= row.kind==='combine';
    slot.unknown ||= row.status==='unconfirmed' || row.accountingUnconfirmed || row.actualReviewRequired;
    slots.set(key,slot);
  });
  for (const slot of slots.values()) {
    // Classic can represent one combination with multiple lesson rows.
    // Several ordinary relief records are disputed, even at equal charges.
    if (slot.records.length>1 && !slot.combined) slot.unknown=true;
    slot.d[slot.unknown?'unknown':slot.combined?'combined':'relief']++;
    if (!slot.unknown && slot.recorded) slot.d.recorded++;
    const [first]=slot.records;
    // A single combined period may have several original lesson receipts.
    // Keep the safe fields of every row, distinct from the counted slot.
    const records=slot.records.map(row=>{
      const field=k=>validId(row[k]) ? row[k] : '';
      return {staff:row.staffId,name:field('name') || people.get(row.staffId),period:row.period,kind:row.kind,
        className:field('className'),groupName:field('groupName'),subject:field('subject'),venue:field('venue'),
        status:row.status==='completed'?'Recorded complete':'Published',
        origin:row.id+' · '+(['preserved','retained'].includes(row.source)?row.source:'Source unknown')};
    });
    details.get(slot.d.date).slots.push({...(records.length===1 ? records[0] : {}),
      staff:first.staffId,name:people.get(first.staffId),period:first.period,
      kind:slot.combined?'combine':'relief',unknown:!!slot.unknown,records});
  }
  each(report.importedWeekly,row=>{
    checkWeek(row.week,row.to,row.periods,from,to);
    const key=JSON.stringify([row.staffId,row.week]);
    requireThat(!weeks.has(key),'Duplicate weekly relief for a teacher.');
    weeks.set(key,{week:row.week,end:row.to,periods:row.periods});
    weekly.push({staff:row.staffId,name:people.get(row.staffId),...weeks.get(key)});
  });
  return rememberEvidence({from,to,checkedAt,source:'Classic Statistics · Revision '+report.revision+
    (archive ? ' · Archive '+archive.id+' through '+archive.throughDate : ''),
    warnings:Array.isArray(report.warnings) ? report.warnings.length : 0,
    days:[...days.values()],weeks:[...weeks.values()]},details,weekly);
}

export function compareHistory(source,summary) {
  const online=new Map(summary.details.map(d=>[d.date,d]));
  const compare=comparisonEvidence(source,summary);
  return source.days.map(row=>{
    const d=online.get(row.date);
    const available=Number.isInteger(d?.relief) && Number.isInteger(d?.combined);
    const full=['tracked','preserved','tracked or preserved'].includes(row.coverage) && !row.unknown;
    const count=row.relief+row.combined;
    const proof=available && full ? compare(d) : {scope:'Comparison unavailable',rows:[]};
    const result=!full ? 'Check Classic coverage' : !available ? 'V2 unavailable' :
      d.relief!==count || d.combined!==row.combined ? 'Different counts' :
      proof.rows.some(r=>r.reason==='Ambiguous name' || r.reason.startsWith('Check')) ? 'Check identities' :
      proof.rows.length ? 'Different duties' : 'Same counts';
    return {date:row.date,coverage:row.coverage,unknown:row.unknown,result,
      scope:proof.scope,discrepancies:proof.rows,
      classic:full || count ? count+' / '+row.combined : 'Unknown',
      recorded:row.recorded===undefined || (!full && !row.recorded) ? 'Unknown' : row.recorded,
      v2:available ? d.relief+' / '+d.combined : 'Unavailable',
      classicAbsent:row.absent===undefined || (!full && !row.absent) ? 'Unknown' : row.absent,
      v2Absent:d?.absentDays ?? 'Unavailable',status:d?.status || 'Missing'};
  });
}
