import { periodEnd } from './absence-periods.js';

// Evidence for a published duty or a peer agreement must never infer
// missing bells. A request can cover a whole block of adjacent periods.
const isClock = value => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
export function schoolInterval(starts, first, last = first) {
  if (first < 0 || first > last || last > 16 || !isClock(starts?.[first]) || !isClock(starts?.[last])) return '';
  const end = periodEnd(last, starts);
  if ((!isClock(end) && end !== '24:00') || end <= starts[last] || end <= starts[first]) return '';
  return starts[first] + ' to ' + end;
}

// A configured next period marks the boundary. The last slot lasts 30 minutes.
export function periodTime(period, starts) {
  const clock = minutes => String(Math.floor(minutes / 60)).padStart(2, '0') + ':' +
    String(minutes % 60).padStart(2, '0');
  const start = starts?.[period] || clock(420 + period * 30);
  if (period === 16 && starts?.[16] && !starts[17]) return [start,periodEnd(period,starts)];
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
