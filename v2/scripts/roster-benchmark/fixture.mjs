// This entry point is bundled only for workerd test. Setup and the simulated
// morning alarm are private RPCs. All user actions use the real Worker router.
import worker, { School } from '../../server/index.mjs';
import { schoolStore } from '../../server/auth.mjs';
import { writeRoster } from '../../server/suite-roster-storage.mjs';
import { runScheduledDraft } from '../../server/suite-roster-scheduler.mjs';
import { emptyDay, schedule } from '../../public/suite-roster-policy.js';
import { confirmationReview, previewRelief } from '../../public/roster-confirm.js';

const date = '2099-01-05';
const schoolDays = 187,
  staffCount = 200,
  reportCount = 30;
const range = (n) => Array.from({ length: n }, (_, i) => i);
const reporters = range(reportCount);
const email = (alias) => alias + '@gsps.edu.sg';
const alias = (i) => 'bench' + i;
const officers = range(3).map((i) => email('benchduty' + i));
const periods = range(9).map((n) => n + 1);

function check(ok, message) {
  if (!ok) throw Error(message);
}

export class BenchmarkSchool extends School {
  seed() {
    return this.ctx.storage.transactionSync(() => {
      const sql = this.sql;
      check(
        !sql.exec('SELECT 1 FROM suite_documents LIMIT 1').toArray().length,
        'Expected an empty fixture.',
      );
      const day = emptyDay(date);
      day.staff = range(staffCount).map((i) => ({
        id: alias(i),
        name: 'Teacher ' + i,
        group: 'EO',
        quota: '6',
        available: '0-16',
      }));
      day.lessons = day.staff.flatMap(({ id }, i) =>
        [1, 2, 3].map((p) => ({
          id: 'l' + i + 'p' + p,
          subject: 'Math',
          className: '1P',
          teachers: [id],
          periods: String(p + (i % 3) * 3),
        })),
      );
      const days = Object.fromEntries(
        range(schoolDays).map((i) => {
          const key = new Date(Date.parse(date) + i * 86400000).toISOString().slice(0, 10);
          return [key, { ...day, date: key }];
        }),
      );
      writeRoster(sql, {
        days,
        onDuty: { [date]: officers },
        archive: [],
        published: {},
        visibility: {},
        runs: [],
      });
      for (const person of day.staff) {
        sql.exec(
          'INSERT INTO contact_profiles VALUES(?,?)',
          person.id,
          JSON.stringify({ directoryName: person.name, email: email(person.id) }),
        );
      }
      return {
        dates: schoolDays,
        staff: day.staff.length,
        lessonsPerDate: day.lessons.length,
        dbBytes: sql.databaseSize,
      };
    });
  }

  morningDraft() {
    return this.ctx.storage.transactionSync(() =>
      runScheduledDraft(this.sql, Date.parse(date + 'T06:29:00+08:00')),
    );
  }
}

// All calls run in process. LOCAL_EMAIL selects the existing localhost-only
// sign-in path. Origin, membership, projection and revision checks still run.
async function request(env, actor, action, body) {
  const origin = 'http://localhost';
  const req = new Request(
    origin + '/v2/roster/api/' + action,
    body
      ? {
          method: 'POST',
          headers: { Origin: origin, 'Content-Type': 'application/json' },
          body: JSON.stringify({ expectedActor: actor, ...body }),
        }
      : {},
  );
  const response = await worker.fetch(req, { SCHOOL: env.SCHOOL, LOCAL_EMAIL: actor });
  const text = await response.text();
  return { status: response.status, bytes: new TextEncoder().encode(text).length, data: JSON.parse(text) };
}

async function burst(label, indices, execute, expected = 200) {
  const start = performance.now();
  const rows = await Promise.all(
    indices.map(async (i) => {
      const before = performance.now();
      const result = await execute(i);
      return { ...result, ms: performance.now() - before };
    }),
  );
  const elapsedMs = performance.now() - start;
  const times = rows.map((row) => row.ms).sort((a, b) => a - b);
  const percentile = (p) => times[Math.ceil(p * times.length) - 1];
  const statuses = {};
  for (const { status } of rows) statuses[status] = (statuses[status] || 0) + 1;
  console.log(
    label,
    JSON.stringify({
      requests: rows.length,
      statuses,
      elapsedMs,
      p50Ms: percentile(0.5),
      p95Ms: percentile(0.95),
      maxMs: times.at(-1),
      responseBytes: rows.reduce((sum, row) => sum + row.bytes, 0),
    }),
  );
  for (const row of rows)
    check(
      row.status === expected && !row.data.warning,
      label + ' unexpected response ' + row.status + ' ' + (row.data.error || row.data.warning || ''),
    );
  return rows.map((row) => row.data);
}

export default {
  async test(controller, env) {
    const school = schoolStore(env);
    console.log('Synthetic fixture', JSON.stringify(await school.seed()));
    const reports = reporters.map((i) => ({
      requestId: crypto.randomUUID(),
      revision: 0,
      absenceEntry: { alias: alias(i), date, periods },
    }));
    const report = (i) => request(env, email(alias(i)), 'report', reports[i]);
    const saved = await burst('Concurrent reports', reporters, report);
    const retried = await burst('Exact report retries', reporters, report);
    check(new Set(saved.map((r) => r.applied)).size === reportCount, 'Each report needs its own receipt.');
    for (const i of reporters) {
      const row = saved[i].rows[0];
      check(saved[i].rows.length === 1 && row.email === email(alias(i)), 'Private report scope changed.');
      check(
        retried[i].applied === saved[i].applied &&
          retried[i].rows.length === 1 &&
          retried[i].rows[0].id === row.id,
        'Retry created or replaced a report.',
      );
    }
    const views = await burst('Officer date review', range(officers.length), (i) =>
      request(env, officers[i], 'review', { expectedRole:'user', reviewDate:date }),
    );
    const commands = reporters.map((i) => {
      const state = views[i % officers.length];
      check(
        state.user.email === officers[i % officers.length] && state.user.role === 'user',
        'Expected a dated duty officer.',
      );
      check(
        state.revision === reportCount && state.data.absenceCalendar.length === reportCount,
        'Report retries changed the roster.',
      );
      const row = state.data.absenceCalendar.find((r) => r.id === saved[i].rows[0].id);
      const day = state.data.days[date];
      const preview = previewRelief(row, day, state.absenceContacts, state.periodStarts);
      check(
        preview.staff.id === alias(i) &&
          preview.selected.length === periods.length &&
          preview.lessons.length === 3,
        'Wrong teacher or lesson preview.',
      );
      return {
        revision: state.revision,
        confirmationPatch: true,
        reviewDate: date,
        expectedRole: state.user.role,
        reviewed: confirmationReview(row, day, state.periodStarts, preview),
        data: {
          confirmRelief: {
            id: row.id,
            date,
            staffId: preview.staff.id,
            periods: preview.selected,
            confirmed: true,
          },
        },
      };
    });
    const confirm = (i) => request(env, officers[i % officers.length], 'save', commands[i]);
    // All officers saw the same revision. No delay or serial retry between calls.
    const confirmed = await burst('Concurrent confirmations', reporters, confirm);
    check(
      confirmed.filter((r) => r.rebasedFrom === reportCount).length === reportCount - 1,
      'Some independent confirmations were not rechecked.',
    );
    for (const r of confirmed)
      check(
        r.confirmedDate === date && !r.data && r.absences.length === r.revision - reportCount,
        'Wrong date patch or stale revision.',
      );
    await burst('Repeat same confirmations', reporters, confirm, 409);
    const [final] = await burst('Read confirmed draft', [0], () => request(env, officers[0], 'state'));
    const day = final.data.days[date];
    const demands = schedule(day).demands;
    check(
      final.revision === 2 * reportCount &&
        final.data.absenceCalendar.length === reportCount &&
        day.absences.length === reportCount &&
        reporters.every((i) => day.absences.some((row) => row.staff === alias(i))) &&
        demands.length === 90 &&
        new Set(demands.map((row) => row.id)).size === 90,
      'Expected 30 distinct confirmed absences and 90 distinct demands.',
    );
    const start = performance.now();
    check(await school.morningDraft(), 'The scheduled draft did not run.');
    console.log('Scheduled draft', JSON.stringify({ elapsedMs: performance.now() - start }));
    const [draft] = await burst('Read assignments', [0], () => request(env, officers[0], 'state'));
    const assignments = schedule(draft.data.days[date]).assignments;
    const absent = new Set(day.absences.map((row) => row.staff));
    const covered = new Set(assignments.map((row) => row.demandId));
    check(
      draft.revision === final.revision + 1 &&
        assignments.length === demands.length &&
        demands.every((d) => covered.has(d.id)) &&
        assignments.every((row) => !absent.has(row.staffId)) &&
        new Set(assignments.map((row) => row.staffId + ':' + row.period)).size === assignments.length,
      'Missing, absent or double booked cover.',
    );
    // Compare both response sizes and elapsed time on the very same revision.
    const manager = email('benchadmin1');
    const review = { expectedRole: 'admin', reviewDate: date };
    const [focused] = await burst('Admin date review', [0], () => request(env,manager,'review',review));
    const [pair] = await burst('Admin two date review', [0], () =>
      request(env, manager, 'review', {...review, reviewUntil:'2099-01-06'}));
    const [full] = await burst('Admin full editor', [0], () => request(env,manager,'state'));
    check(pair.revision===full.revision && pair.brief && pair.data.reviewUntil==='2099-01-06' &&
      Object.keys(pair.data.days).length===2 && [date,'2099-01-06'].every(key=>
        JSON.stringify(pair.data.days[key])===JSON.stringify(full.data.days[key])),
      'The two date review differs from the matching dates in the annual editor.');
    check(
      focused.revision === draft.revision && focused.revision === full.revision &&
        focused.brief && Object.keys(focused.data.days).length === 1 &&
        Object.keys(full.data.days).length === schoolDays &&
        JSON.stringify(focused.data.days[date]) === JSON.stringify(full.data.days[date]) &&
        Object.values(focused.rosterSummary).filter(r => r.missingDuty).length === schoolDays - 1,
      'Wrong date, incomplete timetable or missing duty warnings.',
    );
    const after = {
      id: crypto.randomUUID(), from: '2099-01-06', to: '2099-01-10',
      emails: officers, weekdays: false, exclude: '',
    };
    const [lineup] = await burst('Admin duty period save', [0], () =>
      request(env,manager,'save',{...review,revision:focused.revision,data:{dutyPeriod:{before:null,after}}}),
    );
    check(
      lineup.brief && lineup.revision === focused.revision + 1 && lineup.data.dutyPeriods[0].id === after.id &&
        Object.keys(lineup.data.days).length === 1 && Object.keys(lineup.data.onDuty).length === 6 &&
        Object.values(lineup.rosterSummary).filter(r => r.missingDuty).length === schoolDays - 6,
      'Duty list save went outside the expected period or scope.',
    );
    console.log(
      'Verified',
      JSON.stringify({
        revision: final.revision,
        reports: final.data.absenceCalendar.length,
        absences: absent.size,
        demands: demands.length,
        assignments: assignments.length,
        draftRevision: draft.revision,
      }),
    );
  },
};
