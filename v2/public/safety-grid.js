import { el, button, modal } from './ui.js';
import { categories, days, recessColumns, timeRange, slotKey } from './safety-policy.js';

export function dutyEditor(list, prior, apply, release) {
  const m = modal(prior ? 'Edit duty' : 'Add duty');
  const d = prior ?? {
    id: crypto.randomUUID(),
    name: '',
    category: categories[0],
    start: '07:00',
    end: '07:30',
    days: [0, 1, 2, 3, 4],
    teachers: {},
    description: '',
  };
  m.error.closest('dialog').addEventListener('close', release, { once: true });
  const name = m.field('Duty name', d.name);
  name.required = true;
  name.maxLength = 120;
  const category = el('select'),
    label = el('label', 'Category');
  for (const c of categories) category.add(new Option(c, c));
  category.value = d.category;
  label.append(category);
  m.add(label);
  const start = m.field('Start', d.start, 'time'),
    end = m.field('End', d.end, 'time');
  start.required = end.required = true;
  const week = el('fieldset', null, 'safety-week');
  week.append(el('legend', 'Days'));
  const checks = days.map((day, i) => {
    const l = el('label'),
      input = el('input');
    input.type = 'checkbox';
    input.checked = d.days.includes(i);
    l.append(input, day);
    week.append(l);
    return input;
  });
  const caption = el('label'),
    desc = el('textarea'),
    text = el('span');
  desc.maxLength = 4000;
  desc.rows = 4;
  desc.value = d.description;
  caption.append(text, desc);
  m.add(week, caption);
  const shared = list.find((x) => x.category === 'Recess')?.description ?? '';
  function heading() {
    text.textContent = category.value === 'Recess' ? 'Description for all recess duties' : 'Description';
  }
  category.onchange = () => {
    heading();
    desc.value = category.value === 'Recess' ? shared : d.category === 'Recess' ? '' : d.description;
  };
  heading();
  if (prior)
    m.add(
      button(
        'Delete duty',
        () => {
          if (confirm('Delete ' + prior.name + ' and its assignments?')) {
            apply(list.filter((x) => x.id !== d.id));
            m.close();
          }
        },
        'danger',
      ),
    );
  m.submit('Apply to draft', () => {
    const selected = checks.flatMap((c, i) => (c.checked ? [i] : []));
    if (!name.value.trim() || !selected.length) throw Error('Enter a duty name and choose weekdays.');
    if (start.value >= end.value) throw Error('End must be later than start.');
    const next = {
      ...d,
      name: name.value.trim(),
      category: category.value,
      start: start.value,
      end: end.value,
      description: desc.value,
      days: selected,
      teachers: { ...d.teachers },
    };
    const removed = d.days.filter((i) => !selected.includes(i) && d.teachers[i]);
    if (
      removed.length &&
      !confirm('Clear assigned duties on ' + removed.map((i) => days[i]).join(', ') + '?')
    )
      throw Error('Assignments kept.');
    for (const i of removed) delete next.teachers[i];
    const rows = prior ? list.map((x) => (x === d ? next : x)) : [...list, next];
    apply(
      rows.map((x) =>
        next.category === 'Recess' && x.category === 'Recess' ? { ...x, description: next.description } : x,
      ),
    );
  });
  m.show();
  return m;
}

export function roster(list, slot, hidden) {
  const table = el('table', null, 'safety-grid'),
    head = table.createTHead().insertRow(),
    body = table.createTBody();
  const recess = recessColumns(list);
  const columns = [
    { name: categories[0] },
    ...recess.map((c, i) => ({ ...c, period: i + 3 })),
    { name: categories[2] },
    { name: categories[3] },
  ];
  head.append(el('th', 'Day / Venue'));
  for (const col of columns) {
    const th = el('th', col.slots ? 'RECESS · ' + col.name : col.name.toUpperCase());
    if (col.slots)
      th.append(el('small', (col.times.size === 1 ? [...col.times][0] : 'Varies') + ' · pd ' + col.period));
    else th.className = 'safety-outer';
    th.hidden = hidden.has(col.name);
    head.append(th);
  }
  days.forEach((name, i) => {
    const row = body.insertRow();
    row.append(el('th', name.toUpperCase()));
    for (const col of columns) {
      const cell = row.insertCell();
      cell.hidden = hidden.has(col.name);
      const duties = col.slots
        ? [col.slots[i]].filter(Boolean)
        : list.filter((d) => d.category === col.name && d.days.includes(i));
      if (!duties.length) cell.className = 'unscheduled';
      for (const d of duties) {
        const item = el('div', null, 'safety-item');
        item.dataset.slot = slotKey(d.id, i);
        if (!col.slots) {
          const label = el('div', d.name);
          label.append(el('small', timeRange(d)));
          item.append(label);
        } else if (col.times.size > 1) item.append(el('small', timeRange(d)));
        slot(item, d, i);
        cell.append(item);
      }
    }
  });
  return { table, columns };
}

export function dutyNotes(list) {
  const notes = el('div', null, 'safety-notes');
  for (const category of categories) {
    const section = el('section');
    const items = list.filter((d) => d.category === category && d.description.trim());
    if (!items.length) continue;
    section.append(el('h3', category));
    for (const d of items) {
      const p = el('p');
      if (category !== 'Recess') p.append(el('strong', d.name + ' · '));
      p.append(d.description);
      section.append(p);
      if (category === 'Recess') break;
    }
    notes.append(section);
  }
  return notes;
}
