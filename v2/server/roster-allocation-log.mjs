// The browser can propose a cover, never the editor identity or decision history.
// These records share the roster revision transaction but stay out of submitted data.
import { contacts } from './wa-directory.mjs';
export function setupAllocationLogs(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS roster_edits(
    date TEXT, demand TEXT, revision INTEGER, detail TEXT, PRIMARY KEY(date,demand,revision))`);
  sql.exec(`CREATE TABLE IF NOT EXISTS roster_logs(
    id TEXT PRIMARY KEY, shared INTEGER, detail TEXT)`);
}

const clean = (value) => String(value || '').replace(/\S+@\S+/g, '[redacted]').replace(/[\x00-\x1f]/g, ' ');
function byDemand(day) {
  const result = new Map(day?.assignments.map(a => [a.demandId,a]) || []);
  for (const id of day?.manualNoCover || []) result.set(id, {origin:'No relief',overrideReason:day.noCoverReasons?.[id]});
  return result;
}
const cover = (day, a) => clean(day?.staff.find((p) => p.id === a?.staffId)?.name) || 'Unfilled';
const visible = (data, date) => data.visibility?.[date] === true && !!data.published?.[date];
const latest = (data) => new Map((data.archive || []).map((r) => [r.date, r]));
const line = (r) =>
  ['P' + r.period, r.className, r.subject, r.venue, r.cover || 'Unfilled', r.origin]
    .filter(Boolean).map(clean).join(' | ');

function captureEdits(sql, before, data, actor, revision, command, email, stamp) {
  let editor;
  function editorFor(date) {
    // Snapshot at the time of the change. A later publication may have a
    // different duty team, directory or publisher.
    if (editor === undefined) {
      const found = contacts(sql).filter(p => p.email?.trim().toLowerCase() === email);
      const name = found.length === 1 && found[0].name?.trim();
      editor = name && !/[@|\x00-\x1f]|(?:\d[ -]?){8}/.test(name) ? name : '';
    }
    if (!editor) return actor;
    return editor + (before.onDuty?.[date]?.includes(email) ? ' (SMC duty)' : '') + stamp;
  }
  const peer = Object.hasOwn(command, 'lessonAction');
  const clear = command.overrideClear;
  const auto = data.runs?.[before.runs?.length || 0];
  for (const [date, day] of Object.entries(data.days || {})) {
    const old = before.days?.[date];
    if (date === auto?.date || old === day) continue;
    const prior = byDemand(old);
    const current = byDemand(day);
    for (const id of new Set([...prior.keys(), ...current.keys()])) {
      const a = prior.get(id);
      const b = current.get(id);
      if (a?.staffId === b?.staffId && a?.origin === b?.origin && a?.charge === b?.charge && a?.overrideReason === b?.overrideReason)
        continue;
      const action = peer ? 'Peer exchange' : b?.charge === 0 ? 'Combined lesson' : 'Manual override';
      const from = cover(old, a) + (a ? ' (' + a.origin + ')' : '');
      const to = cover(day, b) + (b ? ' (' + b.origin + ')' : '');
      const reason = clean(!b && clear?.date === date && clear.demandId === id ? clear.reason : b?.overrideReason).trim();
      const text = action + ' by ' + (peer ? actor : editorFor(date)) + ' | ' + from + ' → ' + to +
        (peer ? '' : ' | Reason: ' + (reason || 'not recorded'));
      sql.exec('INSERT INTO roster_edits VALUES(?,?,?,?)', date, id, revision,
        JSON.stringify({ runCount: data.runs?.length || 0, text }));
    }
  }
}

function explain(sql, data, record) {
  const selected = new Map();
  for (const [i, run] of (data.runs || []).entries()) {
    if (run.date !== record.date) continue;
    for (const choice of run.selections || [])
      selected.set(choice.demandId, { ...choice, run, index: i });
  }
  const edits = new Map();
  for (const row of sql.exec('SELECT demand,detail FROM roster_edits WHERE date=? ORDER BY revision', record.date)) {
    const edit = JSON.parse(row.detail);
    if (edit.runCount <= (selected.get(row.demand)?.index ?? -1)) continue;
    if (!edits.has(row.demand)) edits.set(row.demand, []);
    edits.get(row.demand).push(edit.text);
  }
  return record.rows.map((row) => {
    const choice = selected.get(row.id);
    const lines = [];
    if (choice && (row.origin === 'automatic' ? choice.staffId === row.coverStaffId : edits.has(row.id))) {
      const { run } = choice;
      lines.push('Automatic selection | ' + run.mode + ' | Run ' + run.id + ' | ' + clean(choice.why));
    }
    lines.push(...(edits.get(row.id) || []));
    return lines.join('\n') || (row.cover ? 'Limited evidence. No saved decision.' : 'No cover assigned.');
  });
}

function stored(sql, id) {
  const [row] = sql.exec('SELECT shared,detail FROM roster_logs WHERE id=?', id);
  return row && { shared: row.shared, ...JSON.parse(row.detail) };
}

const legacy = (record) => ({
  header: 'Limited evidence. This publication predates decision tracking.',
  decisions: record.rows.map(() => ''),
});

function markVisible(sql, data, record) {
  if (!record || !visible(data, record.date)) return;
  const [row] = sql.exec('SELECT shared FROM roster_logs WHERE id=?', record.id);
  if (!row)
    sql.exec('INSERT INTO roster_logs VALUES(?,1,?)', record.id, JSON.stringify(legacy(record)));
  else if (!row.shared) sql.exec('UPDATE roster_logs SET shared=1 WHERE id=?', record.id);
}

export function recordAllocationLogs(sql, before, data, user, revision, command) {
  const prior = latest(before);
  const record = data.archive?.[before.archive?.length || 0];
  // Only visibility transitions and new publications can alter the staff history.
  for (const [date, current] of prior) {
    if (date === record?.date || visible(before, date) === visible(data, date)) continue;
    markVisible(sql, before, current);
    markVisible(sql, data, current);
  }
  const at = new Date().toLocaleString('en-SG', { timeZone: 'Asia/Singapore' });
  const stamp = ' | revision ' + revision + ' | ' + at + ' SGT';
  const actor = user.email.split('@')[0] + stamp;
  const release = Object.hasOwn(command, 'releaseAbsence');
  if (!release) captureEdits(sql, before, data, actor, revision, command, user.email, stamp);
  if (record) {
    markVisible(sql, before, prior.get(record.date));
    let decisions;
    if (release) {
      // A release republishes a subset of the previous snapshot. The current
      // draft may contain private edits and must never supply its evidence.
      const old = prior.get(record.date);
      const saved = old && stored(sql, old.id);
      const byId = new Map(old?.rows.map((r, i) => [r.id, saved?.decisions[i]]) || []);
      decisions = record.rows.map((r) => byId.get(r.id) || 'Limited evidence.');
    } else decisions = explain(sql, data, record);
    const header = (release ? 'Cover released by ' : 'Published by ') + actor;
    sql.exec('INSERT INTO roster_logs VALUES(?,0,?)', record.id, JSON.stringify({ header, decisions }));
    markVisible(sql, data, record);
  }
}

export function allocationView(sql, data) {
  const current = latest(data);
  const allocationLogs = [];
  const shared = new Map();
  if (current.size)
    for (const row of sql.exec('SELECT id,detail FROM roster_logs WHERE shared=1'))
      shared.set(row.id, row.detail);
  for (const record of data.archive || []) {
    const { id, date, at, rows } = record;
    if (!visible(data, date)) continue;
    if (!shared.has(id) && current.get(date) !== record) continue;
    const { header, decisions } = shared.has(id) ? JSON.parse(shared.get(id)) : legacy(record);
    const lines = ['GSiS Roster | ' + date + ' | Publication ' + id, header];
    for (const [i, row] of rows.entries()) lines.push('', line(row), decisions[i]);
    allocationLogs.push({ id, date, at, text: lines.join('\n') + '\n', file: data.allocationDrive?.[id]?.file || '' });
  }
  return { allocationLogs: allocationLogs.reverse(), allocationFolderId: data.allocationFolderId || '' };
}
