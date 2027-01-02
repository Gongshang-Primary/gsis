import {recessSnapshot} from './recess-snapshot.js';
import { reportedAway } from './roster-confirm.js';
import { el, modal } from './ui.js';
import { emptyDay, schedule, withReliefExclusions } from './suite-roster-policy.js';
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
  // Resolve dated exceptions before replacing school IDs. A local copy
  // may already have its own exclusions and no connection to Contacts.
  const projected=withReliefExclusions(day,{
    blocked:new Set(ctx.reliefExclusions),datedOnly:new Set(ctx.datedReliefOnly),identityHolds:ctx.reliefIdentityHolds,
  });
  const blocked=new Set([...(day.reliefExclusions || []),...(projected.reliefExclusions || [])]);
  const reliefExclusions=day.staff.filter(p=>blocked.has(p.id)).map(p=>ids.get(p.id));
  const staff = day.staff.map((p) => ({
    id: ids.get(p.id),
    ...(p.active===false ? {active:false} : {}),
    ...fields(p, [
      'name',
      'group',
      'available',
      'quota',
      'given',
      'entitlement',
      'annual',
      'employmentCapRequired',
      'actualWeeklyCap',
      'actualWeeklyOccupied',
      'baseline',
      'rotation',
    ]),
  }));
  function demandKey(demandId) {
    if (/^recess:[a-z0-9]{1,60}:\d+$/.test(demandId)) return demandId;
    const [, lesson, n, teacher] = demandId.match(/^(.*)_(\d+):(.+)$/);
    return lessons.get(lesson) + '_' + n + ':' + (teacher === 'shared' ? 'shared' : ids.get(teacher));
  }
  const unavailable = day.reportedAway || reportedAway(day, ctx.data?.absenceCalendar, ctx.absenceContacts, ctx.periodStarts);
  const fresh = {
    ...(reliefExclusions.length ? {reliefExclusions} : {}),
    ...(unavailable.length ? {reportedAway: unavailable.map(row => ({
      staffId:ids.get(row.staffId), periods:[...row.periods],
    }))} : {}),
    date,
    started: day.started,
    policy: day.policy,
    staff,
    lessons: day.lessons.map((l) => ({
      id: lessons.get(l.id),
      ...fields(l, ['className', 'groupOnly', 'periods', 'subject', 'venue', 'suspended']),
      teachers: l.teachers.map((id) => ids.get(id)),
    })),
    absences: day.absences.map((a, i) => ({
      id: 'a' + (i + 1),
      staff: ids.get(a.staff),
      periods: a.periods,
      note: '',
    })),
    assignments: day.assignments.map(({ demandId, staffId, origin, protected: fixed, charge }) => ({
      demandId: demandKey(demandId),
      staffId: ids.get(staffId),
      origin,
      ...(fixed ? { protected: true } : {}),
      ...(charge === 0 ? { charge: 0, overrideReason: 'Combined' } : {}),
    })),
    ...(day.manualBlank?.length ? {manualBlank:day.manualBlank.map(demandKey)} : {}),
    ...(day.manualNoCover?.length ? { manualNoCover: day.manualNoCover.map(demandKey) } : {}),
    ...(day.peerReservations?.length ? { peerReservations: day.peerReservations.map(r => ({
      staffId: ids.get(r.staffId), periods: r.periods, status: 'pending',
    })) } : {}),
    ...(day.formClasses ? { formClasses: day.formClasses.map(c => fields(c, ['name','className','level','venue','suffix'])) } : {}),
    ...recessSnapshot(day),
    ...(day.recess ? { recess: {
      baseName: day.recess.baseName,
      activations: day.recess.activations.filter(a => a.from <= date && date <= a.to)
        .map((a, i) => ({ id: 'r' + i, from: date, to: date, levels: a.levels, periodsByLevel: a.periodsByLevel,
          ...(a.followLevels ? {followLevels:a.followLevels} : {}) })),
    }} : {}),
    ...(typeof day.verified === 'boolean' ? { verified: day.verified } : {}),
    ...(day.schoolDay === false ? { schoolDay: false } : {}),
    ...(day.staplerDate === date ? { staplerDate: date } : {}),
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
      if (key < monday.toISOString().slice(0, 10) || key === date ||
          Date.parse(key) >= monday.getTime()+7*86400000) continue;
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
            'capWorkload',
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
    'Includes staff names, relief eligibility, balances, lessons, absences and assignments. Keep this file private. Contact details and absence notes are excluded. Download a fresh copy if eligibility changes.',
  );
  dialog.add(selection, info);
  const include = canInclude ? dialog.field('Include the roster for ' + day.date, '', 'checkbox') : null;
  dialog.add(privacy);
  selection.onchange = () => {
    const original = selection.value === 'original';
    info.textContent = original
      ? 'Plan one date. Start blank, copy a day from aSc or open saved STAPLER JSON. Save each date separately. Compare baseline leaves the plan unchanged.'
      : 'Use V2 allocation and manual overrides offline. Import aSc into an empty date. Excel exports one day. Save an HTML copy to keep your work.';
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
