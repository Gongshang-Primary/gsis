// Validate the entire declaration before changing a booking. The caller stores
// the evidence separately, with the same revision guard as the booking.
function requireValue(ok, message) {
  if (!ok) throw Error(message);
}
const accessoryKeys = ['styluses', 'headphones'];
function count(n, max, label) {
  requireValue(Number.isInteger(n) && n >= 0 && n <= max, label + ' needs a whole number from 0 to ' + max + '.');
  return n;
}
function note(value = '') {
  requireValue(typeof value === 'string' && value.length <= 1000, 'Limit comments and issue notes to 1000 characters each.');
  return value.trim();
}

export function applyCustody(cmd, b, bookings, user) {
  const collect = cmd.action === 'collect';
  requireValue(collect ? b.status === 'Booked' : cmd.action === 'return' && b.status === 'Collected',
    collect ? 'Already collected.' : 'Collect equipment first.');
  if (!collect) requireValue(cmd.correctTrolleyDeclaration === true && cmd.sameOrientationDeclaration === true,
    'Confirm the correct trolley and orientation before returning.');
  let total = 0;
  const quantities = Object.create(null), accessories = {}, balance = {}, mismatches = [];
  for (const item of b.items) {
    if (collect) requireValue(!bookings.some(r => (r.status === 'Collected' || r.unverifiedClosure || r.unverifiedReturn) &&
      r.items.some(i => i.id === item.id)), 'Outstanding return for ' + item.name);
    const max = collect ? item.capacity : item.out - item.returned;
    const n = count(cmd[item.id] ?? 0, max, item.name);
    if (!collect && n !== max) mismatches.push(item.name + ': ' + n + ' of ' + max);
    total += n;
    quantities[item.id] = n;
  }
  if (collect) requireValue(total > 0 && total <= b.requested, 'Check the quantity against the booking.');
  const values = cmd.accessories ?? {};
  requireValue(typeof values === 'object' && !Array.isArray(values) &&
    Object.keys(values).every(key => accessoryKeys.includes(key)), 'Check the accessory list.');
  let accessoryCount = 0;
  for (const key of accessoryKeys) {
    const prior = b.accessories?.[key] || { out: 0, returned: 0 };
    const max = collect ? (b[key] ? total : 0) : prior.out - prior.returned;
    const n = count(max ? values[key] : (values[key] ?? 0), max, key);
    if (!collect && n !== max) mismatches.push(key + ': ' + n + ' of ' + max);
    accessories[key] = n;
    accessoryCount += n;
    balance[key] = collect ? { out: n, returned: 0 } : { out: prior.out, returned: prior.returned + n };
  }
  const issue = cmd.issue === true || mismatches.length > 0;
  const issueNotes = issue ? note(cmd.issueNotes) : '';
  requireValue(!issue || issueNotes, 'Describe the issue or quantity mismatch for the ICT team.');
  requireValue(total || accessoryCount || (issue && !collect), 'Record a quantity or describe the issue.');
  const declaration = {
    at: new Date().toISOString(), action: cmd.action, quantities, accessories,
    comments: note(cmd.comments), issue, issueNotes, mismatches,
    ...(!collect && { correctTrolleyDeclaration: true, sameOrientationDeclaration: true }),
  };
  for (const item of b.items) {
    if (collect) item.out = quantities[item.id];
    else item.returned += quantities[item.id];
  }
  b.accessories = balance;
  (b.custody ??= []).push(declaration);
  if (issue) {
    b.issue = true;
    b.issueNotes = issueNotes;
  }
  if (collect) {
    b.status = 'Collected';
    b.collectedAt = declaration.at;
    b.collectedBy = user.email;
  } else if (!mismatches.length) {
    b.status = 'Returned';
    b.returnedAt = declaration.at;
  }
  const lines = b.items.map(i => i.name + ' × ' + quantities[i.id]);
  for (const key of accessoryKeys) if (accessories[key]) lines.push(key + ' × ' + accessories[key]);
  if (issue) lines.push('Issue reported');
  return ' · ' + lines.join(' · ');
}
