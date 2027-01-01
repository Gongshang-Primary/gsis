// A configured next period marks the boundary. The last slot lasts 30 minutes.
export function periodTime(period, starts) {
  const clock = minutes => String(Math.floor(minutes / 60)).padStart(2, '0') + ':' +
    String(minutes % 60).padStart(2, '0');
  const start = starts?.[period] || clock(420 + period * 30);
  const [hour, minute] = start.split(':').map(Number);
  const end = starts?.[period + 1] || clock(hour * 60 + minute + 30);
  return [start, end];
}

// School defaults end at P16. Imports can include later lessons without a bell time.
export function periodTimeLabels(period, starts) {
  if (period > 16 && !starts?.[period]) return ['Time not recorded'];
  return periodTime(period, starts);
}

export function periodTimeText(period, starts) {
  return periodTimeLabels(period, starts).join(' to ');
}
