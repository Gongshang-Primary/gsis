import { rosterGroup } from './roster-quota.js';
import { periods } from './roster-periods.js';
import { schoolInterval } from './roster-period-time.js';

export const scheduleHeaders=['Roster date','Deploy edition','Staff ID','TTb name','Group','Roster revision','Approved periods'];
export const scheduleBells=starts=>Array.from({length:17},(_,p)=>starts?.[p]);
export const schoolDay=day=>day && day.verified!==false && day.schoolDay!==false &&
  day.lessons?.some(lesson=>!lesson.suspended);

// The individual form and Staff workbook use the same explicit choices.
// Deleting text alone may not lift a restriction or cancel a day off.
export function staffPeriods(record,previous,date) {
  const value=String(record.available ?? '').trim().toUpperCase();
  if (record.group==='Daily ad hoc') {
    delete record.approvedFor;
    return;
  }
  if (value==='DEFAULT') {
    record.available='';
    delete record.approvedFor;
  } else if (value==='NONE') {
    record.available='';
    record.approvedFor=date;
  } else if (!value && (previous?.available || previous?.approvedFor)) {
    throw Error('Enter NONE for a day off or DEFAULT to remove the override for '+record.name+'.');
  } else if (record.available!==previous?.available) {
    delete record.approvedFor;
  }
}

// The dated list, in imported order, defines membership. A name can
// invalidate a link, never create one. Do not guess employment from R.
export function scheduleRows(day,inputs,blocked) {
  const byId=new Map();
  for(const row of inputs.staff) byId.set(row.id,byId.has(row.id)?null:row);
  const excluded=new Set(blocked);
  return day.staff.map(person=>{
    const {id,name,group}=person;
    const match=byId.get(id);
    let reason='';
    if(person.active===false || person.baseline===false || excluded.has(id) ||
      group==='Daily ad hoc' || group==='Excluded') reason='Outside active baseline';
    else if(String(person.available??'').trim()) reason='Existing periods · '+person.available;
    else if(person.approvedFor===day.date) reason='No working periods confirmed';
    else if(!match || match.name?.trim()!==name || rosterGroup(match)!==group) reason='Check Deploy link and group';
    const policy=day.policy?.employmentRestrictedPeriods;
    const restricted=new Set([group,...(match?.employmentTags || [])].flatMap(tag=>policy?.[tag] || []));
    return {id,name,group,reason,restricted,quota:person.quota};
  });
}

function approvedPeriods(raw,starts) {
  if(raw==='NONE') return [];
  if(typeof raw!=='string' || !raw.trim() || raw.length>100) throw Error('Check approved periods.');
  const values=raw.split(',').flatMap(part=>periods(part,false));
  if(values.length!==new Set(values).size) throw Error('Duplicate working period.');
  if(values.some(p=>!schoolInterval(starts,p))) throw Error('Use P0 to P16 with recorded school bells.');
  return values.sort((a,b)=>a-b);
}

export function reviewSchedule(rows,updates,starts) {
  if(!Array.isArray(updates) || !updates.length || updates.length>rows.length)
    throw Error('Enter approved periods for at least one eligible teacher.');
  const byId=new Map(rows.map(row=>[row.id,row]));
  const seen=new Set();
  return updates.map(input=>{
    if(!input || Object.keys(input).length!==4 || !Object.hasOwn(input,'approved'))
      throw Error('Use only the working period template columns.');
    const {id,name,group,approved}=input;
    if(seen.has(id)) throw Error('Duplicate Staff ID. Check the schedule.');
    seen.add(id);
    const row=byId.get(id);
    if(!row || row.reason || row.name!==name || row.group!==group)
      throw Error('Staff and approved schedule must match the blank dated records. Refresh and review again.');
    let values;
    try {values=approvedPeriods(approved,starts);}
    catch(error) {throw Error(name+' · '+error.message);}
    const restricted=values.filter(p=>row.restricted.has(p));
    if(restricted.length) throw Error(name+' · Remove restricted periods '+restricted.map(p=>'P'+p).join(', ')+'.');
    return {id,name,group,approved:values.join(',') || 'NONE'};
  });
}

export function readSchedule(sheet,day,edition,revision,rows,starts) {
  const byId=new Map(rows.map(row=>[row.id,row]));
  const seen=new Set(),updates=[];
  for(const [date,version,id,name,group,roster,approved] of sheet) {
    if(date!==day.date || version!==edition) throw Error('Use the same Roster date and Deploy edition.');
    if(roster!==String(revision)) throw Error('Roster revision changed. Download a new template.');
    if(seen.has(id)) throw Error('Duplicate Staff ID. Check the schedule.');
    seen.add(id);
    const row=byId.get(id);
    if(!row || row.reason || row.name!==name || row.group!==group)
      throw Error('Staff and approved schedule must match the blank dated records.');
    if(approved) updates.push({id,name,group,approved});
  }
  return reviewSchedule(rows,updates,starts);
}
