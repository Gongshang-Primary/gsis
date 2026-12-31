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
