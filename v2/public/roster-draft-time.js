const minute = 60000;
const dayMs = 1440 * minute;
const singapore = 480 * minute;
const midnight = now => Math.floor((now + singapore) / dayMs) * dayMs - singapore;
// Target the next calendar date from 16:00. The day itself must have a
// configured timetable. Never roll an unconfigured holiday into a later day.
const slots = [
  ...Array.from({length:12}, (_,i)=>i*30), 345, 360, 375, 389,
  ...Array.from({length:16}, (_,i)=>960+i*30),
];
export function nextDraftSlot(now) {
  const zero = midnight(now);
  return zero + (slots.find(m => zero + m*minute > now) ?? 1440)*minute;
}

export function draftWindow(now) {
  const zero = midnight(now);
  const elapsed = (now-zero)/minute;
  if (elapsed >= 390 && elapsed < 960) return null;
  const offset = slots.findLast(m => m <= elapsed);
  const start = zero + offset*minute;
  return {
    start,
    label: new Date(start+singapore).toISOString().slice(11,16),
    date: new Date(zero+singapore+(offset>=960 ? dayMs : 0)).toISOString().slice(0,10),
  };
}

// A timetable of expected checks, never a receipt for an executed job.
export function draftStatus(day,now=Date.now()) {
  if (day.schoolDay===false) return 'School closed';
  if (day.verified===false) return 'School day unverified';
  if (!day.lessons?.some(row=>!row.suspended)) return 'No active lessons';
  const first=Date.parse(day.date+'T00:00:00+08:00')-8*3600000;
  if (now<first) return 'First check '+new Date(first+singapore).toISOString().slice(0,10)+' at 16:00 SGT';
  const current=draftWindow(now);
  if (current?.date!==day.date) return 'Checks ended for this date';
  const next=draftWindow(nextDraftSlot(now));
  if (next?.date!==day.date) return 'Final check window at '+current.label+' SGT';
  return 'Next planned check at '+next.label+' SGT';
}
