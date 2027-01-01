// A native plan can supply display names and a period grid. Never carry
// across a teacher ID, a school link or any part of a recovery envelope.
import {nativeName,nativePeriods,compactFormat} from './roster-stapler-native.js';
import {privateText} from './roster-stapler-relief.js';
import {el} from './ui.js';

const check=(ok,message)=>{if (!ok) throw Error(message);};
const label=name=>typeof name==='string' && name.trim() && name.length<=160 &&
  !/[\x00-\x1f]/.test(name) && !privateText.test(name);
const clock=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');

function inspectStaff(teachers,staff,compact) {
  const matched=[], additions=[], used=new Set(), seen=new Set();
  let issue='';
  const key=compact ? name=>name.trim().toLowerCase() : nativeName;
  for (const teacher of teachers) {
    const name=compact ? teacher : teacher?.name, timetable=compact ? name : teacher?.timetableName;
    check(label(name) && label(timetable),'Check teacher names in the recovery file.');
    const keys=new Set([key(name),key(timetable)]);
    const matches=staff.filter(p=>keys.has(key(p.name)));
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

export function inspectNativeSetup(file,{date,staff,starts}) {
  const compact=file?.format===compactFormat, plan=file?.schema===2 ? file.plan : file;
  if (!compact && plan?.schema!==1 || file?.format==='gsis-stapler/2') return null;
  check(plan.date===date && (!file.date || file.date===date),'This recovery belongs to another date.');
  const teachers=compact ? plan.names : plan.teachers;
  check(Array.isArray(teachers) && teachers.length<=(compact?512:500),'Check the staff list in the recovery file.');
  const setup=inspectStaff(teachers,staff,compact);
  const periods=plan.periods, current=nativePeriods(starts);
  check(Array.isArray(periods) && periods.length && periods.length<=17 &&
    periods.every((p,i)=>p?.period===i && Number.isInteger(p.startMinutes) && Number.isInteger(p.endMinutes) &&
      p.startMinutes>=0 && p.startMinutes<p.endMinutes && p.endMinutes<1440 &&
      (!i || p.startMinutes>=periods[i-1].endMinutes)),'Check period times in the recovery file.');
  const changes=[];
  for (const {period:i,startMinutes:start,endMinutes:end} of periods) {
    const original=current[i];
    if (original.startMinutes!==start || original.endMinutes!==end)
      changes.push('P'+i+' '+clock(original.startMinutes)+' to '+clock(original.endMinutes)+' → '+clock(start)+' to '+clock(end));
  }
  if (changes.length) {
    const times=periods.map(p=>clock(p.startMinutes));
    if (times.length!==17 || times[16]<='07:00' || times[16]>'23:29' ||
        (!compact && plan.endOfDayMinutes!==periods[16].endMinutes) ||
        nativePeriods(times).some((p,i)=>p.endMinutes!==periods[i].endMinutes))
      setup.issue='To restore different period times, use consecutive P0 to P16 with a final period of 30 minutes and no extra time at the end.';
    else setup.starts=times;
  }
  const classes=compact ? plan.customClasses : plan.classes;
  check(Array.isArray(classes) && classes.length<=1000,'Check the class list in the recovery file.');
  const custom=compact ? classes : classes.filter(c=>c?.adhoc===true).map(c=>c.name);
  check(custom.every(label),'Check custom classes in the recovery file.');
  const parked=[];
  if (!compact) {
    check(Array.isArray(plan.tiles) && plan.tiles.length<=20000,'Check the card list in the recovery file.');
    const labels=new Map(classes.map(c=>[c?.id,c?.name]));
    for (const tile of plan.tiles) if (tile?.kind==='recess' && tile.location==='pit') {
      const name=labels.get(tile.classIds?.[0]);
      check(label(name),'Check the parked recess class in the recovery file.');
      parked.push(name);
    }
  }
  return {...setup,custom,parked,changes,count:periods.length,indexed:compact || plan.v2Groups!==undefined};
}

export function nativeScope(setup,options,mode) {
  if (mode!=='setup') return options;
  check(options.canConfigure && !setup.issue,'Only a plan manager can restore compatible setup.');
  const guests=setup.additions.map(name=>({id:'guest_'+crypto.randomUUID(),name}));
  const pending=options.classImport;
  return {...options,staff:[...options.staff,...guests.map(g=>({...g,guest:true}))],
    starts:setup.starts || options.starts,
    classImport:{customClasses:options.customClasses || [],emptyClasses:options.emptyClasses || [],
      ...pending,...(guests.length ? {guests:[...(pending?.guests || []),...guests]} : {}),
      ...(setup.starts ? {starts:setup.starts} : {})}};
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
  else host.append(el('p','All '+count+' period times match the current plan.'));
  if (parked.length) host.append(el('p','Parked recess stays in the file. Recreate recess for '+parked.join(', ')+'.','ops-warning'));
  host.append(el('p',indexed && !separateCards ?
    'V2 checks the saved card IDs. Converting or removing cover can create new IDs.' :
    'Individual teacher cards receive new IDs. V2 does not restore their edit history.'));
  if (!additions.length && !changes.length) return true;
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
