// Singapore calendar dates have fixed 24 hour days. Compare at minute
// resolution so a room's turnaround can extend into the adjacent date.
export const dayMinutes = 1440;
export function interval(room, date, from, to) {
  const day = Date.parse(date) / 60000;
  return { room, day, start: day + from, end: day + to };
}
export function linkedRooms(a, b) {
  return a.id === b.id || a.link === b.id || b.link === a.id;
}
export function venueConflict(a, b) {
  if (!linkedRooms(a.room, b.room)) return false;
  const buffer = Math.max(a.room.buffer || 0, b.room.buffer || 0);
  return a.start < b.end + buffer && a.end + buffer > b.start;
}

// One bit per period and one room index per day. Expand only the dates
// currently in use, including adjacent days for the turnaround buffer.
export function timetableRows(index, from, through = from) {
  if (!index) return [];
  if (Array.isArray(index)) return index;
  const rows = [];
  for (const [date, rooms] of Object.entries(index.days)) {
    if (Date.parse(date) < Date.parse(from)-86400000 || Date.parse(date) > Date.parse(through)+86400000) continue;
    for (const [key, mask] of Object.entries(rooms)) {
      const room = index.rooms[key];
      let prior;
      for (let p=0; p<index.times.length; p++) {
        if (!(mask & (1 << p))) continue;
        const [start,end] = index.times[p];
        if (prior && prior.lastPeriod + 1 === p && prior.to === start) {
          prior.lastPeriod = p;
          prior.to = end;
        } else {
          prior = {id:'roster:'+date+':'+room+':'+p, room, date, from:start, to:end,
            firstPeriod:p, lastPeriod:p,
            kind:'Timetable', status:'Confirmed', source:'Roster', timetableSource:index.sources?.[date]};
          rows.push(prior);
        }
      }
    }
  }
  return rows;
}
