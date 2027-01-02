// These choices belong to one local import. File ids identify rows in that
// file only. The existing plan supplies every destination id and authority.
import { nativeName, compactFormat, compactGuests } from './roster-stapler-native.js';
import { privateText } from './roster-stapler-relief.js';
import { enhanceStaffSelect } from './staff-picker.js';
import { button, el } from './ui.js';

function sourceRows(file, date, workbook) {
  if (['Stapler','Staple'].includes(file?.app)) {
    const names = file.dayFormat === 1 ? file.teachers : workbook?.names;
    const added = file.addedTeachers ?? [];
    if (file.selectedDate !== date || !Array.isArray(names) || names.length > 500 ||
        !Array.isArray(added) || added.length > 500) return [];
    const relief=file.adHocTeachers ?? [];
    if (!Array.isArray(relief) || relief.length>500) return [];
    const planning=new Set([...added,...relief]);
    return [...new Set([...names,...planning])].map((name,i) => ({ref:'classic:'+i,name,planning:planning.has(name)}));
  }
  if (file?.format === 'gsis-stapler/2') {
    const day = file.data?.days?.[date];
    if (day?.date !== date || !Array.isArray(day.staff) || day.staff.length > 512) return [];
    return day.staff.map(p => ({ref:p?.id,name:p?.name,planning:p?.guest}));
  }
  if (file?.format === compactFormat) {
    if (file.date!==date || !Array.isArray(file.names) || file.names.length>512) return [];
    const guests=compactGuests(file);
    return file.names.map((name,ref)=>({ref,name,planning:guests.has(ref)}));
  }
  const plan = file?.schema === 2 ? file.plan : file;
  if (plan?.schema !== 1 || plan.date !== date || (file.date && file.date !== date) ||
      !Array.isArray(plan.teachers) || plan.teachers.length > 500) return [];
  return plan.teachers.map(t => ({ref:t?.staffId,name:t?.timetableName,alias:t?.name,planning:t?.adhoc}));
}

export function teacherMatches(file, {staff,date}, workbook) {
  const rows = sourceRows(file,date,workbook);
  const compact = file?.format === compactFormat;
  const key = compact ? name => name.trim().toLowerCase() : nativeName;
  const valid = name => typeof name === 'string' && name.trim() && name.length <= 160 &&
    !/[\x00-\x1f]/.test(name) && !privateText.test(name);
  // Let the original format reader explain malformed input. Never offer
  // mappings that could make invalid identifiers or labels acceptable.
  if (rows.length > 512 || new Set(rows.map(r => r.ref)).size !== rows.length ||
      rows.some(r => (!compact && (typeof r.ref !== 'string' || !r.ref.trim())) ||
        !valid(r.name) || (r.alias !== undefined && !valid(r.alias)))) return [];
  const counts = new Map();
  for (const r of rows) {
    r.keys = new Set([key(r.name),key(r.alias || r.name)]);
    for (const k of r.keys) counts.set(k,(counts.get(k) || 0)+1);
  }
  const plan = staff.map(p => ({id:p.id,key:key(p.name),guest:p.guest}));
  return rows.map(({ref,name,alias,keys,planning},index) => {
    const candidates = plan.filter(p => keys.has(p.key));
    const matches = candidates.map(p=>p.id);
    const conflict = !!planning && candidates.some(p=>!p.guest);
    const ambiguous = conflict || matches.length > 1 || [...keys].some(k => counts.get(k) > 1);
    const label = name + (alias && name !== alias ? ' (' + alias + ')' : '');
    return {ref,index,label,keys,matches,ambiguous,...(planning && {planning:true,conflict}),automatic:ambiguous ? undefined : matches[0]};
  });
}

export function checkTeacherMatches(rows, mapping, options) {
  if (mapping.size && !(options.canMapTeachers===true && options.canConfigure===true))
    throw Error('Only a Roster administrator managing this date can match teachers.');
  const ids = new Set(options.staff.map(p => p.id)), used = new Map();
  const source = new Set(rows.map(r => r.ref));
  for (const [ref,id] of mapping) if (!source.has(ref) || !ids.has(id))
    throw Error('The teacher list changed. Review the file again.');
  for (const row of rows) {
    const id = mapping.get(row.ref) ?? row.automatic;
    if (row.conflict && !id) throw Error(row.label+' is a planning teacher. Review this match before assigning a school teacher.');
    if (row.ambiguous && !id) throw Error('No unique current match for '+row.label+
      '. A Roster administrator must review the teacher names.');
    if (!id) continue; // Native setup can add planning guests. Card readers reject missing links.
    if (used.has(id)) throw Error('Choose different plan teachers for file rows '+
      used.get(id)+' and '+(row.index+1)+'. Two names cannot share one teacher.');
    used.set(id,row.index+1);
  }
}

// Similarity orders suggestions only. It can never grant a match.
const simple = name => nativeName(name).replace(/^(mr|mrs|ms|mdm|miss|dr)\.?\s+/,'')
  .replace(/\((sre|fajt|bt|ut|rt|4\/5)\)/g,'').replace(/[^\p{L}\p{N}]/gu,'');
function distance(a,b) {
  let row = Array.from({length:b.length+1},(_,i)=>i);
  for (let i=1; i<=a.length; i++) {
    const next = [i];
    for (let j=1; j<=b.length; j++) next.push(Math.min(row[j]+1,next[j-1]+1,
      row[j-1]+Number(a[i-1]!==b[j-1])));
    row = next;
  }
  return row.at(-1);
}

export function suggestedTeachers(row, staff) {
  if (row.matches.length) return row.matches;
  const keys = [...row.keys].map(simple).filter(Boolean);
  const scores = [];
  for (const p of staff) {
    const name = simple(p.name);
    let score = Infinity;
    for (const key of keys) {
      const limit = Math.ceil(key.length/4);
      if (!name || Math.abs(key.length-name.length)>limit) continue;
      const difference = distance(key,name);
      if (difference<=limit) score = Math.min(score,difference);
    }
    if (Number.isFinite(score)) scores.push({id:p.id, score});
  }
  return scores.sort((a,b)=>a.score-b.score).slice(0,5).map(p=>p.id);
}

export function reviewTeacherMatches(host, rows, state, options, change) {
  if (!rows.length) return;
  const {staff,canMapTeachers,canConfigure} = options;
  const {mapping} = state;
  const issues = rows.filter(row => !row.automatic);
  if (canMapTeachers===true && canConfigure===true) {
    const details = el('details'), file = el('select'), plan = el('select');
    const source = el('label','Teacher in file'), target = el('label','Teacher in this plan');
    source.append(file);
    target.append(plan);
    details.open = !!issues.length || state.index !== undefined;
    details.append(el('summary','Review teacher matches · '+rows.length),
      el('p','Match each file row to a different teacher in this plan. Suggestions need your decision. Choices apply to this import only. School links stay unchanged.'),
      source,target);
    const names = new Map(staff.map(p=>[p.id,p.name]));
    for (const r of rows) {
      const status = mapping.has(r.ref) ? 'Reviewed' : r.ambiguous ? 'Ambiguous' : r.automatic ? 'Matched' : 'No match';
      file.add(new Option((r.index+1)+' · '+r.label+' · '+status,String(r.index)));
    }
    file.value = String(state.index ?? issues[0]?.index ?? 0);
    const note = el('p',null,'hint');
    details.append(note);
    const refresh = () => {
      const row = rows[Number(file.value)];
      const suggested = new Map(suggestedTeachers(row,staff).map((id,i)=>[id,i]));
      const fallback = row.automatic ? 'Use matched name · '+names.get(row.automatic) :
        row.ambiguous ? 'Choose a plan teacher' : 'No current match';
      plan.replaceChildren(new Option(fallback,''));
      const choices = staff.map((p,i)=>({p,i,possible:suggested.has(p.id)}))
        .sort((a,b)=>(suggested.get(a.p.id) ?? Infinity)-(suggested.get(b.p.id) ?? Infinity));
      for (const {p,i,possible} of choices)
        plan.add(new Option(p.name+(p.guest?' · Planning teacher':'')+' · Row '+(i+1)+
          (possible && !row.automatic?' · Possible match':''),String(i)));
      plan.value = mapping.has(row.ref) ? String(staff.findIndex(p=>p.id===mapping.get(row.ref))) : '';
      note.textContent = row.conflict ? 'The file marks this as an added teacher. Verify the person before choosing a school teacher with the same name.' :
        row.ambiguous ? 'More than one possible identity. Check both names and the file row.' :
        row.automatic ? 'Only change a match after verifying the source.' :
        'Choose a current teacher or review the import scope. Only compatible native setup can add a planning teacher.';
    };
    const pending = issues.filter(r=>!mapping.has(r.ref));
    if (pending.length) {
      details.append(el('p','Names without a unique match · '+pending.length));
      if (issues.length>1) details.append(button('Next name to review',()=>{
        const next = pending.find(r=>r.index>Number(file.value)) || pending[0];
        file.value = String(next.index);
        refresh();
        plan.focus();
      }));
    }
    file.onchange = refresh;
    plan.onchange = () => {
      if (!plan.isConnected) return;
      state.index = Number(file.value);
      const row = rows[state.index];
      if (plan.value) mapping.set(row.ref,staff[Number(plan.value)].id);
      else mapping.delete(row.ref);
      change();
    };
    refresh();
    enhanceStaffSelect(file);
    enhanceStaffSelect(plan);
    host.append(details);
    if (mapping.size) {
      const list = el('ul');
      for (const r of rows) if (mapping.has(r.ref))
        list.append(el('li','File row '+(r.index+1)+' · '+r.label+' → '+names.get(mapping.get(r.ref))));
      host.append(el('strong','Reviewed teacher choices'),list);
    }
  } else if (issues.length) host.append(el('p',
    'Ask a Roster administrator managing this date to review missing or ambiguous matches.','hint'));
  checkTeacherMatches(rows,mapping,options);
}
