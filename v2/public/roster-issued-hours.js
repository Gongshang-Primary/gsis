import { schoolInterval } from './roster-period-time.js';

// Both the current timetable and the hours already issued to staff can
// close a period. Neither can reopen it. Never apply these to another day.
export function lockStarts(date, starts, issued) {
  if (issued?.date !== date || !issued.times?.length) return starts;
  const result = {...starts};
  for (const period of issued.periods) {
    const saved = issued.times[period]?.slice(0,5);
    if (saved && (!starts[period] || saved < starts[period])) result[period] = saved;
  }
  return result;
}

// A teacher reporting away can only carry an earlier commitment once its
// own issued start has passed. A newly advanced bell cannot prove that.
export function receiptStarts(date, starts, issued) {
  return issued?.date === date && issued.times ? issued.times.map(time=>time.slice(0,5)) : starts;
}

export function startedDuties(issued, starts, now) {
  const clocks = lockStarts(issued.date, starts, issued);
  return issued.periods.filter(period =>
    Date.parse(issued.date + 'T' + clocks[period] + ':00+08:00') <= now);
}

// Keep a complete day of bells if a new clock would retime a started
// duty. Combining schedules could give adjacent lessons overlapping hours.
export function keepIssuedHours(issued, starts, now = Date.now()) {
  return !!issued.times?.length && startedDuties(issued, starts, now)
    .some(period => issued.times[period] !== schoolInterval(starts, period));
}

export function clockReview(date, starts, issued, now = Date.now()) {
  if (issued?.date !== date) return '';
  if (!issued.times) return 'Earlier bell times were not recorded. Check today’s school times with the duty officer before changing cover.';
  if (!issued.times.length) return 'Saved bell times are incomplete. Ask an administrator to check the publication before changing cover.';
  if (!keepIssuedHours(issued, starts, now)) return '';
  const changes = issued.times.flatMap((time,p) =>
    time === schoolInterval(starts,p) ? [] : ['P' + p + ' ' + time]);
  return 'A published period has started. This release keeps the previous bell times for the whole day, including ' +
    changes.join(', ') + '. Check later cover against these times.';
}

// Daily review uses the same whole day lock as publication. A different
// start can change the preceding period's end as well as its own hours.
export function reviewHours(ctx, date, rows, now = Date.now()) {
  const times = Object.hasOwn(ctx.issuedByDate || {},date) ? ctx.issuedByDate[date]
    : ctx.issuedClock?.date===date ? ctx.issuedClock.times : undefined;
  const periods = [...new Set((rows || []).map(row=>row.period).filter(n=>n>=0 && n<=16))];
  const issued = {date,times,periods};
  const starts = ctx.periodStarts || {};
  const today = new Date(now + 28800000).toISOString().slice(0,10);
  const damaged = Array.isArray(times) && !times.length;
  const keep = date<=today && keepIssuedHours(issued,starts,now);
  const warning = !periods.length ? '' : keep ? clockReview(date,starts,issued,now) :
    damaged ? 'The saved bell times are incomplete. Check this publication before making changes.' :
    !times ? 'Earlier bell times were not recorded. The comparison can only verify changes to assignments.' : '';
  return {
    warning,
    previous: period => times?.[period] || '',
    draft: period => keep ? times[period] || '' :
      damaged && date<=today ? '' : schoolInterval(starts,period),
  };
}
