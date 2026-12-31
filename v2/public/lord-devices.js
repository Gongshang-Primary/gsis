// Public signage must never echo an arbitrary inventory name or borrower input.
export const deviceTypes = ['iPad', 'Samsung Tablet', 'HP Acad Laptop', 'MacBook Neo'];
export function deviceLabel(type, cart = '', name = '') {
  if (deviceTypes.includes(type)) return type;
  if (type === 'Unspecified') return type;
  const legacy = legacyDevice(cart, name);
  if (legacy) return legacy;
  const label = [type, cart, name].join(' ');
  if (/mac[\s-]*book\s*neo/i.test(label)) return 'MacBook Neo';
  if (/mac[\s-]*book/i.test(label)) return 'MacBook';
  if (/ipad/i.test(label)) return 'iPad';
  if (/samsung|tab s9/i.test(label)) return 'Samsung Tablet';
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

export function inventoryDevice(cart, name, value) {
  if (value === '') return '';
  const type = deviceLabel(value, cart, name);
  return deviceTypes.includes(type) ? type : '';
}
