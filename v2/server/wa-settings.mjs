import { currentSummaryTimes, normalizeSummaryTimes, summarySlot } from '../public/duty-summary-times.js';
import { typeTimingIssue } from '../public/roster-rules.js';
import { absenceTypeSettings } from './suite-roster-storage.mjs';
import { Problem } from './classes.mjs';

import { defaultPeriodStarts } from './wa-roster.mjs';

const rules = {
  stapler_timetable: ['Morning timetable changes', 'One reviewed notice for today’s suspended timetable changes and relief together. Apply alone sends nothing.'],
  relief_assignment: ['Relief assignments', 'When a visible roster adds cover.'],
  relief_updated: ['Changes and cancellations', 'When published cover changes.'],
  mutual_request: ['Peer requests', 'Ask a colleague to cover a lesson block.'],
  conditional_relief_instruction: [
    'Lesson instructions',
    'Send instructions to the visible relief teacher.',
  ],
  mutual_override: [
    'Changed peer cover',
    'When a previously agreed cover arrangement is replaced.',
  ],
  relief_reminder: ['Teacher reminder', 'Before an unacknowledged lesson.'],
  relief_urgent: ['Urgent cover', 'Short notice assignments.'],
  relief_unacknowledged: ['SMC escalation', 'Tell duty officers when acknowledgement is missing.'],
  absence_update: ['Absence updates', 'Timetable absences only. Calendar entries stay in Roster.'],
  smc_attention: ['Cover review', 'Changes requiring duty officer attention.'],
  lse_notice: ['LSE absence', 'LSE reports for duty officers.'],
  capacity_warning: ['Capacity warnings', 'New gaps or reduced availability.'],
  relief_evening: ['Evening summary', 'Tomorrow’s timetable, if it is a verified school day.'],
  relief_morning: ['Morning summary', 'Overnight changes for duty officers.'],
  relief_final: ['Final allocation', 'Report a completed morning run.'],
  relief_manual_review: ['Manual review', 'Allocation needs attention.'],
  inbox_alert: ['Inbox alerts', 'Notify duty officers about new messages.'],
  urgent_forward: ['Urgent handoff', 'Forward a verified staff message to duty officers.'],
  venue_booking: ['Venue bookings', 'Approval requests, timetable cancellations, owner confirmations and teacher updates each require a matching approved template.'],
};
const defaults = {
  enabled: Object.keys(rules).filter(key=>key!=='stapler_timetable'),
  revision: 0,
  timing: {
    reminderMinutes: 20,
    escalationMinutes: 10,
    periodStarts: defaultPeriodStarts,
  },
  menu: {
    enabled: false,
    links: [
      { key: 'absence', label: 'Report Absence', url: 'https://roster.gsps.edu.sg/' },
      { key: 'layout', label: 'School Layout', url: 'https://layout.gsps.edu.sg' },
      { key: 'lord', label: 'Collect / Return ICT', url: 'https://lord.gsps.edu.sg' },
      { key: 'office', label: 'Call General Office', url: '+6567831191' },
    ],
  },
};
export function setupOptions(sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS wa_preferences(id INTEGER PRIMARY KEY, settings TEXT)');
  sql.exec(
    'CREATE TABLE IF NOT EXISTS wa_retry(id TEXT PRIMARY KEY, original TEXT UNIQUE, expires INTEGER, payload TEXT)',
  );
  sql.exec(
    'CREATE TABLE IF NOT EXISTS wa_menu_sessions(phone TEXT PRIMARY KEY, staff TEXT, at INTEGER, until INTEGER)',
  );
  sql.exec(
    'CREATE TABLE IF NOT EXISTS wa_menu_rate(phone TEXT PRIMARY KEY,at INTEGER,attempts INTEGER)',
  );
}
export function preferences(sql) {
  const [row] = sql.exec('SELECT settings FROM wa_preferences WHERE id=1');
  return row ? JSON.parse(row.settings) : structuredClone(defaults);
}
export function describe(sql) {
  const { enabled, menu, revision, timing, smcSummaryTimes } = preferences(sql);
  return {
    revision,
    smcSummaryTimes:smcSummaryTimes ?? currentSummaryTimes(),
    timing,
    categories: Object.entries(rules).map(([key, [label, description]]) => ({
      key,
      templateKey: key,
      label,
      description,
      enabled: enabled.includes(key),
    })),
    menu,
  };
}
export function savePreferences(sql, body) {
  const { enabled } = body;
  if (
    !Array.isArray(enabled) ||
    enabled.length > Object.keys(rules).length ||
    !enabled.every((k) => typeof k === 'string' && Object.hasOwn(rules, k)) ||
    new Set(enabled).size !== enabled.length
  )
    throw new Problem('Check notice categories.');
  const previous = preferences(sql);
  if ((body.revision ?? 0) !== previous.revision)
    throw new Problem('WhatsApp settings changed. Refresh and review before saving.', 409);
  const revision = previous.revision + 1;
  const { reminderMinutes, escalationMinutes, periodStarts } = body.timing ?? previous.timing;
  if (
    !Number.isInteger(reminderMinutes) ||
    !Number.isInteger(escalationMinutes) ||
    escalationMinutes < 1 ||
    reminderMinutes > 90 ||
    escalationMinutes >= reminderMinutes
  )
    throw new Problem('Check the reminder and escalation lead times.');
  const timing = { reminderMinutes, escalationMinutes, periodStarts: {} };
  for (let p = 0; p <= 16; p++) {
    const time = periodStarts?.[p];
    if (
      typeof time !== 'string' ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) ||
      (p > 0 && time <= timing.periodStarts[p - 1])
    )
      throw new Problem('Use increasing period start times from P0 to P16.');
    timing.periodStarts[p] = time;
  }
  if (Object.entries(timing.periodStarts).some(([p,start])=>previous.timing.periodStarts[p]!==start)) {
    const issue=typeTimingIssue(absenceTypeSettings(sql),timing.periodStarts);
    if (issue) throw new Problem(issue);
  }
  const menu = body.menu ?? previous.menu;
  if (typeof menu?.enabled !== 'boolean' || !Array.isArray(menu.links) || menu.links.length !== 4)
    throw new Problem('Check menu settings.');
  const links = defaults.menu.links.map((item) => {
    const url = menu.links.find((l) => l?.key === item.key)?.url;
    if (typeof url !== 'string' || url.length > 500 || /[\s\u0000-\u001f]/.test(url))
      throw new Problem('Check ' + item.label + '.');
    if (url || menu.enabled) {
      if (item.key === 'office') {
        if (!/^\+[1-9]\d{7,14}$/.test(url))
          throw new Problem('Enter a General Office number with country code.');
      } else {
        let target;
        try {
          target = new URL(url);
        } catch {}
        if (
          target?.protocol !== 'https:' ||
          !/(^|\.)gsps\.edu\.sg$/.test(target.hostname) ||
          target.port ||
          target.username ||
          target.password ||
          target.hash
        )
          throw new Problem('Use a secure school link without credentials or a fragment.');
      }
    }
    return { ...item, url };
  });
  sql.exec(
    'INSERT OR REPLACE INTO wa_preferences VALUES (1,?)',
    JSON.stringify({ ...previous, enabled, revision, timing, menu: { enabled: menu.enabled, links } }),
  );
  for (const row of [...sql.exec("SELECT id,payload FROM wa_jobs WHERE status='queued'")]) {
    const job = JSON.parse(row.payload);
    if (
      job.menu ||
      !enabled.includes(job.ruleKey || job.templateKey) ||
      (job.ackStaffId && JSON.stringify(previous.timing) !== JSON.stringify(timing))
    )
      sql.exec(
        "UPDATE wa_jobs SET id=?,status='cancelled',detail='Notification settings changed.',payload=NULL WHERE id=?",
        job.ackStaffId && !job.retried ? 'cancelled:' + crypto.randomUUID() : row.id,
        row.id,
      );
  }
  sql.exec('DELETE FROM wa_menu_sessions');
}


// Change only the two Duty SMC checks. Other preferences use the same revision
// so an older WhatsApp form cannot silently reverse a reviewed change.
export function saveSummaryTimes(sql, body) {
  const previous = preferences(sql);
  if (body.revision !== previous.revision)
    throw new Problem('WhatsApp settings changed. Refresh and review before saving.',409);
  let smcSummaryTimes;
  try {
    smcSummaryTimes = normalizeSummaryTimes(body.smcSummaryTimes);
  } catch (error) {
    throw new Problem(error.message);
  }
  const changes = { revision:previous.revision+1, smcSummaryTimes };
  sql.exec('INSERT OR REPLACE INTO wa_preferences VALUES (1,?)',JSON.stringify({...previous,...changes}));
  const removed = row => {
    const job = JSON.parse(row.payload);
    return summarySlot(job.templateKey,job.dueAt,smcSummaryTimes) === false;
  };
  for (const row of [...sql.exec("SELECT id,payload FROM wa_jobs WHERE status='queued' AND payload IS NOT NULL")]) {
    if (removed(row)) sql.exec(
      "UPDATE wa_jobs SET status='cancelled',payload=NULL,detail='Duty summary time removed.' WHERE id=? AND status='queued'",
      row.id);
  }
  for (const row of [...sql.exec('SELECT id,payload FROM wa_retry')])
    if (removed(row)) sql.exec('DELETE FROM wa_retry WHERE id=?',row.id);
  return changes;
}
