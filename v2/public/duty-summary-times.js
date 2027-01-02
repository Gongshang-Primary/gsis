// All values are local Singapore times. Omitted preferences keep the existing V2 cadence.
export function classicSummaryTimes() {
  return {
    evening: Array.from({length:12}, (_,i) => (16 + Math.floor(i/2)) + (i%2 ? ':30' : ':00')),
    morning: ['05:30','05:45','06:00','06:15','06:29'],
  };
}
export function currentSummaryTimes() {
  const { evening, morning } = classicSummaryTimes();
  return { evening: evening.slice(0,-1), morning: morning.slice(1,-1) };
}
export function normalizeSummaryTimes(value) {
  const result = {};
  for (const phase of ['evening','morning']) {
    const times = value?.[phase];
    function reject(message) {
      throw Object.assign(new Error(message), { phase });
    }
    if (!Array.isArray(times) || times.length > 96)
      reject('Supply up to 96 ' + phase + ' times.');
    const seen = new Set();
    for (const time of times) {
      if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
        reject('Use HH:MM for each ' + phase + ' time.');
      if (phase === 'evening' && time < '16:00') reject('Choose evening times from 16:00 to 23:59.');
      if (phase === 'morning' && time > '06:29') reject('Choose morning times from 00:00 to 06:29.');
      if (seen.has(time)) reject('Remove the duplicate ' + phase + ' time ' + time + '.');
      seen.add(time);
    }
    result[phase] = [...seen].sort();
  }
  return result;
}

export function summarySlot(templateKey, dueAt, times = currentSummaryTimes()) {
  const phase = templateKey === 'relief_evening' ? 'evening' :
    templateKey === 'relief_morning' ? 'morning' : null;
  if (!phase) return;
  return Number.isFinite(dueAt) && times[phase].includes(new Date(dueAt + 480 * 60000).toISOString().slice(11,16));
}
