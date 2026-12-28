export const categories = ['Before School', 'Recess', 'Dismissal', 'After School'];
export const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
export const timeRange = (d) => d.start.replace(':', '') + '–' + d.end.replace(':', '');
export const slotKey = (id, day) => id + ':' + day;
export const safetyField = (day) => 'safety' + day;
export function dutyConflicts(list) {
  const busy = new Map(),
    issues = new Set();
  for (const duty of list)
    for (const day of duty.days) {
      const teacher = duty.teachers[day];
      if (!teacher) continue;
      const key = slotKey(teacher, day);
      const onDay = busy.get(key) ?? [];
      for (const other of onDay)
        if (duty.start < other.end && duty.end > other.start) {
          issues.add(slotKey(other.id, day));
          issues.add(slotKey(duty.id, day));
        }
      onDay.push(duty);
      busy.set(key, onDay);
    }
  return issues;
}
export function dutyTotals(list) {
  const totals = new Map();
  for (const duty of list)
    for (const id of Object.values(duty.teachers)) totals.set(id, (totals.get(id) ?? 0) + 1);
  return totals;
}
export function recessColumns(list) {
  const columns = [];
  for (const duty of list.filter((d) => d.category === 'Recess')) {
    let col = columns.find((c) => c.name === duty.name && !duty.days.some((day) => c.slots[day]));
    if (!col) {
      col = { name: duty.name, slots: {}, times: new Set() };
      columns.push(col);
    }
    col.times.add(timeRange(duty));
    for (const day of duty.days) col.slots[day] = duty;
  }
  return columns;
}
