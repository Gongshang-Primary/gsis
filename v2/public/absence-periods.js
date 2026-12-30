// New entries use period numbers. Compare the clock only for legacy timed rows.
export function periodEnd(period, starts) {
  if (period < 16) return starts[period + 1];
  // There is no P17 setting. The final period lasts 30 minutes.
  const [hour, minute] = starts[period].split(':').map(Number);
  const end = Math.min(hour * 60 + minute + 30, 24 * 60);
  return String(Math.floor(end / 60)).padStart(2, '0') + ':' + String(end % 60).padStart(2, '0');
}

export function absenceOverlap(a, b, starts) {
  if (a.periods && b.periods) return a.periods.some((p) => b.periods.includes(p));
  if (!a.periods && !b.periods)
    return !a.start || !b.start || (a.start < b.end && a.end > b.start);
  const [selection, clock] = a.periods ? [a, b] : [b, a];
  return !clock.start || selection.periods.some(
    (p) => starts[p] < clock.end && periodEnd(p, starts) > clock.start,
  );
}
