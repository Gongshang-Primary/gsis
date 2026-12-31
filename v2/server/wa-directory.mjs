import { linkedContacts } from './contacts-projection.mjs';

export function contacts(sql, { includeCes = false } = {}) {
  const profiles = new Map([...sql.exec('SELECT staff,data FROM contact_profiles')]
    .map(r => [r.staff, JSON.parse(r.data)]));
  const linked = new Map(linkedContacts({ sql }, profiles).map(t => [t.staffId, t]));
  const rows = [];
  for (const [staff, profile] of profiles) {
    const { directoryName, directoryStatus, email, mobile, ces } = profile;
    const teacher = linked.get(staff);
    if ((teacher?.status ?? directoryStatus) === 'Inactive') continue;
    const name = teacher?.ttbName || directoryName;
    if (name) rows.push({ id: staff, name, email, mobile, ...(includeCes ? { ces } : {}) });
  }
  return rows;
}
