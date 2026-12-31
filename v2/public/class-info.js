import { classRows, rowName } from './ip-policy.js';
import { button, el, formClassLabel } from './ui.js';
import { installTableScroll, sheet } from './table.js';
import { excelExport } from './excel.js';

export function levelRows(plan) {
  const levels = new Map(Array.from({ length: 6 }, (_, i) => ['P' + (i + 1), []]));
  const saved = new Map((plan.ip?.rows ?? []).map((r) => [r.id, r]));
  const sources = new Map(plan.classes.map((c) => [c.id, c]));
  const subjects = new Map(plan.subjects.map((s) => [s.id, s.short || s.name]));
  const classes = new Map();
  // The source sheet's saved order also governs the class list under each TG.
  for (const c of classRows(plan)) {
    const name = rowName(plan, saved.get(c.id) ?? c);
    classes.set(c.id, name);
    const source = sources.get(c.classId);
    levels
      .get(c.level)
      .push({ id: c.id, type: 'Form class', name, detail: source.name, source, level: c.level });
  }
  const groups = [...saved.values()]
    .filter((r) => !r.classId)
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  for (const tg of groups) {
    const scope = tg.levels ?? [tg.level];
    const keys = new Set(tg.classKeys ?? tg.classIds.map((id) => tg.level + ':' + id));
    const subjectIds = tg.subjectId ? [tg.subjectId] : Object.keys(tg.teachers);
    const detail = subjectIds
      .map((id) => subjects.get(id))
      .filter(Boolean)
      .join(', ');
    const coverage =
      (tg.allClasses ?? !keys.size)
        ? (scope.length === 1 ? 'Whole level' : 'Whole levels') + ' · ' + scope.join(', ')
        : [...classes]
            .filter(([key]) => keys.has(key))
            .map(([, name]) => name)
            .join(', ');
    for (const level of scope)
      levels.get(level).push({ id: tg.id, type: 'Teaching group', name: tg.name, detail, coverage });
  }
  return levels;
}

const columns = [
  { key: 'type', label: 'Type', value: (r) => r.type },
  {
    key: 'name',
    label: 'Class / TG',
    pin: true,
    value: (r) => r.name,
    render: (r) => (r.source ? formClassLabel(r.name, r.source, r.level) : el('span', r.name)),
  },
  {
    key: 'detail',
    label: 'Name / Subject',
    value: (r) => [r.detail, r.coverage].filter(Boolean).join('\n'),
    render(r) {
      const box = el('div', r.detail);
      if (r.coverage) box.append(el('small', r.coverage));
      return box;
    },
  },
];

export function classInfo(root, ctx) {
  const board = el('div', null, 'level-sheets');
  const levels = el('div', null, 'level-track');
  board.append(levels);
  root.append(board);
  // All six levels pan together. Keep a single control above the level toolbars.
  const scroll = installTableScroll(board, levels);
  let revision,
    tables = [];
  function clearLevels() {
    for (const table of tables) table.destroy();
    tables = [];
    levels.replaceChildren();
  }
  function update() {
    const plan = ctx.plan;
    if (revision === plan.revision) return;
    revision = plan.revision;
    const left = board.scrollLeft,
      top = board.scrollTop;
    clearLevels();
    for (const [level, rows] of levelRows(plan)) {
      const panel = el('section'),
        toolbar = el('div', null, 'toolbar'),
        grid = el('div');
      panel.setAttribute('aria-label', level);
      toolbar.append(el('h2', level));
      panel.append(toolbar, grid);
      levels.append(panel);
      const table = sheet(grid, {
        key: ['classInfo', ctx.user.email, plan.id, level].join(':'),
        columns,
        rows,
      });
      tables.push(table);
      toolbar.append(
        button('Columns', (e) => table.columnsMenu(e.currentTarget)),
        excelExport({
          name: level + ' Classes & TGs',
          rows,
          columns,
          sheet: table,
        }),
      );
    }
    board.scrollLeft = left;
    board.scrollTop = top;
    scroll.refresh();
  }
  update();
  return { update, destroy() { scroll.destroy(); clearLevels(); } };
}
