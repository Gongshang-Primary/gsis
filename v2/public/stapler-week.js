// An administrator explicitly requests the matching imported week. Keep the
// one day export independent so that planning access cannot reveal other days.
import {indexDay,visibleFields,cardLines} from './roster-timetable-cells.js';
import {staplerSheets,downloadPlanWeek} from './roster-day-excel.js';
import {planTiming,clock} from './stapler-times.js';
import {legacyClassKey} from './roster-membership.js';

const weekday=date=>new Date(date).getUTCDay();
const labels=['Monday','Tuesday','Wednesday','Thursday','Friday'];
const grids=[['teacher','Teachers','Teacher'],['class','Classes','Class'],['tg','Teaching groups','TG']];
const order=new Intl.Collator('en-SG',{numeric:true});
const unavailable='No matching baseline week. Export the day instead.';
const weekNames=new Map([['odd','Odd week'],['even','Even week'],['single','Single week']]);

const teacherKey=name=>String(name || '').normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ');

// Dated workbook cells have display labels. Join them only after every
// weekday has proved the same workbook aliases. An unsaved import can add
// guests locally, so check these labels in the browser as well.
function verifiedTeachers(staff,days) {
  const byName=new Map(),byId=new Map();
  const conflict='A teacher name or identity conflicts with the baseline. Export the day instead.';
  function register(people,baseline) {
    const ids=new Set(),names=new Set();
    for (const {name,id,guest} of people) {
      const key=teacherKey(name);
      if (!key || !id || names.has(key) || ids.has(id))
        throw Error('Review duplicate or blank teacher names before exporting a week.');
      if ((baseline && guest) || (guest && byName.has(key)) ||
          (byName.has(key) && byName.get(key)!==id) || (byId.has(id) && byId.get(id)!==key))
        throw Error(conflict);
      ids.add(id);
      names.add(key);
      byName.set(key,id);
      byId.set(id,key);
    }
    return ids;
  }
  let roster;
  for (const day of days) {
    const ids=register(day.staff,true);
    if (roster && (roster.size!==ids.size || [...roster].some(id=>!ids.has(id)))) throw Error(conflict);
    if (day.lessons.some(row=>row.teachers.some(id=>!ids.has(id)))) throw Error(conflict);
    roster=ids;
  }
  register(staff,false);
  return byName;
}

function distinct(entries,type,teachers) {
  const rows=new Map();
  for (const [name,value] of entries) {
    const key=type==='teacher' ? teachers.get(teacherKey(name)) : type==='class' ? legacyClassKey(name) : name;
    const prior=rows.get(key);
    if (prior && type==='class' && value instanceof Map) {
      // Older imports can spell the same form in two ways. Keep both
      // sets of periods and show a shared card only once per form.
      const fields=visibleFields(type);
      const signature=card=>JSON.stringify(cardLines(card,fields,type));
      const merged=new Map(prior.value);
      for (const [p,cards] of value) {
        const old=merged.get(p) || [];
        const existing=new Set(old.map(signature));
        merged.set(p,[...old,...cards.filter(card=>!existing.has(signature(card)))]);
      }
      rows.set(key,{name:prior.name.length<=name.length?prior.name:name,value:merged});
      continue;
    }
    if (!key || prior) throw Error('Review duplicate or blank names before exporting a week.');
    rows.set(key,{name,value});
  }
  return rows;
}

export function planWeekSheets(input,source) {
  const {date,staff}=input;
  const target=weekday(date);
  const week=source?.week;
  const selected=source?.days?.filter(d=>d.week===week);
  if (!weekNames.has(week) || source.patternSource!=='Original import' || source.date!==date ||
      !Number.isSafeInteger(input.version) || source.planVersion!==input.version || !Array.isArray(source.starts) ||
      !(target>=1 && target<=5) || !selected?.some(d=>d.date===date)) throw Error(unavailable);
  const timing=planTiming(input),times=timing.periods;
  if (times.length!==17 || JSON.stringify(timing)!==JSON.stringify(planTiming({starts:source.starts})))
    throw Error('The period times do not match the baseline. Export the day instead.');
  const teachers=verifiedTeachers(staff,selected);
  const days=new Map(),weekdaysSeen=new Set();
  for (const day of selected) {
    const n=weekday(day.date);
    if (!(n>=1 && n<=5) || weekdaysSeen.has(n)) throw Error(unavailable);
    weekdaysSeen.add(n);
    if (n===target) continue;
    const index=indexDay(day);
    if (index.last>=times.length) throw Error('The baseline has extra periods. Export the day instead.');
    days.set(n,{date:day.date,index});
  }
  if (!days.size) throw Error(unavailable);
  const current=staplerSheets(input);
  const sheets=[];
  for (const [type,name,heading] of grids) {
    const cells=current.find(sheet=>sheet.name===name)?.rows || [];
    const plan=distinct(cells.map(([,label,...periods])=>[label,periods]),type,teachers);
    const weekdays=new Map();
    const names=new Map();
    for (const [n,day] of days) {
      const entries=distinct(day.index[type],type,teachers);
      weekdays.set(n,entries);
      for (const [key,{name}] of entries) names.set(key,name);
    }
    for (const [key,{name}] of plan) names.set(key,name);
    if (!names.size) continue;
    // Keep the subject after the class and group in every teacher row.
    const fields=type==='teacher' ? [['className'],['group'],['subject'],['venue']] : visibleFields(type);
    const rows=[];
    for (const [key,label] of [...names].sort((a,b)=>order.compare(a[1],b[1]))) {
      for (let n=1;n<=5;n++) {
        const active=n===target;
        const day=days.get(n);
        const slots=weekdays.get(n)?.get(key)?.value;
        const values=active ? plan.get(key)?.value || ['Not on plan'] : !day ? ['Day unavailable'] :
          !slots ? ['No baseline row'] : times.map((_,p)=>(slots.get(p)||[])
            .map(card=>cardLines(card,fields,type).join(' · ')).join('\n'));
        rows.push([label,labels[n-1],active ? 'Plan' : 'Baseline',active ? date : day?.date || '',...values]);
      }
    }
    sheets.push({name,headers:[heading,'Day','Source','Source date',...times.map(({period,startMinutes,endMinutes})=>
      'P'+period+' · '+clock(startMinutes)+' to '+clock(endMinutes))],
      widths:[26,16,16,18,...times.map(()=>25)],rows});
  }
  return sheets;
}

export function exportPlanWeek(input,source) {
  const sheets=planWeekSheets(input,source);
  return downloadPlanWeek(input,sheets,weekNames.get(source.week));
}
