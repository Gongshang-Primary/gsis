import { schoolReport, pd } from './school-stats.js';
import { ftSubject, rowName, classRows } from './ip-policy.js';
import { ids, shortName, teacherOrder } from './teacher-policy.js';
import { sheet } from './table.js';
import { excelButtons } from './excel.js';
import { button, el } from './ui.js';

export function loadBand(demand, actual, retainedPercent) {
  if (demand == null) return { range: '', status: '' };
  const target = actual + (retainedPercent * (demand - actual)) / 100;
  // Avoid expanding exact integer limits through floating point noise.
  const low = Math.floor((target * 9) / 10 + 1e-9);
  const high = Math.ceil((target * 11) / 10 - 1e-9);
  return {
    range: low + ' – ' + high,
    status: actual < low ? 'Underload' : actual > high ? 'Overload' : 'At load',
  };
}

const form = (s) => ftSubject(s) || shortName(s).toUpperCase() === 'FORM';
const field = (key, label, tooltip) => ({ key, label, tooltip, value: (r) => r[key], excel: (r) => r[key] });
const pills = { 'At load': 'normal', Overload: 'high', Underload: 'low' };
function columnsFor(subjects) {
  return [
    {
      ...field(
        'name',
        'TTb Name',
        'Compare occupancy with the inclusive Offloaded Range. Below is underload, within is at load and above is overload. Without offload the target is schoolwide demand.',
      ),
      pin: true,
      render: (r) => {
        const name = el('span', r.name);
        if (r.status) name.append(el('span', r.status, 'load-pill load-' + pills[r.status]));
        return name;
      },
    },
    field(
      'actual',
      'TTb Occupancy',
      'All assigned IP periods including Form and other non teaching periods, plus Safety Duties and PLT PD. Each shared TG counts once.',
    ),
    field(
      'range',
      'Offloaded Range',
      'Target = (1 − OF) × (D − A) + A. OF is the stacked appointment, group and employment offload, up to 100%. D is School Stats assigned periods excluding PD ÷ full time Deploy teachers. A is TTb Occupancy. Round 90% down and 110% up. Blank when demand is unavailable.',
    ),
    field('form', 'Form periods', 'Sum of weekly Form periods assigned to this teacher.'),
    field(
      'teaching',
      'Teaching periods',
      'Sum of assigned periods marked Teaching Subj in Subject Specifics, excluding Form and PD.',
    ),
    field('duties', 'Duties', 'One period for each assigned occurrence in Safety Duties.'),
    field('pd', 'PD', 'Distinct assigned PLTs × PD periods per week in Program settings.'),
    field('specialist', 'Specialist subject', 'Specialist subjects selected manually in HR › Teachers.'),
    field(
      'periods',
      'Specialist periods',
      'Assigned weekly periods for each selected specialist subject, in the same order.',
    ),
    field(
      'average',
      'Specialist average',
      'School Stats specialist periods ÷ assigned specialist teachers for each subject. Excludes supplementary FAJT and applies no offload.',
    ),
    ...subjects.map((s) => ({
      key: 'subject-' + s.id,
      label: pd(s) ? shortName(s) + ' (PLTs)' : shortName(s),
      heading: shortName(s),
      tooltip: pd(s)
        ? 'PLTs counted for PD, once per team.'
        : 'Assigned class and TG codes for ' + (s.name || shortName(s)) + ', one per line.',
      value: (r) => r.codes.get(s.id)?.join('\n') || '',
    })),
  ];
}

export function teacherReport(plan) {
  const { staff, demand, specialistAverages } = schoolReport(plan);
  const subjects = [...plan.subjects].sort((a, b) => Number(form(b)) - Number(form(a)));
  const source = new Map([...classRows(plan), ...(plan.ip?.rows || [])].map((r) => [r.id, r]));
  const codes = new Map(staff.map((p) => [p.t.id, new Map()]));
  for (const a of plan.ip?.assignments || []) {
    const map = codes.get(a.teacherId),
      row = source.get(a.rowId);
    if (!map || !row) continue;
    if (!map.has(a.subjectId)) map.set(a.subjectId, []);
    map.get(a.subjectId).push(rowName(plan, row));
  }
  const order = teacherOrder(plan);
  const rows = staff
    .sort((a, b) => order(a.t, b.t))
    .map((p) => {
      const { t } = p;
      const teams = (plan.plts || [])
        .filter((g) => Object.values(plan.placements?.plts?.[g.id] || {}).some((m) => m.includes(t.id)))
        .map((g) => g.name);
      const assignments = codes.get(t.id);
      const extra = teams.length * (plan.pdPeriods ?? 2);
      const actual = p.actual + extra;
      let teaching = 0;
      for (const s of subjects) {
        if (pd(s)) {
          assignments.set(s.id, teams);
          continue;
        }
        const n = p.periods.get(s.id) || 0;
        if (!form(s) && plan.specifics?.[s.id]?.teaching !== false) teaching += n;
      }
      const selected = ids(t.subjectIds);
      const tags = subjects.filter((s) => specialistAverages.has(s.id) && selected.includes(s.id));
      return {
        id: t.id,
        name: t.ttbName,
        actual,
        ...loadBand(demand, actual, p.retainedPercent),
        form: p.form,
        teaching,
        duties: p.duties,
        pd: extra,
        specialist: tags.map(shortName).join('\n'),
        periods: tags.map((s) => p.periods.get(s.id) || 0).join('\n'),
        average: tags
          .map((s) => (specialistAverages.get(s.id) === '' ? 'N/A' : specialistAverages.get(s.id)))
          .join('\n'),
        codes: assignments,
      };
    });
  return { rows, columns: columnsFor(subjects) };
}

export function teacherLoad(root, ctx) {
  const board = el('div', null, 'teacher-load'),
    bar = el('div', null, 'toolbar'),
    grid = el('div');
  root.append(board);
  board.append(bar, grid);
  let table, version;
  function update() {
    const plan = ctx.plan,
      key = plan.id + ':' + plan.revision;
    if (version === key) return;
    version = key;
    table?.destroy();
    const { rows, columns } = teacherReport(plan);
    table = sheet(grid, { key: ['teacherLoad', ctx.user.email, plan.id].join(':'), rows, columns });
    bar.replaceChildren(
      button('Compact', () => table.compact()),
      button('Columns', (e) => table.columnsMenu(e.currentTarget)),
      excelButtons({ name: 'Teacher Ttb Load', rows, columns, sheet: table }),
    );
  }
  update();
  return { update, destroy: () => table.destroy() };
}
