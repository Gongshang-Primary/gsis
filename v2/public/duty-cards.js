import { button, el } from './ui.js';
import { sheet } from './table.js';
import { excelButtons } from './excel.js';
import { dutyTotals } from './safety-policy.js';

export function cardRows({ safety, teachers }) {
  const names = new Map(teachers.map((t) => [t.id, t.ttbName]));
  const byDuty = new Map();
  for (const slot of safety) {
    const duty = slot.category === 'Recess' ? 'RECESS' : slot.name;
    if (!byDuty.has(duty)) byDuty.set(duty, []);
    byDuty.get(duty).push(slot);
  }
  function counts(slots) {
    return [...dutyTotals(slots)]
      .map(([id, total]) => ({ id, teacher: names.get(id) || '(blank)', total }))
      .sort((a, b) => a.teacher.localeCompare(b.teacher, 'en', { numeric: true, sensitivity: 'base' }));
  }
  const duties = [...byDuty].map(([duty, slots], id) => ({
    id,
    duty,
    staff: counts(slots)
      .map((r) => r.teacher + ' × ' + r.total)
      .join('\n'),
  }));
  const totals = counts(safety).map((row, i) => ({ ...row, no: i + 1 }));
  return { duties, totals };
}

export function dutyCards(root, ctx) {
  const board = el('div', null, 'duty-cards');
  root.append(board);
  const tables = [];
  let revision;
  function destroy() {
    for (const table of tables) table.destroy();
    tables.length = 0;
    board.replaceChildren();
  }
  function panel(name, rows, columns) {
    const section = el('section'),
      toolbar = el('div', null, 'toolbar'),
      grid = el('div');
    section.setAttribute('aria-label', name);
    toolbar.append(el('h2', name));
    section.append(toolbar, grid);
    board.append(section);
    const table = sheet(grid, {
      key: ['dutyCards', ctx.user.email, ctx.plan.id, name].join(':'),
      rows,
      columns,
    });
    tables.push(table);
    toolbar.append(
      button('Columns', (e) => table.columnsMenu(e.currentTarget)),
      excelButtons({ name, rows, columns, sheet: table }),
    );
  }
  function update() {
    const plan = ctx.plan;
    if (revision === plan.revision) return;
    revision = plan.revision;
    destroy();
    const { duties, totals } = cardRows(plan);
    panel('By duty', duties, [
      { key: 'duty', label: 'Duty', value: (r) => r.duty },
      { key: 'staff', label: 'Teachers / Count', value: (r) => r.staff },
    ]);
    panel('By teacher', totals, [
      { key: 'no', label: 'No.', value: (r) => r.no, excel: (r) => r.no },
      { key: 'teacher', label: 'Teacher', value: (r) => r.teacher },
      { key: 'total', label: 'Total duties', value: (r) => r.total, excel: (r) => r.total },
    ]);
  }
  update();
  return { update, destroy };
}
