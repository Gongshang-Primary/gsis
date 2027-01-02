// Standalone STAPLER can have gaps, a short final period or a later end of
// day. These rules do not change the school timetable or absence clock.
import { periodTime } from './roster-period-time.js';

export function minute(time) {
  if (typeof time!=='string' || !/^(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/.test(time))
    throw Error('Check the period times. Use HH:MM.');
  return Number(time.slice(0,2))*60+Number(time.slice(3));
}
export const clock = n => String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
export const planCount = starts => Array.isArray(starts) ? starts.length : 17;
export function planTime(period,starts,ends) {
  return ends ? [starts[period],ends[period]] : periodTime(period,starts);
}

// The original planner stores a break in minutes. Changing the number of
// cells is safe only when both ranges cover the same uninterrupted time.
export function sameBreakMinutes(original,current,slots) {
  const duration=block=>{
    if (!block.every((p,i)=>slots[p] && (!i || slots[p].startMinutes===slots[block[i-1]].endMinutes)))
      return NaN;
    return slots[block.at(-1)].endMinutes-slots[block[0]].startMinutes;
  };
  return duration(original)===duration(current);
}

export function planTiming({starts,ends,endOfDayMinutes}) {
  const count=planCount(starts);
  if (!starts || count<1 || count>40 ||
      (ends===undefined ? count!==17 || endOfDayMinutes!==undefined :
        !Array.isArray(starts) || !Array.isArray(ends) || ends.length!==count || endOfDayMinutes===undefined))
    throw Error('Check period times. Use 1 to 40 periods with a start, an end and an end of day.');
  const periods=[];
  for (let period=0;period<count;period++) {
    const startMinutes=minute(starts[period]);
    // Use the same final bell as My Relief Duties, including a short P16 at midnight.
    const endMinutes=minute(ends ? ends[period] : periodTime(period,starts)[1]);
    if (startMinutes>=endMinutes || endMinutes>1440 ||
        (period && startMinutes<periods.at(-1).endMinutes))
      throw Error('Check the order of the period times. Periods must not overlap.');
    periods.push({period,startMinutes,endMinutes});
  }
  const last=periods.at(-1).endMinutes;
  if (endOfDayMinutes===undefined) endOfDayMinutes=last;
  if (!Number.isInteger(endOfDayMinutes) || endOfDayMinutes<=450 || endOfDayMinutes>1440 || endOfDayMinutes<last)
    throw Error('The day must end after 07:30 and at or after the last period, by 24:00.');
  return {periods,endOfDayMinutes};
}
