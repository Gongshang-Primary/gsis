// Classic's original JSON embeds a complete teacher workbook. Read it on this
// device and retain only the selected sheet, day, period count and names.
import {plannerClasses,plannerScope} from './roster-membership.js';
import {recessClassKeys} from './roster-rules.js';
import {validClasses} from './stapler-classes.js';
import {periods} from './suite-roster-policy.js';
import {remapCoverRefs,validateCoverRefs} from './roster-stapler-relief.js';

const check=(ok,message)=>{if (!ok) throw Error(message);};
const nameKey=value=>value.trim().normalize('NFKC').toLowerCase().replace(/\s+/g,' ');

export async function readClassicWorkbook(file) {
  const encoded=file.workbookBase64;
  check(file.dayFormat==null && typeof encoded==='string' && encoded.length,
    'Choose a Classic 4.3 workbook backup or save the selected day in Classic first.');
  check(encoded.length<=10666668,'The embedded workbook exceeds 8 MB. Save just one day in Classic first.');
  let bytes;
  try {
    const data=atob(encoded);
    bytes=new Uint8Array(data.length);
    for (let i=0;i<data.length;i++) bytes[i]=data.charCodeAt(i);
  } catch { throw Error('The embedded workbook is damaged. Save a new copy in Classic.'); }
  check(bytes.length<=8000000 && bytes[0]===80 && bytes[1]===75,
    'Choose a Classic backup containing a valid Excel workbook up to 8 MB.');
  // Use the same bounded parser as the baseline importer. It removes sheet
  // names, so verify the selected tab separately before using its roster.
  let model, sheets;
  try {
    if (!window.JSZip) await import('./roster-asc-jszip.min.js');
    if (!window.RosterConverter) await import('./roster-asc-converter.js');
    model=await window.RosterConverter.parseFile(bytes);
    const zip=await window.JSZip.loadAsync(bytes), part=zip.file('xl/workbook.xml');
    check(part && part._data.uncompressedSize<=1000000,'Workbook index too large.');
    const doc=new DOMParser().parseFromString(await part.async('string'),'application/xml');
    sheets=Array.from(doc.getElementsByTagNameNS('*','sheet'),node=>node.getAttribute('name'));
  } catch {
    throw Error('The embedded workbook could not be verified. Check the workbook in Classic or save a one day copy.');
  }
  const sheet=file.selectedSheet, day=file.selectedDay;
  const week=model.single ? 'single' : sheet==='Odd Week' ? 'odd' : sheet==='Even Week' ? 'even' : '';
  const source=model[week];
  check(sheets.includes(sheet) && sheets.length===(model.single?1:2) && source?.days.includes(day),
    'The selected sheet or weekday does not match the embedded workbook. Reopen the correct week in Classic.');
  return {sheet,day,week,perDay:source.perDay,names:source.blocks.map(b=>b.name)};
}

export function workbookReview(names,selected,staff,reviewed=new Map()) {
  const lookup=new Map(), represented=[], unmatched=[], blank=[];
  for (const p of staff) {
    const key=nameKey(p.name);
    lookup.set(key,lookup.has(key) ? null : p.id);
  }
  const known=new Map(), ambiguous=[], occupied=new Set(selected.map(t=>t.teacher));
  for (const name of names) {
    const key=nameKey(name), manual=reviewed.has(name);
    if ((known.has(key) && !(manual && known.get(key))) || (!manual && lookup.get(key)===null)) ambiguous.push(name);
    known.set(key,manual);
    const id=manual ? reviewed.get(name) : lookup.get(key);
    if (id && represented.includes(id)) ambiguous.push(name);
    if (id) represented.push(id);
    else unmatched.push(name);
    if (!occupied.has(name)) blank.push(name);
  }
  check(!ambiguous.length,'No unique match for these ambiguous workbook names. Check Plan staff and the source file. '+ambiguous.join(', '));
  const missing=staff.filter(p=>!represented.includes(p.id)).map(p=>p.name);
  return {represented,unmatched,blank,missing};
}

// Retain cards outside the workbook roster and park replaced lessons.
// Do not reuse file IDs for current cards.
export function mergeWorkbook(current,incoming,represented,classes={}) {
  const known=new Set(represented), retained=[];
  const used=new Set(current.map(row=>row.id));
  const ids=new Map(incoming.map(r=>[r.id,used.has(r.id)?crypto.randomUUID():r.id]));
  const rows=incoming.map(row=>({...row,id:ids.get(row.id),
    ...(row.coverRefs ? {coverRefs:remapCoverRefs(row,id=>ids.get(id))} : {})}));
  const signature=r=>JSON.stringify([r.teachers,plannerScope(r),r.subject,r.venue || '',r.periods,
    r.coverFor,!!r.pit,!!r.suspended,r.mat,r.recess,r.defaultPeriods]);
  const counts=new Map();
  for (const r of rows) counts.set(signature(r),(counts.get(signature(r)) || 0)+1);
  for (const row of current) {
    const key=signature(row);
    if (!row.coverRefs && counts.get(key)) { counts.set(key,counts.get(key)-1); continue; }
    if (row.pit || row.mat || row.recess || !row.teachers.some(id=>known.has(id))) {
      retained.push(row);
      continue;
    }
    const keep=row.teachers.filter(id=>!known.has(id));
    if (keep.length) {
      check(!row.coverFor && !row.coverRefs,'Review this shared cover before merging. Its team is only partly in the workbook.');
      retained.push({...row,id:crypto.randomUUID(),teachers:keep});
    }
    retained.push({...row,pit:true,teachers:row.teachers.filter(id=>known.has(id))});
  }
  const combined=[...retained,...rows];
  check(combined.length<=5000,'Too many cards after merging. Review the current draft before importing.');
  const knownClasses=[...(classes.customClasses || []),...(classes.emptyClasses || [])];
  check(validClasses(knownClasses,1000) && validClasses(plannerClasses(combined,knownClasses),1000),'The merged class list has conflicting names. Check Plan classes before importing.');
  validateCoverRefs(combined);
  const busy=new Set(), markers=new Set(), recess=new Set(), occupied=new Map();
  for (const row of combined) {
    if (row.mat) {
      const marker=JSON.stringify([row.mat,row.teachers,plannerScope(row),periods(row.periods)]);
      check(!markers.has(marker),'Review duplicate suspension markers before merging.');
      markers.add(marker);
    }
    if (row.pit || row.suspended) continue;
    const classes=recessClassKeys(row);
    if (row.recess) {
      check(!recess.has(classes[0]),'Review duplicate class recess before merging.');
      recess.add(classes[0]);
    }
    for (const p of periods(row.periods)) {
      for (const id of row.teachers) {
        const key=id+':'+p;
        check(!busy.has(key),'A retained lesson conflicts with the incoming teacher at P'+p+'. Review the cards or choose another teacher.');
        busy.add(key);
      }
      for (const name of classes) {
        const key=name+':'+p;
        check(!occupied.has(key) || !occupied.get(key) && !row.recess,
          'The incoming lesson overlaps a retained recess at P'+p+'. Review recess before merging.');
        occupied.set(key,!!row.recess);
      }
    }
  }
  return combined;
}
