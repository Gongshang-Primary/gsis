import { knownOpening } from './roster-opening-record.js';
import { openingEligible } from './roster-opening-source.js';
import { installTableScroll } from './table.js';
import { el, modal } from './ui.js';
import { pick, plusDays } from './suite-calendar-ui.js';
import { publishedCounts, requireThat, schedule } from './suite-roster-policy.js';
const monday = (date) => plusDays(date, -((new Date(date).getUTCDay() + 6) % 7));

const isBase = (p) => p.group !== 'Daily ad hoc';
const isEmpty = (day) =>
  !day.staff.length && !day.lessons.length && !day.absences.length && !day.assignments.length;
const usable = (day) => day.staff.some(isBase);
export function copyPreview(data, target, date, { annual = false, weekly = false } = {}) {
  const src = data.days?.[date];
  requireThat(src && date < target.date && usable(src), 'Select an earlier roster with baseline staff.');
  requireThat(isEmpty(target) && !data.published?.[target.date], 'Choose an empty, unpublished date first.');
  // Use exactly one published snapshot per day. Never infer identity from the name.
  const credits = new Map();
  let unknown = 0,
    publications = 0;
  for (const [key, rows] of Object.entries(data.published || {})) {
    if (key < date || key >= target.date) continue;
    publications++;
    const counts = publishedCounts(rows);
    if (!counts) {
      unknown++;
      continue;
    }
    for (const [id, count] of Object.entries(counts)) credits.set(id, (credits.get(id) || 0) + count);
  }
  const sameYear = date.slice(0, 4) === target.date.slice(0, 4);
  const sameWeek = sameYear && monday(date) === monday(target.date);
  const base = src.staff.filter(isBase);
  const eligible = base.filter(openingEligible);
  const canAnnual = !unknown && sameYear && eligible.some((p) => knownOpening(p.given,'given'));
  const canWeekly = !unknown && sameWeek && eligible.some((p) => knownOpening(p.quota,'quota'));
  const day = structuredClone(target);
  day.staff = base.map(({approvedFor,...p}) => {
    if (approvedFor) p.available='';
    const count = credits.get(p.id) || 0;
    const carry = weekly && canWeekly && openingEligible(p) && knownOpening(p.quota,'quota');
    const copyAnnual = annual && canAnnual && openingEligible(p);
    const capped = p.group === 'UT' || p.employmentCapRequired || p.actualWeeklyCap != null;
    return {
      ...p,
      quota: carry ? String(Math.max(0, Number(p.quota) - count)) : '',
      ...(capped ? {
        employmentCapRequired: true,
        actualWeeklyOccupied: carry && Number.isFinite(p.actualWeeklyOccupied) && p.actualWeeklyOccupied >= 0
          ? p.actualWeeklyOccupied + count : null,
      } : {}),
      given: copyAnnual && knownOpening(p.given,'given') ? String(Number(p.given) + count) : '',
      entitlement: copyAnnual && knownOpening(p.entitlement,'entitlement') ? p.entitlement : '',
      annual: '',
    };
  });
  // A suspended lesson still belongs to the baseline. A daily helper never does.
  const copied = new Set(base.map((p) => p.id));
  day.lessons = src.lessons
    .map((l) => ({ ...l, teachers: l.teachers.filter((id) => copied.has(id)), suspended: false }))
    .filter((l) => l.teachers.length);
  schedule(day);
  return { day, credits, unknown, canAnnual, canWeekly, publications, sameWeek, sameYear };
}

export function copyDialog(data, day, save, completeHistory = true) {
  const m = modal('Copy timetable and staff', true);
  const dates = Object.keys(data.days || {})
    .filter((k) => k < day.date && usable(data.days[k]))
    .sort()
    .reverse();
  if (!isEmpty(day) || data.published?.[day.date] || !dates.length) {
    m.add(
      el(
        'p',
        !isEmpty(day) || data.published?.[day.date]
          ? 'Choose an empty, unpublished date first.'
          : 'There are no earlier dates with baseline staff.',
      ),
    );
    m.show();
    return;
  }
  const choice = pick('Source date', dates, dates[0], () => {
    annual.checked = weekly.checked = false;
    refresh();
  });
  const select = el('label', 'Source date');
  select.append(choice);
  const summary = el('p'),
    info = el('p'),
    preview = el('div', null, 'sheet-scroll');
  preview.style.maxHeight = '32vh';
  const options = el('div', null, 'roster-copy-options');
  function option(name) {
    const input = el('input'),
      label = el('label');
    input.type = 'checkbox';
    input.onchange = refresh;
    label.append(input, name);
    options.append(label);
    return input;
  }
  const annual = option('Carry annual R given and entitlement');
  const weekly = option('Carry remaining weekly R');
  const get = () =>
    copyPreview(data, day, choice.value, {
      annual: completeHistory && annual.checked,
      weekly: completeHistory && weekly.checked,
    });
  function refresh() {
    const result = get(),
      rows = result.day.staff;
    summary.textContent =
      rows.length +
      ' staff and ' +
      result.day.lessons.length +
      ' lessons for ' +
      day.date +
      '. Daily ad hoc staff, absences, relief assignments and suspension flags are left out. Destination rules are kept.';
    weekly.disabled = !completeHistory || !result.canWeekly;
    annual.disabled = !completeHistory || !result.canAnnual;
    info.textContent = !completeHistory
      ? 'Only administrators see every published date. Enter annual and weekly R balances in Staff.'
      : [
          'Opening balances use ' +
            result.publications +
            ' published dates from ' +
            choice.value +
            ' up to but excluding ' +
            day.date +
            '. Drafts are ignored. Unknown balances stay blank.',
          !result.sameYear
            ? 'New year. Enter fresh balances.'
            : !result.sameWeek
              ? 'New week. Enter fresh weekly R.'
              : '',
          result.unknown
            ? 'Check published IDs, periods and R charges on ' + result.unknown + ' dates. Carry forward is unavailable.'
            : '',
        ]
          .filter(Boolean)
          .join(' ');
    if (rows.some(p => p.employmentCapRequired && (p.actualWeeklyCap == null || p.actualWeeklyOccupied == null)))
      info.textContent += ' Use Apply R to verify weekly caps before auto relief.';
    const table = el('table', null, 'sheet-grid');
    const head = table.createTHead().insertRow();
    for (const label of [
      'Teacher',
      'Group',
      'Available',
      'Published periods',
      'Annual R given',
      'Weekly R left',
    ])
      head.append(el('th', label));
    const body = table.createTBody();
    for (const p of rows) {
      const tr = body.insertRow();
      for (const value of [
        p.name,
        p.group,
        p.available,
        !completeHistory || result.unknown ? '' : result.credits.get(p.id) || 0,
        p.given,
        p.quota,
      ])
        tr.append(el('td', value));
    }
    preview.replaceChildren(table);
    installTableScroll(preview, table);
  }
  m.add(select, summary, options, info, preview);
  refresh();
  let command;
  m.submit('Confirm copy', () => {
    if (completeHistory && (weekly.checked || annual.checked)) {
      command ??= {requestId:crypto.randomUUID(),date:day.date,through:plusDays(day.date,-1),
        confirmed:true,copyFrom:choice.value,weekly:weekly.checked,annual:annual.checked};
      choice.disabled=weekly.disabled=annual.disabled=true;
    }
    return save(get().day,command);
  });
  m.show();
}
