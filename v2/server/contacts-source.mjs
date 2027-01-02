import { Problem, uuid } from './classes.mjs';
import { linkedContacts } from './contacts-projection.mjs';

// Version the underlying directory rather than a browser clock or the
// signature settings. A rollback undoes the corresponding version change.
export function setupContactsSource(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS contacts_source(
    id INTEGER PRIMARY KEY, epoch TEXT NOT NULL, revision INTEGER NOT NULL)`);
  const [existing] = sql.exec('SELECT 1 FROM contacts_source WHERE id=1');
  if (!existing) {
    sql.exec('CREATE TABLE IF NOT EXISTS contact_profiles(staff TEXT PRIMARY KEY,data TEXT NOT NULL)');
    sql.exec('INSERT INTO contacts_source VALUES(1,?,0)', crypto.randomUUID());
  }
  if (existing) {
    const [checks] = sql.exec(`SELECT COUNT(*) AS n FROM sqlite_master
      WHERE type='trigger' AND tbl_name='contact_profiles'
      AND name IN ('contacts_source_INSERT','contacts_source_UPDATE','contacts_source_DELETE')`);
    // A profile edit could have committed while the revision counter was unavailable.
    if (checks.n !== 3) sql.exec('UPDATE contacts_source SET epoch=? WHERE id=1', crypto.randomUUID());
  }
  for (const op of ['INSERT', 'UPDATE', 'DELETE']) {
    const changed = op === 'UPDATE' ? 'WHEN OLD.staff IS NOT NEW.staff OR OLD.data IS NOT NEW.data' : '';
    sql.exec(`CREATE TRIGGER IF NOT EXISTS contacts_source_${op}
      AFTER ${op} ON contact_profiles ${changed}
      BEGIN UPDATE contacts_source SET revision=revision+1 WHERE id=1; END`);
  }
}

export function contactsVersion(sql) {
  const [row] = sql.exec(`SELECT epoch,revision FROM contacts_source WHERE id=1
    AND EXISTS (SELECT 1 FROM sqlite_master WHERE type='table' AND name='contact_profiles')
    AND 3=(SELECT COUNT(*) FROM sqlite_master WHERE type='trigger' AND tbl_name='contact_profiles'
      AND name IN ('contacts_source_INSERT','contacts_source_UPDATE','contacts_source_DELETE'))`);
  if (!uuid(row?.epoch) || !Number.isSafeInteger(row.revision) || row.revision < 0)
    throw new Problem('Contacts is unavailable. Retry the directory check before publishing.', 409);
  return { epoch: row.epoch, revision: row.revision };
}

// Only the effective teacher details used by a Contacts pull can change
// on publication. A room edit or a different timestamp is not a new name.
export function directoryTeachers(sql) {
  const profiles = new Map(
    [
      ...sql.exec(`SELECT staff,json_extract(data,'$.contactsOverride') AS status
    FROM contact_profiles WHERE json_type(data,'$.contactsOverride')='object'`),
    ].map((row) => [row.staff, { contactsOverride: JSON.parse(row.status) }]),
  );
  const rows = linkedContacts({ sql }, profiles, true).map((t) => [
    t.staffId,
    t.basicName,
    t.ttbName,
    t.status,
    t.roles,
  ]);
  return JSON.stringify(rows.sort(([a], [b]) => a.localeCompare(b)));
}

export function recordDirectoryChange(sql, before) {
  if (directoryTeachers(sql) !== before)
    sql.exec('UPDATE contacts_source SET revision=revision+1 WHERE id=1');
}
