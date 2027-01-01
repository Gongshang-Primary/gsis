// A configured next period marks the boundary. The last slot lasts 30 minutes.
export function periodTime(period, starts) {
  const clock = minutes => String(Math.floor(minutes / 60)).padStart(2, '0') + ':' +
    String(minutes % 60).padStart(2, '0');
  const start = starts?.[period] || clock(420 + period * 30);
  const [hour, minute] = start.split(':').map(Number);
  const end = starts?.[period + 1] || clock(hour * 60 + minute + 30);
  return [start, end];
}
