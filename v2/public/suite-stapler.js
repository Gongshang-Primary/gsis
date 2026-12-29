import { el, modal } from './ui.js';
import { emptyDay, schedule } from './suite-roster-policy.js';
import { validateQuotaSettings } from './roster-quota.js';

const fields = (item, keys) =>
  Object.fromEntries(keys.filter((k) => Object.hasOwn(item, k)).map((k) => [k, item[k]]));

// Build an allowlisted, single date snapshot. Never serialize the signed in session or module document.
export function staplerSnapshot(day, ctx = {}) {
  const date = day.date;
  // Relative key order breaks ties in the online engine. Keep it when replacing database IDs.
  const aliases = (list, prefix) =>
    new Map(
      list
        .map((row) => row.id)
        .sort()
        .map((id, i) => [id, prefix + String(i + 1).padStart(4, '0')]),
    );
  const ids = aliases(day.staff, 's');
  const lessons = aliases(day.lessons, 'l');
  const staff = day.staff.map((p) => ({
    id: ids.get(p.id),
    ...fields(p, [
      'name',
      'group',
      'available',
      'quota',
      'given',
      'entitlement',
      'annual',
      'baseline',
      'rotation',
    ]),
  }));
  const fresh = {
    date,
    started: day.started,
    policy: day.policy,
    staff,
    lessons: day.lessons.map((l) => ({
      id: lessons.get(l.id),
      ...fields(l, ['className', 'periods', 'subject', 'venue', 'suspended']),
      teachers: l.teachers.map((id) => ids.get(id)),
    })),
    absences: day.absences.map((a, i) => ({
      id: 'a' + (i + 1),
      staff: ids.get(a.staff),
      periods: a.periods,
      note: '',
    })),
    assignments: day.assignments.map(({ demandId, staffId, origin }) => {
      const [, lesson, n, teacher] = demandId.match(/^(.*)_(\d+):(.+)$/);
      return {
        demandId:
          lessons.get(lesson) + '_' + n + ':' + (teacher === 'shared' ? 'shared' : ids.get(teacher)),
        staffId: ids.get(staffId),
        origin,
      };
    }),
  };
  schedule(fresh);
  const data = { days: { [date]: fresh }, runs: [], policy: fresh.policy };
  if (ctx.data?.quotaSettings) data.quotaSettings = validateQuotaSettings(ctx.data.quotaSettings);
  const source = ctx.quotaInputs;
  // Keep the quota calculation reproducible without copying the rest of the school or its publications.
  let quotaInputs;
  if (source?.staff?.length) {
    const weeklyGivenByDate = {};
    const monday = new Date(date);
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    for (const [key, counts] of Object.entries(source.weeklyGivenByDate || {})) {
      if (key < monday.toISOString().slice(0, 10) || key >= date) continue;
      weeklyGivenByDate[key] =
        counts &&
        Object.fromEntries(
          Object.entries(counts)
            .filter(([id]) => ids.has(id))
            .map(([id, n]) => [ids.get(id), n]),
        );
    }
    quotaInputs = {
      date,
      ...fields(source, ['average', 'headcount', 'demand']),
      weeklyGivenByDate,
      staff: source.staff
        .filter((p) => ids.has(p.id))
        .map((p) => ({
          id: ids.get(p.id),
          ...fields(p, [
            'name',
            'teaching',
            'form',
            'pd',
            'duties',
            'other',
            'offload',
            'cap',
            'employment',
            'employmentTags',
            'specialists',
            'reason',
          ]),
        })),
    };
  }
  return { format: 'gsis-stapler/2', date, data, quotaInputs };
}

export function downloadStapler(ctx, day, canInclude) {
  const dialog = modal('Download STAPLER');
  const selection = el('select');
  selection.setAttribute('aria-label', 'Offline tool');
  selection.add(new Option('STAPLER v4.3', 'original'));
  selection.add(new Option('Roster V2 offline', 'roster'));
  const info = el('p');
  const privacy = el(
    'p',
    'Includes staff names, relief balances, lessons, absences and assignments. Keep this file private. Contact details and absence notes are excluded.',
  );
  dialog.add(selection, info);
  const include = canInclude ? dialog.field('Include the roster for ' + day.date, '', 'checkbox') : null;
  dialog.add(privacy);
  selection.onchange = () => {
    const original = selection.value === 'original';
    info.textContent = original
      ? 'Open a timetable in Excel format or load an existing STAPLER JSON file. You can edit the plan and assign relief without internet.'
      : 'Use the V2 allocation engine, quota settings and manual overrides. Import V2 Excel tables or an offline Roster JSON backup. Save an HTML copy to keep your work.';
    if (include) include.parentElement.hidden = original;
    privacy.hidden = original || !include;
  };
  selection.onchange();
  dialog.submit('Download HTML', async () => {
    const original = selection.value === 'original';
    const asset = original ? './stapler-4.3.json' : './stapler-offline.json';
    const res = await fetch(new URL(asset, import.meta.url));
    if (!res.ok) throw Error('The offline file is unavailable. Try again.');
    let { html } = await res.json();
    if (!original) {
      if (!html.includes('__STAPLER_DATA__')) throw Error('Invalid offline template.');
      const payload = include?.checked ? staplerSnapshot(day, ctx) : staplerSnapshot(emptyDay(day.date));
      html = html.replace('__STAPLER_DATA__', () => JSON.stringify(payload).replaceAll('<', '\\u003c'));
    }
    const link = el('a');
    link.href = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    link.download = original ? 'Stapler_v4_3.html' : 'GSiS STAPLER ' + day.date + '.html';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  });
  dialog.show();
}
