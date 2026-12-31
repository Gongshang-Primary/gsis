import { Problem, uuid } from './classes.mjs';
import { reportIndex } from './suite-roster-storage.mjs';
import { apply, view } from './suite-roster.mjs';
import { preferences } from './wa-settings.mjs';

// Suite checks the live role, session and actor before entering this synchronous
// transaction. Only calendar reports may use this path, never timetable edits.
export function reportAbsence(sql, user, body, revision) {
  const { requestId, absenceEntry: input, before, revision: base } = body;
  if (!uuid(requestId) || !input || typeof input !== 'object' ||
      !Number.isSafeInteger(base) || base < 0 || base > revision)
    throw new Problem('Reload your absence form.', 409);
  const index = reportIndex(sql);
  const previous = index.data;
  const visibleRows = data => view(data, user).absenceCalendar || [];
  const payload = JSON.stringify([base, input, before]);
  if (payload.length > 4096) throw new Problem('Invalid absence request.');
  sql.exec('CREATE TABLE IF NOT EXISTS roster_report_receipts(actor TEXT, request TEXT, payload TEXT, revision INTEGER, PRIMARY KEY(actor, request))');
  const [prior] = sql.exec('SELECT payload,revision FROM roster_report_receipts WHERE actor=? AND request=?',user.email,requestId);
  if (prior) {
    if (prior.payload !== payload) throw new Problem('That receipt is for a different report.',409);
    return { revision, applied: prior.revision, rows: visibleRows(previous) };
  }
  // Independent requests can share a base revision. An edit must still match
  // the exact authorised record that the user reviewed, including its date.
  if (Object.hasOwn(input,'id')) {
    const row = visibleRows(previous).find(r => r.id === input.id);
    if (!row || JSON.stringify(row) !== JSON.stringify(before))
      throw new Problem('This absence changed. Refresh and check the new times.',409);
  }
  let data;
  try {
    data = apply({absenceEntry: input},previous,user,preferences(sql).timing.periodStarts);
  } catch (e) {
    throw new Problem(e.message);
  }
  index.save(data.absenceCalendar);
  sql.exec("INSERT OR REPLACE INTO suite_documents VALUES ('roster',?,'{}')",revision+1);
  sql.exec("INSERT INTO suite_history VALUES ('roster',?,?,?,?)",revision+1,user.email,Date.now(),
    input.cancel ? 'Cancel report' : input.id ? 'Edit report' : 'Report absence');
  sql.exec('INSERT INTO roster_report_receipts VALUES(?,?,?,?)',user.email,requestId,payload,revision+1);
  return { revision: revision+1, applied: revision+1, rows: visibleRows(data) };
}
