// LORD's 07:00 to 18:00 booking grid. End periods are inclusive.
export const periodMinutes = 30;
export const firstMinute = 420;
export const periodCount = 22;
export const minute = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
export const time = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
export const clock = index => time(firstMinute + index * periodMinutes);
export const period = value => (minute(value) - firstMinute) / periodMinutes;
export const bufferPeriods = item => Math.ceil((item.buffer ?? 0) / periodMinutes);
// Older equipment may carry a zero minute turnaround. The minimum applies
// when reserving equipment only. Venues retains its own room buffer.
export const equipmentBufferPeriods = item => Math.max(1, bufferPeriods(item));
export function locksStock(booking, item, inventory = []) {
  if (booking.status !== 'Booked' && booking.status !== 'Collected' &&
      !booking.unverifiedClosure && !booking.unverifiedReturn) return false;
  if (booking.items.some(i => i.id === item.id)) return true;
  if (!item.cart || booking.name !== item.cart) return false;
  // Keep disabled siblings locked, including when a historical tray is
  // missing. A known standalone asset can share the cart's display name.
  return booking.items.length !== 1 ||
    !inventory.some(i => i.id === booking.items[0].id && !i.cart && i.name === booking.name);
}
export function periodRange({from, to, source, firstPeriod, lastPeriod}) {
  // Roster uses its own bells and can occupy rooms past the last booking slot.
  const roster = source === 'Roster' && Number.isInteger(firstPeriod) && Number.isInteger(lastPeriod);
  const a = roster ? firstPeriod : period(from);
  const b = roster ? lastPeriod : period(to) - 1;
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || (!roster && b >= periodCount) || b < a)
    return from + ' to ' + to;
  return 'P' + a + (b > a ? ' to P' + b : '') + ' (' + from + ' to ' + to + ')';
}

// Browsers throttle timers in hidden tabs. Recheck as soon as the tab returns.
export function watchClock(tick) {
  const timer = setInterval(tick, 15000);
  document.addEventListener('visibilitychange', tick);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', tick);
  };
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
