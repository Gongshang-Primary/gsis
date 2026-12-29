import { run, schedule } from '../public/suite-roster-policy.js';
import { configuredSchoolDay } from './suite-roster-days.mjs';
import { appendDraft, noticeRoster } from './suite-roster-storage.mjs';

const minute = 60_000;
const dayMs = 1440 * minute;
const singapore = 480 * minute;
const slot = (now) => Math.floor((now + singapore) / dayMs) * dayMs - singapore + 389 * minute;
const rosterDocument = (sql) =>
  [...sql.exec("SELECT revision FROM suite_documents WHERE module='roster'")][0];

export function nextDraftAlarm(sql, now = Date.now()) {
  if (!rosterDocument(sql)) return Infinity;
  const today = slot(now);
  return now < today ? today : today + dayMs;
}

// Called inside the school object's synchronous SQLite transaction. Repeated
// wakes (including WhatsApp or lock alarms) see the committed run receipt.
export function runScheduledDraft(sql, now = Date.now()) {
  const start = slot(now);
  if (now < start || now >= start + minute) return false;
  const doc = rosterDocument(sql);
  if (!doc) return false;
  const date = new Date(now + singapore).toISOString().slice(0, 10);
  const data = noticeRoster(sql, date, date);
  const day = data.days?.[date];
  if (!configuredSchoolDay(day)) return false;
  if (
    data.runs.some((r) => r.date === date && Date.parse(r.at) >= start && Date.parse(r.at) < start + minute)
  )
    return false;

  const id = crypto.randomUUID();
  const at = new Date(now).toISOString();
  const mode = 'fill-only';
  const result = schedule(day).demands.length
    ? run(day, id, mode, at)
    : { day, report: { id, date, at, mode, text: 'No lessons need cover.\n' } };
  // Preserve extra fields on saved manual, peer and automatic assignments.
  const existing = new Set(day.assignments.map((a) => a.demandId));
  const fresh = result.day.assignments.filter((a) => !existing.has(a.demandId));
  const draft = { ...day, assignments: [...day.assignments, ...fresh] };
  const report = { ...result.report, text: date + ' | 06:29 SGT | Scheduled draft\n' + result.report.text };
  appendDraft(sql, draft, report);
  sql.exec("UPDATE suite_documents SET revision=revision+1 WHERE module='roster'");
  sql.exec(
    "INSERT INTO suite_history VALUES ('roster',?,?,?,?)",
    doc.revision + 1,
    'Roster',
    now,
    'Scheduled draft 06:29 SGT',
  );
  return true;
}
