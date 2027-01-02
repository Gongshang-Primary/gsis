// A native plan can supply display names and a period grid. Never carry
// across a teacher ID, a school link or any part of a recovery envelope.
import {nativeName,checkedMapping,compactFormat,compactGuests,checkPlanningMatch} from './roster-stapler-native.js';
import {privateText} from './roster-stapler-relief.js';
import {clock,planTiming} from './stapler-times.js';
import {el} from './ui.js';

const check=(ok,message)=>{if (!ok) throw Error(message);};
const label=name=>typeof name==='string' && name.trim() && name.length<=160 &&
  !/[\x00-\x1f]/.test(name) && !privateText.test(name);

function inspectStaff(teachers,staff,compact,mapping,guests) {
  const matched=[], additions=[], used=new Set(), seen=new Set();
  let issue='';
  const key=compact ? name=>name.trim().toLowerCase() : nativeName;
  for (const [i,teacher] of teachers.entries()) {
    const name=compact ? teacher : teacher?.name, timetable=compact ? name : teacher?.timetableName;
    check(label(name) && label(timetable),'Check teacher names in the recovery file.');
    const keys=new Set([key(name),key(timetable)]);
    const id=compact ? i : teacher.staffId;
    const matches=staff.filter(p=>mapping.has(id) ? p.id===mapping.get(id) : keys.has(key(p.name)));
    checkPlanningMatch(compact ? guests.has(i) : teacher.adhoc,matches,mapping.has(id));
    if (!compact && mapping.has(id)) keys.clear();
    if (matches.length>1 || matches.length && used.has(matches[0].id) ||
        [...keys].some(value=>seen.has(value))) issue='Some names have more than one match. Check the staff list before restoring setup.';
    for (const value of keys) seen.add(value);
    if (matches.length===1) {
      const [person]=matches;
      used.add(person.id);
      matched.push(timetable===person.name ? person.name : timetable+' → '+person.name);
    } else if (!matches.length) additions.push(timetable.trim());
  }
  if (additions.length) {
    const names=[...staff.map(p=>p.name),...additions].map(nativeName);
    if (names.length>400 || additions.some(name=>name.length>100) || names.length!==new Set(names).size)
      issue='Use unique planning names up to 100 characters and no more than 400 teachers before restoring setup.';
  }
  return {matched,additions,retained:staff.filter(p=>!used.has(p.id)).map(p=>p.name),issue};
}

export function inspectNativeSetup(file,options) {
  const {date,staff}=options;
  const compact=file?.format===compactFormat, plan=file?.schema===2 ? file.plan : file;
  if (!compact && plan?.schema!==1 || file?.format==='gsis-stapler/2') return null;
  check(plan.date===date && (!file.date || file.date===date),'This recovery belongs to another date.');
  const teachers=compact ? plan.names : plan.teachers;
  check(Array.isArray(teachers) && teachers.length<=(compact?512:500),'Check the staff list in the recovery file.');
  const mapping=checkedMapping(options,compact ? teachers.keys() : teachers.map(t=>t?.staffId));
  const setup=inspectStaff(teachers,staff,compact,mapping,compact && compactGuests(plan));
  const periods=plan.periods, current=planTiming(options);
  check(Array.isArray(periods) && periods.length && periods.length<=40 &&
    periods.every((p,i)=>p?.period===i && Number.isInteger(p.startMinutes) && Number.isInteger(p.endMinutes) &&
      p.startMinutes>=0 && p.startMinutes<p.endMinutes && p.endMinutes<=1440 &&
      (!i || p.startMinutes>=periods[i-1].endMinutes)),'Check period times in the recovery file.');
  const changes=[];
  const span=p=>p ? clock(p.startMinutes)+' to '+clock(p.endMinutes) : 'None';
  for (let i=0;i<Math.max(periods.length,current.periods.length);i++) {
    const before=span(current.periods[i]), after=span(periods[i]);
    if (before!==after) changes.push('P'+i+' '+before+' → '+after);
  }
  const endOfDayMinutes=compact && plan.endOfDayMinutes===undefined ? periods.at(-1).endMinutes : plan.endOfDayMinutes;
  const timing={starts:periods.map(p=>clock(p.startMinutes)),ends:periods.map(p=>clock(p.endMinutes)),endOfDayMinutes};
  try {
    planTiming(timing);
    check(compact || (JSON.stringify(periods)===JSON.stringify(plan.baseline?.periods) &&
      endOfDayMinutes===plan.baseline.endOfDayMinutes),'The baseline period settings changed.');
    // A shifted final period already shows the new day end if both coincide.
    if (endOfDayMinutes!==current.endOfDayMinutes &&
        (endOfDayMinutes!==periods.at(-1).endMinutes || current.endOfDayMinutes!==current.periods.at(-1).endMinutes))
      changes.push('End of day '+clock(current.endOfDayMinutes)+' → '+clock(endOfDayMinutes));
    if (changes.length) Object.assign(setup,timing);
  } catch (error) {
    setup.issue=error.message;
  }
  const classes=compact ? plan.customClasses : plan.classes;
  check(Array.isArray(classes) && classes.length<=1000,'Check the class list in the recovery file.');
  const custom=compact ? classes : classes.filter(c=>c?.adhoc===true).map(c=>c.name);
  check(custom.every(label),'Check custom classes in the recovery file.');
  const parked=[];
  function marker(name) {
    check(label(name),'Check the parked recess class in the recovery file.');
    parked.push(name);
  }
  if (compact) {
    check(Array.isArray(plan.lessons) && plan.lessons.length<=5000,'Check the V2 card list.');
    for (const row of plan.lessons) if (row?.recess && row.pit) marker(row.className);
  } else {
    check(Array.isArray(plan.tiles) && plan.tiles.length<=20000,'Check the card list in the recovery file.');
    const labels=new Map(classes.map(c=>[c?.id,c?.name]));
    for (const tile of plan.tiles) if (tile?.kind==='recess' && tile.location==='pit') marker(labels.get(tile.classIds?.[0]));
    const extra=plan.v2Recesses ?? [];
    check(Array.isArray(extra) && extra.length<=1000,'Check the V2 recess list.');
    for (const row of extra) if (row?.pit) marker(labels.get(row.classId));
  }
  return {...setup,custom,parked,changes,count:periods.length,indexed:compact || plan.v2Groups!==undefined};
}

export function nativeScope(setup,options,mode) {
  if (mode!=='setup') return options;
  check(options.canConfigure && !setup.issue,'Only a plan manager can restore compatible setup.');
  const guests=setup.additions.map(name=>({id:'guest_'+crypto.randomUUID(),name}));
  const pending=options.classImport;
  const timing=setup.starts ? {starts:setup.starts,ends:setup.ends,endOfDayMinutes:setup.endOfDayMinutes} : {};
  return {...options,...timing,staff:[...options.staff,...guests.map(g=>({...g,guest:true}))],
    classImport:{customClasses:options.customClasses || [],emptyClasses:options.emptyClasses || [],
      ...pending,...(guests.length ? {guests:[...(pending?.guests || []),...guests]} : {}),
      ...timing}};
}

export function reviewNativeSetup(host,setup,options,mode,separateCards,change) {
  if (!setup) return true;
  const {matched,retained,additions,custom,parked,changes,count,indexed,issue}=setup;
  host.append(el('h3','Review native setup'));
  const list=(label,items)=>{
    const section=el('details');
    section.open=items.length>0 && items.length<=6;
    section.append(el('summary',label+' · '+items.length),el('p',items.join(', ') || 'None'));
    host.append(section);
  };
  list('Matched staff',matched);
  list('Existing staff kept outside the file',retained);
  list('New planning teachers in the file',additions);
  list('Custom classes in the file',custom);
  if (changes.length) list('Period changes',changes);
  else if (!issue) host.append(el('p','All '+count+' period times match the current plan.'));
  if (parked.length) host.append(el('p','Recess stays in Card Pit for '+parked.join(', ')+'. Place or reset the marker to show it on the grid. Check supervision separately.','ops-warning'));
  host.append(el('p',indexed && !separateCards ?
    'V2 checks the saved card IDs. Converting or removing cover can create new IDs.' :
    'Individual teacher cards receive new IDs. V2 does not restore their edit history.'));
  if (!additions.length && !changes.length && !issue) return true;
  if (!options.canConfigure || issue) {
    host.append(el('p',issue || 'Only a plan manager can restore teachers or period times.','ops-warning'));
    return true;
  }
  const label=el('label','Import scope'), select=el('select');
  select.add(new Option('Choose an option',''));
  select.add(new Option('Review lessons with current staff and times','lessons'));
  select.add(new Option('Restore compatible setup and lessons','setup'));
  select.value=mode;
  select.onchange=()=>change(select.value);
  label.append(select);
  host.append(label,el('p','Both options review class names. Lessons require matching teachers and times. Restoring setup adds missing names as planning teachers and uses the file times for this plan only. Link active teachers and use school times before applying.','ops-warning'));
  return !!mode;
}
