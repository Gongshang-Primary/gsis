import { button, el, modal } from './ui.js';
import { rowName, ftSubject, palSubject, tgLoad } from './ip-policy.js';
import { normal } from './teacher-policy.js';
import { normalLoad } from './load-policy.js';
import { permitsSubject } from './type-policy.js';

const levels = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'];
const keys = (r) => r.classKeys ?? r.classIds.map((id) => r.level + ':' + id);
export function tgSummary(plan, rows, r) {
  const names = new Map(rows.filter((c) => c.classId).map((c) => [c.id, rowName(plan, c)]));
  const list = r.levels ?? [r.level];
  const scope = r.allClasses
    ? 'All ' + list.join(', ')
    : keys(r)
        .map((k) => names.get(k))
        .filter(Boolean)
        .join(', ') || r.level;
  const subject = plan.subjects.find((s) => s.id === r.subjectId);
  const load = r.weeklyPeriods || (subject ? tgLoad(plan, list, r.subjectId) : '');
  return [scope, subject?.short, load ? load + ' / week' : ''].filter(Boolean).join(' · ');
}

function choice(text, type, checked, change) {
  const label = el('label'),
    input = el('input');
  input.type = type;
  if (type === 'radio') input.name = 'scope';
  input.checked = checked;
  input.onchange = () => change(input.checked);
  label.append(input, el('span', text));
  return label;
}
function field(label, control) {
  const wrap = el('label', label);
  control.setAttribute('aria-label', label);
  wrap.append(control);
  return wrap;
}
function toggle(set, key, on) {
  if (on) set.add(key);
  else set.delete(key);
}
export function groupDialog({ plan, rows, source, existing, admin, apply, remove, release }) {
  const m = modal(existing ? 'Edit teaching group' : 'Add teaching group');
  const dialog = m.error.closest('dialog');
  dialog.classList.add('tg-dialog');
  dialog.addEventListener('close', release, { once: true });
  const name = m.field('TG name', existing?.name ?? '');
  name.placeholder = 'e.g. P1 LSP 1';
  name.maxLength = 200;
  const selected = new Set(existing?.levels ?? (existing ? [existing.level] : source ? [source.level] : []));
  const chosen = new Set(existing ? keys(existing) : source ? [source.id] : []);
  let whole = existing ? (existing.allClasses ?? !chosen.size) : !source;
  const levelsBar = el('fieldset', null, 'tg-options tg-levels'),
    scope = el('fieldset', null, 'tg-options'),
    classes = el('div', null, 'tg-classes');
  const selectedLevels = () => levels.filter((l) => selected.has(l));
  const formed = () => rows.filter((r) => r.classId && selected.has(r.level));
  const picked = () => formed().filter((c) => chosen.has(c.id));
  levelsBar.append(el('legend', 'Primary levels'));
  for (const l of levels)
    levelsBar.append(
      choice(l, 'checkbox', selected.has(l), (on) => {
        toggle(selected, l, on);
        refresh();
      }),
    );
  const changeScope = (value) => {
    whole = value;
    refresh();
  };
  scope.append(
    el('legend', 'Classes'),
    choice('All classes', 'radio', whole, () => changeScope(true)),
    choice('Choose classes', 'radio', !whole, () => changeScope(false)),
  );
  const subjects = plan.subjects.filter((s) => !ftSubject(s) && permitsSubject(plan, s.id, 'tg'));
  const assigned = Object.keys(existing?.teachers ?? {});
  const subject = el('select'),
    venue = el('select'),
    periods = el('input');
  const options = el('div', null, 'tg-fields'),
    hint = el('p', null, 'tg-hint'),
    summary = el('p', null, 'tg-summary');
  summary.setAttribute('aria-live', 'polite');
  subject.add(new Option(subjects.length ? 'Choose subject' : 'No TG subjects', ''));
  for (const s of subjects) subject.add(new Option(s.short || s.name, s.id));
  subject.value = existing?.subjectId || (existing ? '' : subjects.length === 1 ? subjects[0].id : '');
  venue.add(new Option('Unassigned', ''));
  for (const v of plan.venues)
    if (v.unit) venue.add(new Option(v.unit + (v.name ? ' · ' + v.name : ''), v.id));
  venue.value = existing?.venueId ?? source?.venueId ?? '';
  periods.inputMode = 'decimal';
  periods.value = existing?.weeklyPeriods ?? '';
  periods.placeholder = 'Use Subject Load';
  options.append(field('Subject', subject), field('Venue', venue), field('Actual weekly periods', periods));
  m.add(levelsBar, scope, classes, options, hint, summary);
  function counts() {
    const n = whole ? formed().length : picked().length;
    const desc = selectedLevels().join(', ');
    summary.textContent = desc
      ? desc +
        '  ·  ' +
        n +
        ' ' +
        (n === 1 ? 'class' : 'classes') +
        (whole ? '  ·  Includes future classes' : '')
      : 'Select one or more levels.';
  }
  function updateLoad() {
    const subjectId = subject.value;
    const use = subjectId && selected.size;
    const inherited = use ? tgLoad(plan, selectedLevels(), subjectId) : '';
    const override = periods.value.trim();
    const load = override || inherited;
    hint.textContent = !subjects.length
      ? 'Enable TG only or Both in Settings › Program › Subject Type.'
      : !use
        ? 'Choose levels and a subject to see the weekly load.'
        : subject.selectedOptions[0].disabled
          ? 'Subject is unavailable at one or more selected levels.'
          : load
            ? (override ? 'Actual' : 'Subject Load') + ' · ' + load + ' periods per teacher, counted once.'
            : inherited === null
              ? 'Weekly loads differ. Enter the actual periods for this group.'
              : 'Leave blank to follow Subject Load.';
    if (use && (inherited === null || override)) {
      const details = selectedLevels().map((l) => l + ' ' + (tgLoad(plan, [l], subjectId) || 'blank'));
      hint.textContent = details.join(' · ') + '. ' + hint.textContent;
    }
    counts();
  }
  function refresh() {
    classes.hidden = whole || !selected.size;
    classes.replaceChildren();
    if (!whole)
      for (const l of selectedLevels()) {
        const block = el('section'),
          line = el('div', null, 'tg-options'),
          items = formed().filter((r) => r.level === l);
        block.append(el('strong', l));
        for (const c of items) {
          const label = choice(rowName(plan, c), 'checkbox', chosen.has(c.id), (on) => {
            toggle(chosen, c.id, on);
            counts();
          });
          label.title = plan.classes.find((x) => x.id === c.classId)?.name || '';
          line.append(label);
        }
        if (!items.length) line.append(el('small', 'No classes formed'));
        block.append(line);
        classes.append(block);
      }
    for (const option of subject.options) {
      if (!option.value) continue;
      const s = subjects.find((x) => x.id === option.value);
      option.disabled =
        (!admin && palSubject(s)) ||
        selectedLevels().some((l) => plan.loads.find((r) => r.level === l)?.[s.id] === 'n/a');
    }
    updateLoad();
  }
  subject.onchange = updateLoad;
  periods.oninput = updateLoad;
  refresh();
  if (existing) {
    const del = button(
      'Delete TG',
      () => {
        if (confirm('Delete ' + existing.name + ' and its assignments?')) {
          remove();
          m.close();
        }
      },
      'danger',
    );
    m.error.nextElementSibling.prepend(del);
  }
  m.submit('Apply', () => {
    const label = name.value.trim(),
      lv = selectedLevels(),
      subjectId = subject.value;
    if (!label || rows.some((r) => r !== existing && normal(rowName(plan, r)) === normal(label)))
      throw Error('Enter a unique TG name.');
    if (!lv.length) throw Error('Choose a primary level.');
    if (!whole && lv.some((l) => !picked().some((c) => c.level === l)))
      throw Error('Choose classes in each selected level.');
    if (!subjectId && (existing?.subjectId || (!existing && subjects.length)))
      throw Error('Choose a TG subject.');
    if (subject.selectedOptions[0]?.disabled)
      throw Error('Choose a subject available at every selected level.');
    if (subjectId && assigned.some((id) => id !== subjectId))
      throw Error('Remove the existing teacher assignments before changing subject.');
    const weeklyPeriods = normalLoad(periods.value);
    if (weeklyPeriods === null || weeklyPeriods === 'n/a') throw Error('Use a whole number or half periods.');
    if (!subjectId && weeklyPeriods) throw Error('Choose a subject for the weekly periods.');
    if (subjectId && !weeklyPeriods && tgLoad(plan, lv, subjectId) === null)
      throw Error('Enter actual weekly periods because the selected levels have different loads.');
    apply({
      id: existing?.id ?? crypto.randomUUID(),
      name: label,
      classId: '',
      classIds: [],
      level: lv[0],
      levels: lv,
      allClasses: whole,
      classKeys: whole ? [] : picked().map((c) => c.id),
      weeklyPeriods,
      subjectId,
      venueId: venue.value,
      teachers: existing?.teachers ?? {},
    });
  });
  m.show();
  return m;
}
