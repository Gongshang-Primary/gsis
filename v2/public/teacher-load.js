import { schoolReport, pd, benchmark } from './school-stats.js';
import { ftSubject, rowName, classRows } from './ip-policy.js';
import { shortName, teacherOrder } from './teacher-policy.js';
import { sheet } from './table.js';
import { excelExport } from './excel.js';
import { button, el } from './ui.js';

export function loadBand(demand, actual, retainedPercent, extra = 0, cap = Infinity) {
  const overCap = actual > cap;
  if (demand == null) return { range: '', status: overCap ? 'Over cap' : '' };
  const target = benchmark(demand, actual, retainedPercent, cap);
  const comparable = actual - extra;
  // Avoid expanding exact integer limits through floating point noise.
  const low = Math.floor((target * 9) / 10 + 1e-9);
  const high = Math.min(cap, Math.ceil((target * 11) / 10 - 1e-9));
  return {
    range: low + ' – ' + high,
    status: overCap
      ? 'Over cap'
      : retainedPercent === 0
        ? 'At load'
        : comparable < low
          ? 'Underload'
          : comparable > high
            ? 'Overload'
            : 'At load',
  };
}

const form = (s) => ftSubject(s) || shortName(s).toUpperCase() === 'FORM';
const field = (key, label, tooltip) => ({ key, label, tooltip, value: (r) => r[key], excel: (r) => r[key] });
const pills = { 'At load': 'normal', Overload: 'high', 'Over cap': 'high', Underload: 'low' };
function columnsFor(subjects, showDevt) {
  return [
    {
      ...field(
        'name',
        'TTb Name',
        'Compare occupancy excluding PD and Staff Devt with the inclusive Offloaded Range. Below is underload, within is at load and above is overload. At 100% offload show At load. A weekly cap on full occupancy takes priority.',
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
      'All assigned IP periods including Form and other non teaching periods, plus Safety Duties and PLT or IMP periods. Each shared TG counts once.',
    ),
    field(
      'range',
      'Offloaded Range',
      'Target = (1 − OF) × (D − A) + A. OF combines retained fractions from role, group, employment and subject rules, unless overridden. D is planned periods excluding PD and Staff Devt ÷ eligible Deploy headcount (4/5 counts once). A includes PD and Staff Devt. Apply the lowest weekly cap. Round 90% down and 110% up. Blank when demand is unavailable.',
    ),
    field('form', 'Form periods', 'Sum of weekly Form periods assigned to this teacher.'),
    field(
      'teaching',
      'Teaching periods',
      'Sum of assigned periods marked Teaching Subj in Subject Specifics, excluding Form, PD and Staff Devt.',
    ),
    field('duties', 'Duties', 'One period for each assigned occurrence in Safety Duties.'),
    field('pd', 'PD', 'Distinct assigned PLT and IMP groups × PD periods per week in Program settings.'),
    field('specialist', 'Specialist subject', 'Specialist subjects selected manually in HR › Teachers.'),
    field(
      'periods',
      'Specialist periods',
      'Assigned weekly periods for each selected specialist subject, in the same order.',
    ),
    field(
      'average',
      'Specialist average',
      'School Stats specialist periods ÷ assigned specialist teachers for each subject. Count each manually tagged teacher with matching periods once, including FAJT. No offload applied.',
    ),
    ...subjects.map((s) => ({
      key: 'subject-' + s.id,
      label: pd(s) ? shortName(s) + ' (PLT / IMP)' : shortName(s),
      heading: shortName(s),
      tooltip: pd(s)
        ? 'PLT and IMP groups counted for PD, once per distinct group.'
        : 'Assigned class and TG codes for ' + (s.name || shortName(s)) + ', one per line.',
      value: (r) => r.codes.get(s.id)?.join('\n') || '',
    })),
    ...(showDevt
      ? [field('staffDevt', 'Staff Devt', 'Assigned Staff Devt periods included in occupancy and weekly caps, excluded from teaching and demand.')]
      : []),
  ];
}

export function teacherReport(plan) {
  const { staff, demand } = schoolReport(plan);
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
      const { teams, pd: extra, occupancy: actual } = p;
      const assignments = codes.get(t.id);
      let teaching = 0;
      for (const s of subjects) {
        if (pd(s)) {
          assignments.set(s.id, teams);
          continue;
        }
        const n = p.periods.get(s.id) || 0;
        if (!form(s) && plan.specifics?.[s.id]?.teaching !== false) teaching += n;
      }
      return {
        id: t.id,
        name: t.ttbName,
        actual,
        ...loadBand(demand, actual, p.retainedPercent, extra + p.staffDevt, p.cap),
        form: p.form,
        teaching,
        duties: p.duties,
        pd: extra,
        staffDevt: p.staffDevt,
        specialist: p.specialists.map((x) => x.label).join('\n'),
        periods: p.specialists.map((x) => x.periods).join('\n'),
        average: p.specialists.map((x) => x.average).join('\n'),
        codes: assignments,
      };
    });
  const showDevt = subjects.some((s) => !pd(s) && plan.specifics?.[s.id]?.staffDevt);
  return { rows, columns: columnsFor(subjects, showDevt) };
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
      excelExport({ name: 'Teacher Ttb Load', rows, columns, sheet: table }),
    );
  }
  update();
  return { update, destroy: () => table.destroy() };
}
