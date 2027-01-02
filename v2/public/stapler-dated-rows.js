import {periods} from './suite-roster-policy.js';
import {recessClassKeys} from './roster-rules.js';
import {minute,planTime,sameBreakMinutes} from './stapler-times.js';
import {classNames,legacyClassKey,membership,plannerClasses,plannerClassNames,validMembership,lessonTextLimit} from './roster-membership.js';

const requireThat=(ok,message)=>{if (!ok) throw Error(message);};
function fields(object,allowed) {
  requireThat(object && typeof object==='object' && !Array.isArray(object),'Expected an object.');
  const unknown=Object.keys(object).filter(k=>!allowed.includes(k));
  requireThat(!unknown.length,'Unknown fields: '+unknown.join(', '));
}
function text(value,name,limit=lessonTextLimit,blank=false) {
  requireThat(typeof value==='string' && (blank || value.trim()) && value.trim()===value &&
    !/[\x00-\x1f\x7f]/.test(value) && value.length<=limit,
    'Check '+name+' (one line, up to '+limit+' characters, no outer spaces).');
  return value;
}
function unique(values,name) {
  requireThat(Array.isArray(values) && new Set(values).size===values.length,'Use a list of distinct '+name+'.');
  return values;
}
function note(value) {
  requireThat(typeof value==='string' && value.trim() && !/[\x00-\x08\x0b-\x1f\x7f]/.test(value),
    'Check instruction or note text. Use line feeds for new lines.');
}
const slot=(teacher,p)=>teacher+':'+p;
const active=row=>!row.recess && !row.mat && !row.suspended && !row.pit;
export const teacherPeriods=row=>row.teachers.length*periods(row.periods,false).length;
// A team contributes one card per teacher and period. Each class pane
// repeats that card once per explicit class. A group alone has no class.
export function gridTotals(rows,known=[]) {
  const catalogue=new Set(known.map(legacyClassKey));
  const groups=[],other=[],shared=[];
  let teachers=0,classes=0,unassignedGroupPeriods=0,otherPeriods=0,sharedPeriods=0,extraAppearances=0;
  for(const row of rows) {
    if(!active(row))continue;
    const cards=teacherPeriods(row);
    const keys=new Set(classNames(row).flatMap(name=>catalogue.has(legacyClassKey(name))
      ? [name] : plannerClassNames({className:name})).map(legacyClassKey));
    teachers+=cards;
    classes+=cards*keys.size;
    if(!keys.size) {
      if(membership(row)[1]) {groups.push(row);unassignedGroupPeriods+=cards;}
      else {other.push(row);otherPeriods+=cards;}
    } else if(keys.size>1) {
      shared.push(row);
      sharedPeriods+=cards;
      extraAppearances+=cards*(keys.size-1);
    }
  }
  return {teachers,classes,groups,other,shared,unassignedGroupPeriods,otherPeriods,sharedPeriods,extraAppearances};
}
function index(rows) {
  const map=new Map();
  for (const row of rows) if (active(row))
    for (const id of row.teachers) for (const p of periods(row.periods,false)) map.set(slot(id,p),row);
  return map;
}
// Match the duty independently of generated card IDs. A later edit can split
// a block. Never move an instruction to a different duty by position alone.
export function instructionStatus(sheet,lessons) {
  if (!sheet.entries.length) return [];
  const current=index(lessons);
  return sheet.entries.map(e=>e.teachers.every(id=>periods(e.periods,false).every(p=>{
    const row=current.get(slot(id,p));
    return row && !row.coverFor && !row.coverRefs && row.subject===e.subject && row.className===e.className &&
      !!row.groupOnly===!!e.groupOnly && (row.venue || '')===e.venue &&
      row.teachers.length===e.teachers.length && row.teachers.every(t=>e.teachers.includes(t));
  })));
}

export function describeDuty(row,names) {
  return ['P'+row.periods.split(',').join(', P'),row.teachers.map(id=>names.get(id) || 'Previous teacher').join(', '),
    row.subject,row.className,row.venue].filter(Boolean).join(' · ');
}

// A planning alias survives a link. Preserve the original names and text
// before the alias identifies somebody else. A note has no duty binding.
export function separateInstructions(sheet,staff,changed,reason) {
  const names=new Map(staff.map(t=>[t.id,t.name]));
  const notes=sheet.notes.slice(),entries=[];
  for(const [i,e] of sheet.entries.entries()) {
    if(changed(e,i)) notes.push('Previous duty only. '+reason+' · '+e.ref+' · '+describeDuty(e,names)+'\n'+e.instruction);
    else entries.push(e);
  }
  return {...sheet,notes,entries};
}

export function separateChangedDuties(sheet,staff,lessons) {
  const matches=instructionStatus(sheet,lessons);
  return separateInstructions(sheet,staff,(_,i)=>!matches[i],'Duty changed');
}

// The server stores only the notes and their original duty coordinates in
// the dated revision. They never become subjects or operational directions.
export function checkWorksheet(sheet,date,lessons) {
  fields(sheet,['date','notes','entries']);
  requireThat(sheet.date===date && Array.isArray(sheet.notes) && Array.isArray(sheet.entries),
    'Check the planning notes and their date.');
  sheet.notes.forEach(note);
  const refs=new Set(),seen=new Set();
  for(const e of sheet.entries) {
    fields(e,['ref','teachers','periods','className','groupOnly','subject','venue','instruction']);
    text(e.ref,'source reference');
    requireThat(!refs.has(e.ref),'Duplicate instruction reference.');
    refs.add(e.ref);
    note(e.instruction);
    requireThat(unique(e.teachers,'teachers').length && typeof e.periods==='string' &&
      typeof e.className==='string' && validMembership(e),'Check duty details for '+e.ref+'.');
    const slots=periods(e.periods,false);
    for(const id of e.teachers) for(const p of slots) {
      const key=slot(id,p);
      requireThat(typeof id==='string' && !seen.has(key),'Repeated duty instruction at '+e.ref+'.');
      seen.add(key);
    }
  }
  const mismatch=instructionStatus(sheet,lessons).indexOf(false);
  if(mismatch!==-1) {
    const e=sheet.entries[mismatch];
    throw Error('Instruction '+e.ref+' at P'+e.periods+' no longer matches the duty. Review Planning notes in Plan management before saving.');
  }
}

// Only the aliases local to this date may leave in a private notes file.
// Never look up a replacement teacher by name, position or timetable ID.
const notesFormat='gsis-stapler-private-notes-v1';
function dutyEvidence({staff,starts,ends}) {
  const people=new Map(),seen=new Set(),duplicates=new Set();
  for(const person of staff) {
    if(seen.has(person.name))duplicates.add(person.name);
    seen.add(person.name);
    people.set(person.id,person);
  }
  function who(alias) {
    const person=people.get(alias);
    requireThat(person && !duplicates.has(person.name),'A teacher is missing or ambiguous. Check the original dated plan.');
    return {alias,name:person.name,guest:!!person.guest};
  }
  function times(block) {
    return periods(block,false).map(p=>{
      requireThat(starts?.[p] && (!ends || ends[p]),'Verify the period times in this plan.');
      return planTime(p,starts,ends);
    });
  }
  return {who,times};
}

export function notesBackup(plan) {
  const {date,version,worksheet}=plan;
  checkWorksheet(worksheet,date,plan.lessons);
  requireThat(worksheet.notes.length || worksheet.entries.length,'There are no planning notes to save.');
  const {who,times}=dutyEvidence(plan);
  const entries=worksheet.entries.map(e=>({...e,teachers:e.teachers.map(who),times:times(e.periods)}));
  return {format:notesFormat,date,version,local:!!plan.dirty,notes:worksheet.notes.slice(),entries};
}

export function restoreNotes(file,plan) {
  fields(file,['format','date','version','local','notes','entries']);
  requireThat(file.format===notesFormat && Number.isSafeInteger(file.version) && file.version>=0 &&
    typeof file.local==='boolean' && Array.isArray(file.notes) && Array.isArray(file.entries) &&
    (file.notes.length || file.entries.length),'Choose a private planning notes file.');
  requireThat(file.date===plan.date,'Choose the private notes for '+plan.date+'.');
  const {who,times}=dutyEvidence(plan);
  const entries=file.entries.map(item=>{
    requireThat(item && Array.isArray(item.teachers) && typeof item.periods==='string','Check the duty and its teachers.');
    const {times:original,teachers,...entry}=item;
    requireThat(JSON.stringify(times(entry.periods))===JSON.stringify(original),
      'Period times differ. Check the original dated plan.');
    return {...entry,teachers:teachers.map(person=>{
      fields(person,['alias','name','guest']);
      const current=who(person.alias);
      requireThat(current.name===person.name && current.guest===person.guest,
        'A teacher name or link changed. Review the original instructions separately.');
      return current.alias;
    })};
  });
  const sheet={date:plan.date,notes:file.notes.slice(),entries};
  checkWorksheet(sheet,plan.date,plan.lessons);
  return sheet;
}

// Compare every active teacher period, independent of generated IDs, row
// order and how consecutive periods were grouped on the last save.
function sameDuties(before,incoming) {
  const existing=index(before);
  for(const {row} of incoming) for(const id of row.teachers) for(const p of periods(row.periods,false)) {
    const key=slot(id,p),prior=existing.get(key);
    if(!prior || prior.subject!==row.subject || prior.className!==row.className ||
      !!prior.groupOnly!==!!row.groupOnly || (prior.venue || '')!==row.venue ||
      prior.teachers.length!==row.teachers.length || prior.teachers.some((t,i)=>row.teachers[i]!==t)) return false;
    existing.delete(key);
  }
  return existing.size===0;
}

export function prepareRows(file,plan) {
  const issues=[];
  try {
    fields(file,['format','date','mode','notes','rows','represented']);
    requireThat(file.format==='gsis-stapler-rows-v1','Choose a STAPLER dated rows file.');
    requireThat(file.date===plan.date,'Wrong date. Open the file for '+plan.date+'.');
    requireThat(['authoritative','replace','overlay','teachers'].includes(file.mode),'Choose authoritative, replace, overlay or teachers explicitly.');
    requireThat(file.mode==='teachers' || file.represented===undefined,'Only teachers mode accepts a represented list.');
    requireThat(Array.isArray(file.rows) && (file.rows.length || file.mode==='teachers'),'Include at least one timetable row.');
    requireThat(file.notes===undefined || Array.isArray(file.notes),'Use a list for notes.');
    const worksheet={date:plan.date,notes:file.notes ?? [],entries:[]};
    worksheet.notes.forEach(note);
    const prior=plan.lessons;
    requireThat(!prior.some(r=>r.coverFor || r.coverRefs),'Review existing relief first. Linked cover cannot be replaced by a worksheet.');
    const names=new Map();
    for (const teacher of plan.staff) names.set(teacher.name,names.has(teacher.name)?null:teacher.id);
    function teacherId(name) {
      requireThat(names.get(name),'Unknown or ambiguous teacher “'+name+'”. Use the exact plan name.');
      return names.get(name);
    }
    const represented=file.mode==='teachers' ? new Set(unique(file.represented,'represented teachers').map(teacherId)) : null;
    requireThat(!represented || represented.size,'List each represented teacher, including blank days.');
    const classes=new Set(plannerClasses(prior,plan.knownClasses));
    const incoming=[],refs=new Set(),taken=new Map(),moves=new Map();
    const breaks=new Map(prior.filter(r=>r.recess).map(r=>[r.className,r]));
    for (const [i,r] of file.rows.entries()) {
      let ref='Row '+(i+1);
      try {
        fields(r,r?.recess===true ? ['ref','periods','classes','recess'] :
          ['ref','teachers','periods','subject','classes','group','venue','instruction']);
        ref=text(r.ref,'source reference');
        requireThat(!refs.has(ref),'Duplicate source reference.');
        refs.add(ref);
        const slots=unique(r.periods,'period numbers');
        requireThat(slots.length && slots.every((p,j)=>Number.isInteger(p) && p>=0 && p<plan.count &&
          (!j || slots[j-1]+1===p)),'Choose consecutive periods from P0 to P'+(plan.count-1)+'.');
        const members=unique(r.classes,'classes');
        for (const name of members) requireThat(classes.has(name),'Unknown class “'+name+'”. Check the plan class list.');
        const block=slots.join(',');
        if (r.recess) {
          const name=members[0];
          requireThat(members.length===1 && breaks.has(name) && !moves.has(name),
            'Identify one existing class recess once. Use Manage recess to add a missing break.');
          const recess=breaks.get(name);
          requireThat(!recess.pit,'Place this parked break using Manage recess before changing its time.');
          const base=periods(recess.defaultPeriods,false);
          if(base.length!==slots.length) {
            requireThat(plan.starts,'Check the period times before moving recess.');
            const bells=Array.from({length:plan.count},(_,p)=>{
              const [start,end]=planTime(p,plan.starts,plan.ends);
              return {startMinutes:minute(start),endMinutes:minute(end)};
            });
            requireThat(sameBreakMinutes(base,slots,bells),'Check the recess duration and gaps between periods.');
          }
          moves.set(name,block);
          continue;
        }
        const teachers=unique(r.teachers,'teacher names').map(teacherId);
        requireThat(teachers.length,'Choose a teacher for this duty.');
        requireThat(!represented || teachers.every(id=>represented.has(id)),'Include each incoming teacher in represented.');
        const subject=text(r.subject,'subject or duty');
        const venue=text(r.venue===undefined?'':r.venue,'venue',lessonTextLimit,true);
        const group=text(r.group===undefined?'':r.group,'teaching group',lessonTextLimit,true);
        const className=[members.join(', '),group].filter(Boolean).join(' · ');
        const row={teachers,periods:block,subject,className,venue,...(!members.length && group ? {groupOnly:true}:{})};
        requireThat(!group.includes(' · ') && validMembership(row) &&
          JSON.stringify(plannerClassNames(row))===JSON.stringify(members),'Check classes and teaching group.');
        if (r.instruction!==undefined && r.instruction!=='') {
          note(r.instruction);
          worksheet.entries.push({...row,ref,instruction:r.instruction});
        }
        for (const id of teachers) for (const p of slots) {
          const key=slot(id,p);
          requireThat(!taken.has(key),'Teacher already listed at '+taken.get(key)+' for P'+p+'.');
          taken.set(key,ref);
        }
        incoming.push({ref,row:{...row,id:crypto.randomUUID(),suspended:false}});
      } catch(error) {issues.push(ref+' · '+error.message);}
    }
    if(issues.length) return {issues};
    const authoritative=file.mode==='authoritative',partial=!authoritative && file.mode!=='replace';
    requireThat(incoming.length || partial,'A replacement must include teaching or duty rows.');
    const retained=[],removed=[],parked=[];
    const unchanged=authoritative && sameDuties(prior,incoming);
    const replaces=(id,p)=>represented ? represented.has(id) : taken.has(slot(id,p));
    for(const row of prior) {
      if(row.recess && moves.has(row.className)) {
        retained.push({...row,periods:moves.get(row.className)});
        continue;
      }
      if(!active(row) || unchanged) { retained.push(row);continue; }
      if(authoritative) {
        parked.push({...row,pit:true});
        removed.push(row);
        continue;
      }
      const keep=partial ? periods(row.periods,false).filter(p=>{
        const hits=row.teachers.filter(id=>replaces(id,p));
        if(hits.length && hits.length!==row.teachers.length) issues.push('P'+p+' · '+row.subject+' '+row.className+
          ' is shared. Include all the teachers for this period.');
        return !hits.length;
      }) : [];
      if(keep.length===periods(row.periods,false).length) retained.push(row);
      else {
        removed.push(row);
        if(keep.length) retained.push({...row,periods:keep.join(',')});
      }
    }
    const recess=new Set();
    for (const row of retained) if (row.recess && !row.pit)
      for (const p of periods(row.periods,false)) recess.add(slot(recessClassKeys(row)[0],p));
    function checkBreak(row,ref) {
      for (const key of recessClassKeys(row)) for (const p of periods(row.periods,false))
        if (recess.has(slot(key,p))) issues.push(ref+' · '+row.className+' has recess at P'+p+'. Review the class break.');
    }
    for (const {row,ref} of incoming) checkBreak(row,ref);
    for (const row of retained) if (active(row)) checkBreak(row,row.subject);
    if(issues.length)return {issues};
    const lessons=unchanged ? retained : retained.concat(parked,incoming.map(x=>x.row));
    requireThat(lessons.length<=5000,'The resulting plan exceeds the 5000 card allowance.');
    let archived=0;
    if (partial && plan.worksheet) {
      const remainingEntries=[];
      for (const entry of plan.worksheet.entries) {
        const remaining=periods(entry.periods,false).filter(p=>!entry.teachers.some(id=>replaces(id,p)));
        if (remaining.length) remainingEntries.push({...entry,periods:remaining.join(',')});
      }
      const kept=separateChangedDuties({...plan.worksheet,entries:remainingEntries},plan.staff,lessons);
      archived=remainingEntries.length-kept.entries.length;
      worksheet.notes=[...new Set([...kept.notes,...worksheet.notes])];
      worksheet.entries.push(...kept.entries);
    }
    checkWorksheet(worksheet,plan.date,lessons);
    return {issues,lessons,removed,retained,incoming,worksheet,moves,represented,archived,
      authoritative,parked,unchanged,assignments:taken.size};
  } catch(error) {return {issues:[error.message]};}
}
