// The date map remains the sole authority for editing and publication.
// The lineup records which dates belong to a single editable period.
import { requireThat } from './suite-roster-policy.js';

const today = () => new Date(Date.now() + 28800000).toISOString().slice(0,10);
const plusDays = (date,n) => new Date(Date.parse(date)+n*86400000).toISOString().slice(0,10);
const daysBetween = (from,to) => (Date.parse(to)-Date.parse(from))/86400000;
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);

const dateLabel = new Intl.DateTimeFormat('en-GB', {
  day:'numeric',month:'short',year:'numeric',timeZone:'UTC',
});
export function dutyCaption(from,to) {
  if (!from || !to || from>to || !Number.isFinite(Date.parse(from)) || !Number.isFinite(Date.parse(to))) return '';
  const first=dateLabel.format(new Date(from));
  return from===to ? first : first+' to '+dateLabel.format(new Date(to));
}

export function dutyDates(from, to, { weekdays = false, exclude = '' } = {}, current = today()) {
  const iso = date => /^20\d\d-\d\d-\d\d$/.test(date) &&
    Number.isFinite(Date.parse(date)) && plusDays(date,0) === date;
  requireThat(iso(from) && iso(to) && from <= to && daysBetween(from,to) <= 365,
    'Choose up to 366 calendar days, starting on the selected date.');
  requireThat(from >= current, 'Choose today or a later date. Completed duty dates are kept for reference.');
  const skipped = new Set(exclude.trim().split(/[\s,]+/).filter(Boolean));
  for (const d of skipped) requireThat(iso(d) && d >= from && d <= to,
    'Use dates within this range in YYYY-MM-DD format. Check ' + d + '.');
  const dates = [];
  for (let d = from; d <= to; d = plusDays(d,1)) {
    if (skipped.has(d) || (weekdays && [0,6].includes(new Date(d).getUTCDay()))) continue;
    dates.push(d);
  }
  requireThat(dates.length, 'No dates selected. Review the range and exclusions.');
  return dates;
}

// Validate every selected date before submitting one revision of the duty list.
export function dutyRange(schedule, from, to, emails, current = today(), options = {}) {
  const dates = dutyDates(from,to,options,current);
  const next = structuredClone(schedule || {});
  const members = [...new Set(emails)];
  requireThat(members.every(s => /^[a-z0-9][a-z0-9._-]*@gsps\.edu\.sg$/.test(s)),
    'Use full school email addresses.');
  const team = list => [...(list || [])].sort().join(',');
  const initial = dates[0] === from ? team(schedule?.[from]) : '';
  for (const d of dates) {
    const prior = team(schedule?.[d]);
    requireThat(!prior || prior === initial || prior === team(members),
      'A different team is on duty on ' + d + '. Review that date first.');
    if (members.length) next[d] = [...members];
    else delete next[d];
  }
  return next;
}

export function periodDates(row) {
  return dutyDates(row.from,row.to,row,row.from);
}

// A legacy date outside the lineup grants the same access as a period.
// Only the unchanged past can be carried into a new duty revision.
export function guardCompletedDuty(previous, next, current=today()) {
  for (const date of new Set([...Object.keys(previous || {}), ...Object.keys(next)])) {
    requireThat(date >= current || same(previous?.[date],next[date]),
      'Completed duty dates are kept for reference. Check ' + date + '.');
  }
}

export function guardDutyPeriods(data,previous) {
  requireThat(!Object.hasOwn(data,'dutyPeriods') || same(data.dutyPeriods,previous.dutyPeriods),
    'Save changes to a duty period separately.');
  if (!previous.dutyPeriods?.length || !Object.hasOwn(data,'onDuty')) return;
  for (const row of previous.dutyPeriods) for (const date of periodDates(row))
    requireThat(same(data.onDuty?.[date],row.emails),
      'Edit the duty period that includes ' + date + ' from the lineup.');
}

export function lineUpDuty(data,command,current=today()) {
  const {before,after} = command || {};
  requireThat((before || after) && (before === null || before?.id) && (after === null || after?.id),
    'Choose a duty period.');
  const rows = [...(data.dutyPeriods || [])], onDuty = {...data.onDuty};
  if (before) {
    const index = rows.findIndex(row=>row.id===before.id);
    requireThat(index >= 0 && same(rows[index],before) && (!after || after.id===before.id),
      'Duty period changed. Refresh before editing.');
    requireThat(before.to >= current,'Completed duty periods are kept for reference.');
    rows.splice(index,1);
    const history=[];
    for (const d of periodDates(before)) {
      requireThat(same(onDuty[d],before.emails),'Duty has changed on '+d+'. Refresh and review.');
      if (d < current) history.push(d);
      else delete onDuty[d];
    }
    if (history.length) {
      const to=plusDays(current,-1);
      const exclude=before.exclude.split(/[\s,]+/).filter(d=>d && d<=to).join(', ');
      rows.push({...before,id:after ? crypto.randomUUID() : before.id,to,exclude});
    }
  }
  if (after) {
    const {id,from,to,emails,weekdays,exclude}=after;
    requireThat(typeof id==='string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id) &&
      !rows.some(row=>row.id===id),'This duty period is already saved or invalid.');
    requireThat(typeof from==='string' && typeof to==='string' && from>=current &&
      typeof weekdays==='boolean' && typeof exclude==='string' && exclude.length<=6000 &&
      /^[0-9,\s-]*$/.test(exclude),'Check the duty dates. Use today or a later start date.');
    requireThat(Array.isArray(emails) && emails.length>0 && emails.length<=200 &&
      new Set(emails).size===emails.length && emails.every(email=>typeof email==='string' &&
        /^[a-z0-9][a-z0-9._-]{0,63}@gsps\.edu\.sg$/.test(email) && !email.includes('..') && !email.includes('.@')),
      'Select each duty member once using a school account.');
    const row={id,from,to,emails:[...emails],weekdays,exclude};
    for (const date of dutyDates(from,to,row,current)) {
      requireThat(!onDuty[date]?.length,'A team is already on duty on '+date+'. Edit that period or skip this date.');
      onDuty[date]=[...emails];
    }
    rows.push(row);
  }
  rows.sort((a,b)=>a.from.localeCompare(b.from)||a.to.localeCompare(b.to)||a.id.localeCompare(b.id));
  return { ...data, dutyPeriods:rows, onDuty };
}
