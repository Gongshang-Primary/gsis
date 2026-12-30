import { allowed, rowName, tgLoad } from './ip-policy.js';
import { canDeploy, normal } from './teacher-policy.js';
import { tgSummary } from './tg.js';
import { readWorkbook } from './excel.js';
import { button, el, modal } from './ui.js';

export const tgHeaders = ['TG', 'Classes', 'Whole levels', 'Subject', 'Venue', 'Teachers', 'Reference level'];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function lookup(rows, label, kind) {
  const index = new Map();
  for (const row of rows) {
    const key = normal(label(row));
    index.set(key, index.has(key) ? null : row);
  }
  return (value) => {
    const found = index.get(normal(value));
    if (!value || !found) throw Error((found === null ? 'Ambiguous ' : 'Unknown ') + kind + ': ' + value);
    return found;
  };
}

// One complete replacement set. A repeated TG denotes another subject, never another group.
export function planGroups(plan, rows, matrix) {
  const forms = rows.filter((r) => r.classId),
    previous = rows.filter((r) => !r.classId),
    existing = new Map(previous.map((r) => [normal(r.name), r])),
    reserved = new Set(forms.map((r) => normal(rowName(plan, r)))),
    getClass = lookup(forms, (r) => rowName(plan, r), 'formed class'),
    getSubject = lookup(plan.subjects, (s) => s.short || s.name, 'subject'),
    getVenue = lookup(plan.venues, (v) => v.unit, 'venue'),
    getTeacher = lookup(plan.teachers.filter(canDeploy), (t) => t.ttbName, 'Deploy teacher'),
    groups = new Map();
  if (existing.size !== previous.length) throw Error('Resolve duplicate TG names before importing.');
  if (!matrix.length) throw Error('Include at least one TG.');
  for (const [name, classes, whole, code, room, teachers, ref] of matrix) {
    try {
      const key = normal(name);
      if (!key || name.length > 200 || reserved.has(key) || /[\r\n\0]/.test(name))
        throw Error('Enter a unique TG name distinct from formed classes.');
      if (!!classes === !!whole) throw Error('Fill Classes or Whole levels, not both.');
      const selected = classes ? classes.split(',').map((v) => getClass(v.trim())) : [];
      const classKeys = selected.map((r) => r.id);
      const levels = whole ? whole.split(',').map((v) => v.trim()) : [...new Set(selected.map((r) => r.level))];
      if (levels.some((l) => !/^P[1-6]$/.test(l)) || new Set(levels).size !== levels.length ||
          new Set(classKeys).size !== classKeys.length)
        throw Error('Choose distinct classes or levels P1 to P6.');
      levels.sort();
      if (ref && !levels.includes(ref)) throw Error('Reference level must be one of the selected levels.');
      const subject = getSubject(code);
      const scope = {
        name, classId: '', classIds: [], level: levels[0], levels, allClasses: !!whole, classKeys,
        weeklyPeriods: '', ...(ref ? { referenceLevel: ref } : {}), venueId: room ? getVenue(room).id : '',
      };
      if (!allowed(plan, scope, subject)) throw Error(code + ' is unavailable for this TG.');
      const ids = teachers ? teachers.split(/\r?\n/).map((t) => getTeacher(t.trim()).id) : [];
      if (new Set(ids).size !== ids.length) throw Error('Duplicate teacher for ' + code + '.');
      const entry = groups.get(key) ?? { scope, subjects: new Map() };
      if (!same(entry.scope, scope)) throw Error('Repeat the exact TG, classes, whole levels, venue and reference.');
      if (entry.subjects.has(subject.id)) throw Error('Duplicate subject ' + code + '.');
      entry.subjects.set(subject.id, ids);
      groups.set(key, entry);
    } catch (error) {
      throw Error((name || 'Missing TG') + ' · ' + error.message);
    }
  }
  const changes = [], next = [];
  for (const [key, { scope, subjects }] of groups) {
    const old = existing.get(key), { name, levels, referenceLevel } = scope;
    const teachers = Object.fromEntries([...subjects].filter(([, ids]) => ids.length));
    if (subjects.size > 1 && (referenceLevel || Object.keys(teachers).length !== subjects.size))
      throw Error(name + ' · Multiple subjects require teachers for each subject and no reference level.');
    for (const id of subjects.keys())
      if (tgLoad(plan, levels, id, referenceLevel) === null)
        throw Error(name + ' · Different subject loads require a single subject and a reference level.');
    const row = {
      id: old?.id ?? crypto.randomUUID(), ...scope,
      subjectId: subjects.size === 1 ? [...subjects.keys()][0] : '', teachers,
    };
    const fields = ['name', 'level', 'levels', 'classIds', 'classKeys', 'allClasses',
      'weeklyPeriods', 'referenceLevel', 'subjectId', 'venueId', 'teachers'];
    const changed = old && fields.filter((k) => !same(old[k], row[k]));
    if (old && Object.keys(old.teachers).length && !Object.keys(teachers).length &&
        changed.some((k) => !['name', 'venueId', 'teachers'].includes(k)))
      throw Error(name + ' · Remove and save its teachers before changing the TG scope.');
    changes.push({ action: !old ? 'Add' : changed.length ? 'Update' : 'Keep', old, row });
    next.push(row);
  }
  for (const old of previous)
    if (!groups.has(normal(old.name))) changes.push({ action: 'Remove', old });
  return { rows: [...forms, ...next], changes };
}

export function groupImport(plan, rows, stage) {
  const m = modal('Import teaching groups', true);
  m.add(el('p', 'Use a single .xlsx sheet. Include every TG to keep. Form classes stay unchanged.'),
    el('strong', tgHeaders.join(' | ')),
    el('p', 'Enter classes (1A, 2B) or whole levels (P1, P2). Use a subject code, optional venue unit and one Deploy TTb Name per line. Repeat the group for each staffed subject. For different loads, use a single subject and a reference level.'));
  const file = m.field('Teaching groups workbook', '', 'file'), preview = el('div');
  file.accept = '.xlsx';
  m.add(preview);
  const describe = (r) => {
    if (!r) return '';
    const room = plan.venues.find((v) => v.id === r.venueId)?.unit || 'No venue';
    const staff = Object.entries(r.teachers).map(([id, ids]) => {
      const s = plan.subjects.find((subject) => subject.id === id);
      const names = ids.map((i) => plan.teachers.find((t) => t.id === i)?.ttbName || 'Unavailable');
      return (s?.short || s?.name) + ': ' + names.join(', ');
    });
    return [r.name, tgSummary(plan, rows, r), room, ...staff, !staff.length && 'No teachers',
      r.weeklyPeriods && 'Manual periods: ' + r.weeklyPeriods].filter(Boolean).join(' · ');
  };
  file.onchange = async () => {
    preview.replaceChildren();
    m.error.textContent = '';
    const selected = file.files[0];
    if (!selected) return;
    file.disabled = true;
    try {
      const result = planGroups(plan, rows, await readWorkbook(selected, tgHeaders, 1000));
      const counts = ['Add', 'Update', 'Remove', 'Keep'].map((a) =>
        a + ' ' + result.changes.filter((c) => c.action === a).length);
      const details = el('ol');
      details.style.maxHeight = '35vh';
      details.style.overflow = 'auto';
      details.tabIndex = 0;
      for (const { action, old, row } of result.changes) {
        const item = el('li', action + ' · ' + (old ? describe(old) : describe(row)));
        if (action === 'Update') item.append(el('div', '→ ' + describe(row)));
        details.append(item);
      }
      preview.append(el('strong', counts.join(' · ')), details);
      if (!result.changes.some((c) => c.action !== 'Keep')) return;
      const label = el('label', 'Replace the full TG set, including any removals shown above.'),
        agree = el('input');
      agree.type = 'checkbox';
      agree.style.width = 'auto';
      label.style.display = 'flex';
      label.prepend(agree);
      const apply = button('Replace TGs in draft', () => {
        if (!agree.checked) return;
        try {
          stage(result.rows);
          m.close();
        } catch (error) {
          m.error.textContent = error.message;
        }
      }, 'primary');
      apply.disabled = true;
      agree.onchange = () => { apply.disabled = !agree.checked; };
      preview.append(label, el('p', 'Use Save changes to commit or Discard changes to undo.'), apply);
    } catch (error) {
      m.error.textContent = error.message;
    } finally {
      file.disabled = false;
    }
  };
  m.show();
  return m;
}
