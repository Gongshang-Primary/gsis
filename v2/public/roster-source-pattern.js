// A reviewed aSc cycle has weekdays but no calendar dates. It is evidence
// for an administrator, never an additional working or published day.
import {membership,validMembership} from './roster-membership.js';

const check=(ok,message='Check the complete source timetable.')=>{ if (!ok) throw Error(message); };
const integer=(n,min,max)=>Number.isInteger(n) && n>=min && n<=max;
const keys=(value,allowed)=>!!value && typeof value==='object' && !Array.isArray(value) &&
  Object.keys(value).every(key=>allowed.includes(key));

export const sourceWeeksFor=layout=>layout==='single-week' ? ['single'] : ['odd','even'];
export const sourcePeriod=(first,last)=>first===last ? String(first) : first+'-'+last;
const joined=(label,group)=>label && group ? label+' · '+group : label || group;
const long=value=>value.length>120 || /[\x00-\x1f\x7f]/.test(value);
const ambiguous=(label,group)=>label.includes(' · ') || group.includes(' · ');

export function sourceIntervals(timing,count) {
  check(keys(timing,['startMinutes','periodMinutes','endOfDayMinutes']),'Check the source period settings.');
  const {startMinutes,periodMinutes,endOfDayMinutes}=timing;
  check(integer(count,1,40) && integer(startMinutes,0,1439) && integer(periodMinutes,5,120),
    'Check the source start time and use 5 to 120 whole minutes per period.');
  check(integer(endOfDayMinutes,startMinutes+1,1440),'The source day must end after P0 starts.');
  check(startMinutes+count*periodMinutes<=1440,
    'The source timetable goes past midnight. Check the start and minutes per period.');
  const time=p=>{
    const n=startMinutes+p*periodMinutes;
    return String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
  };
  return Array.from({length:count},(_,p)=>[time(p),time(p+1)]);
}

// Use the same contiguous run boundaries for both import paths. Each run
// holds the source teacher index, first and last period, then all four cells.
export function sourceRuns(model,week,weekday) {
  check(sourceWeeksFor(model.layoutMode).includes(week) && integer(weekday,1,5),'Choose the timetable week.');
  const source=model[week],start=(weekday-1)*source.perDay;
  const rows=[];
  for (const [i,block] of source.blocks.entries()) {
    let previous;
    for (let period=0;period<source.perDay;period++) {
      const cell=block.cells[start+period].map(value=>value.trim());
      if (!cell.some(Boolean)) {
        previous=null;
        continue;
      }
      if (previous && cell.every((field,n)=>field===previous[n+3])) {
        previous[2]=period;
        continue;
      }
      previous=[i,period,period,...cell];
      rows.push(previous);
    }
  }
  return rows;
}

export function datedRow([source,first,last,subject,label,venue,group]) {
  return {id:'asc_'+source+'_'+first,source,first,periods:sourcePeriod(first,last),subject,
    className:joined(label,group),...(!label && group ? {groupOnly:true} : {}),venue,
    cell:[subject,label,venue,group]};
}

export function completeSource(model) {
  const {layoutMode,maxPeriod,timing:{startMinutes,periodMinutes,endOfDayMinutes}}=model;
  const slots=sourceWeeksFor(layoutMode).flatMap(week=>[1,2,3,4,5].map(weekday=>({
    week,weekday,runs:sourceRuns(model,week,weekday),
  })));
  return {version:1,layoutMode,maxPeriod,teacherCount:(model.single || model.odd).blocks.length,
    timing:{startMinutes,periodMinutes,endOfDayMinutes},slots};
}

function needsReview([,,,subject,label,venue,group]) {
  return long(subject) || long(venue) || long(joined(label,group)) || ambiguous(label,group);
}
export function* sourceWarnings(pattern) {
  for (const {week,weekday,runs} of pattern.slots)
    for (const run of runs) if (needsReview(run)) yield {week,weekday,run};
}

// The file upload bound alone cannot bound the decoded cells or repeated
// dated lessons. Count actual UTF8 bytes, including non Latin text.
function fits(text,limit) {
  return !!text && text.length<=limit &&
    (text.length*3<=limit || new TextEncoder().encode(text).length<=limit);
}

export function sourceText(source) {
  const text=JSON.stringify(source);
  check(fits(text,3000000),'The complete source exceeds 3 MB. Choose selected dates only or use a smaller source file.');
  return text;
}

export function checkSourceBudget(input) {
  sourceText(input.sourcePattern);
  check(fits(JSON.stringify(input),6000000),
    'The combined import exceeds 6 MB. Shorten the date range or choose selected dates only.');
}

function matches(run,lesson,staffIds) {
  const [index,first,last,subject,label,venue,group]=run;
  if (lesson.id!=='asc_'+index+'_'+first || lesson.periods!==sourcePeriod(first,last) ||
      lesson.teachers.length!==1 || lesson.teachers[0]!==staffIds[index] ||
      !!lesson.groupOnly!==(!label && !!group)) return false;
  // Only fields actually offered for correction may differ from the raw
  // source. A correction applies to one saved date, never its entire cycle.
  if ((lesson.subject!==subject && !long(subject)) || ((lesson.venue || '')!==venue && !long(venue))) return false;
  const name=joined(label,group);
  if (!ambiguous(label,group) && !long(name)) return lesson.className===name;
  const [actualClass,actualGroup]=membership(lesson);
  return validMembership(lesson) && !!label===!!actualClass && !!group===!!actualGroup;
}

export function checkSource(pattern,{staffIds,days,maxPeriod}) {
  check(keys(pattern,['version','layoutMode','maxPeriod','teacherCount','timing','slots','reviewedLabels']) &&
    pattern.version===1 && ['single-week','odd-even'].includes(pattern.layoutMode) &&
    integer(maxPeriod,0,39) && pattern.maxPeriod===maxPeriod &&
    integer(pattern.teacherCount,1,400) && pattern.teacherCount===staffIds.length &&
    (pattern.reviewedLabels===undefined || pattern.reviewedLabels===true));
  sourceIntervals(pattern.timing,maxPeriod+1);
  const weeks=sourceWeeksFor(pattern.layoutMode);
  check(Array.isArray(pattern.slots) && pattern.slots.length===weeks.length*5);
  const text=value=>typeof value==='string' && value===value.trim() && value.length<=500 &&
    !/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(value);
  for (const [i,slot] of pattern.slots.entries()) {
    check(keys(slot,['week','weekday','runs']) && slot.week===weeks[Math.floor(i/5)] &&
      slot.weekday===i%5+1 && Array.isArray(slot.runs) && slot.runs.length<=staffIds.length*(maxPeriod+1));
    let previous;
    for (const run of slot.runs) {
      check(Array.isArray(run) && run.length===7);
      const [source,first,last,...fields]=run;
      check(integer(source,0,staffIds.length-1) && integer(first,0,maxPeriod) &&
        integer(last,first,maxPeriod) && fields.every(text) && fields.some(Boolean),
        'Review the source teacher, periods and four original fields. Use printable labels up to 500 characters.');
      if (previous) {
        check(source>previous[0] || (source===previous[0] && first>previous[2]));
        check(source!==previous[0] || first!==previous[2]+1 || fields.some((value,n)=>value!==previous[n+3]));
      }
      check(pattern.reviewedLabels || !needsReview(run),'Review the original source labels before saving.');
      previous=run;
    }
  }
  const first=days[0];
  const setup=day=>JSON.stringify([day.formClasses,day.baselineRecess]);
  const settings=setup(first);
  check(!Object.values(first.baselineRecess || {}).some(slots=>slots.some(p=>p>maxPeriod)),
    'A recorded recess is outside the source periods. Check form classes and recess.');
  for (const day of days) {
    const weekday=new Date(day.date).getUTCDay();
    const slot=pattern.slots.find(row=>row.week===day.week && row.weekday===weekday);
    check(slot && setup(day)===settings && slot.runs.length===day.lessons.length &&
      slot.runs.every((run,i)=>matches(run,day.lessons[i],staffIds)),
      'The saved lessons do not match the reviewed source for '+day.date+'. Review the import again.');
    // A corrected source duration can open files beyond the old P33 import
    // limit. It must not add later working periods to school operations.
    check(maxPeriod<=33 || slot.runs.every(run=>run[2]<=16),
      'For sources beyond P33, choose working dates with lessons within P0 to P16.');
  }
}
