// Shared parser for dated lessons, scheduling and recess conflict checks.
export function periods(raw, blank = true) {
  const all = new Set();
  const value = String(raw ?? '').trim();
  if (!value && blank) return [];
  for (const item of value.split(',')) {
    const m = item.trim().match(/^(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?$/);
    if (!m || +m[1] > +(m[2] ?? m[1]) || +(m[2] ?? m[1]) >= 40)
      throw Error('Use periods 0 to 39, for example 1-3,6.');
    for (let i = +m[1]; i <= +(m[2] ?? m[1]); i++) all.add(i);
  }
  return [...all].sort((a, b) => a - b);
}
