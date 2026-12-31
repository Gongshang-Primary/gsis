// Initial timings from Calendar v0.9.9 DEFAULT_LANES. A year can replace
// any category's entire week, or use null to make that category unrestricted.
function daily(from, to) {
  return Object.fromEntries(Array.from({ length: 7 }, (_, day) => [day, { from, to }]));
}

const defaults = new Map([
  ['assembly', { 1: { from: '07:30', to: '08:30' } }],
  ['ftt', { 3: { from: '07:30', to: '08:00' } }],
  ['cce/ftgp', { 5: { from: '07:30', to: '08:30' } }],
  ['ftgp', { 5: { from: '07:30', to: '08:30' } }],
  ['in-curriculum', daily('07:30', '13:30')],
  ['evening', daily('18:00', '20:00')],
]);

export function scheduleFor(entry, lane) {
  if (entry.laneSchedule && Object.hasOwn(entry.laneSchedule, lane)) return entry.laneSchedule[lane];
  return defaults.get(String(lane).replace(/\s*\/\s*/g, '/').trim().toLowerCase()) ?? null;
}

// Date strings are school calendar dates, independent of the browser's time zone.
// null is a free choice, false is a day closed to new placements.
export function slotFor(entry, lane, date) {
  const days = scheduleFor(entry, lane);
  if (!days) return null;
  return days[new Date(date + 'T00:00:00Z').getUTCDay()] ?? false;
}
