// LORD's 07:00 to 18:00 booking grid. End periods are inclusive.
export const periodMinutes = 30;
export const firstMinute = 420;
export const periodCount = 22;
export const minute = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
export const time = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
export const clock = index => time(firstMinute + index * periodMinutes);
export const period = value => (minute(value) - firstMinute) / periodMinutes;
export const bufferPeriods = item => Math.ceil((item.buffer ?? 0) / periodMinutes);
export function periodRange({from, to}) {
  const a = period(from), b = period(to) - 1;
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b >= periodCount || b < a) return from + ' to ' + to;
  return 'P' + a + (b > a ? ' to P' + b : '') + ' (' + from + ' to ' + to + ')';
}

// Public signage must never echo an arbitrary inventory name or borrower input.
export const deviceTypes = ['iPad', 'Samsung Tablet', 'HP Acad Laptop', 'MacBook Neo'];
export function deviceLabel(type, fallback = '') {
  if (deviceTypes.includes(type)) return type;
  const label = [type, fallback].join(' ');
  if (/mac[\s-]*book\s*neo/i.test(label)) return 'MacBook Neo';
  if (/mac[\s-]*book/i.test(label)) return 'MacBook';
  if (/ipad/i.test(label)) return 'iPad';
  if (/samsung/i.test(label)) return 'Samsung Tablet';
  if (/\bhp\b/i.test(label)) return 'HP Acad Laptop';
  if (/laptop|notebook|windows/i.test(label)) return 'Laptop';
  if (/android/i.test(label)) return 'Android';
  return '';
}

// Use verified legacy trolley ranges only. An explicit inventory choice wins,
// including a deliberate reset to Unspecified.
export function legacyDevice(cart, name) {
  const match = /^(Tablet|Laptop) ([A-Z])(01|15|29) - \2(14|28|41|42)$/.exec(name);
  if (!match) return '';
  const [, kind, code, start, end] = match;
  if (end !== ({'01':'14','15':'28','29':'42'})[start] && !(code === 'B' && start === '29' && end === '41')) return '';
  if (kind === 'Laptop' && ['A', 'B'].includes(code) && ['Cart ' + code, 'Laptops ' + code].includes(cart))
    return 'MacBook Neo';
  if (kind !== 'Tablet' || cart !== 'Cart ' + code) return '';
  if (code === 'E') return 'iPad';
  return 'TUVWXYZ'.includes(code) ? 'Samsung Tablet' : '';
}

export function updateNowLine(table, day, start, finish) {
  let line = table.querySelector('.equipment-now');
  if (!line) {
    line = document.createElement('div');
    line.className = 'equipment-now';
    line.setAttribute('aria-hidden', 'true');
    table.append(line);
  }
  const update = () => {
    const offset = (Date.now() - Date.parse(day + 'T00:00:00+08:00')) / 60000;
    line.hidden = !(offset >= start && offset < finish);
    if (!line.hidden) line.style.setProperty('--fraction', (offset - start) / (finish - start));
  };
  update();
  return update;
}
