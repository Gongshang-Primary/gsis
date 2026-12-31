import { math } from './math.js';
import { imp, placedGroup } from './development.js';
import { schoolReport, pd, benchmark, demandExplanation } from './school-stats.js';
import { ftSubject, rowName, classRows } from './ip-policy.js';
import { shortName, teacherOrder } from './teacher-policy.js';
import { sheet } from './table.js';
import { excelExport } from './excel.js';
import { button, el, modal } from './ui.js';

export function loadBand(demand, actual, retainedPercent, extra = 0, cap = Infinity) {
  const overCap = actual > cap;
  if (demand == null) return { range: '', status: overCap ? 'Over cap' : '' };
  const target = benchmark(demand, retainedPercent, cap);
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
const format = (n) => String(+n.toFixed(4));

function showCalculation(r) {
  const { demand, planned, full, retained, cap, factors, custom, actual, pd, groupPeriods } = r;
  const m = modal('Load calculation · ' + r.name);
  const steps = el('dl', null, 'load-steps');
  const step = (label, value) => steps.append(el('dt', label), el('dd', value));
  function calculation(label, meaning, expression) {
    const value = el('dd');
    value.append(el('small', meaning, 'muted'));
    const formula = el('div');
    formula.innerHTML = math(expression);
    value.append(formula);
    steps.append(el('dt', label), value);
  }
  if (full) calculation('Demand', 'Planned weekly periods divided by eligible teachers.',
    planned + ' ÷ ' + full + ' = ' + format(demand));
  else step('Demand', 'No eligible teachers');
  const rates = [];
  for (const factor of factors) {
    const parts = [];
    if (!custom && factor.rate != null) {
      rates.push(format(100 - factor.rate) + '%');
      parts.push(factor.rate + '% offload');
    }
    if (factor.cap != null && factor.cap !== '') parts.push('cap ' + factor.cap);
    if (parts.length) step(factor.label, parts.join(' · '));
  }
  step(custom ? 'Manual offload' : 'Effective offload', format(100 - retained) + '%');
  if (rates.length > 1) calculation('Retained', 'Multiply the percentages left after each offload.',
    rates.join(' × ') + ' = ' + format(retained) + '%');
  else step('Retained', format(retained) + '%');
  if (Number.isFinite(cap)) step('Weekly cap', cap + ' periods including PD');
  if (demand != null) {
    const raw = benchmark(demand, retained);
    calculation('Target', 'Multiply demand by the retained percentage.' +
      (raw > cap ? ' The weekly cap reduces this to ' + cap + ' periods.' : ''),
      format(demand) + ' × ' + format(retained) + '% = ' + format(raw));
    step('Offloaded Range', r.range + ' inclusive. Round 90% down and 110% up, subject to the cap.');
  }
  calculation('PD', 'Professional development periods from groups and other enabled subjects.',
    format(groupPeriods) + ' + ' + format(pd - groupPeriods) + ' = ' + format(pd));
  calculation('TTb Occupancy', 'Form, other assignments, safety duties and PD, in periods.',
    [r.form, r.compared - r.form - r.duties, r.duties, pd].map(format).join(' + ') + ' = ' + format(actual));
  calculation('Compared periods', 'Subtract PD once from total occupancy.',
    format(actual) + ' − ' + format(pd) + ' = ' + format(r.compared));
  const reason = {
    'Over cap': 'Total occupancy exceeds the weekly cap.',
    'At load': retained === 0 ? 'Full offload applies.' : 'Compared periods fall within the range.',
    Underload: 'Compared periods fall below the range.',
    Overload: 'Compared periods exceed the range.',
  };
  m.add(el('strong', r.status + ' · ' + reason[r.status]), steps,
    el('small', 'Calculations use full precision before rounding the range.'));
  m.show();
}

function columnsFor(subjects) {
  return [
    { ...field('name', 'TTb Name', 'Teacher name used on the timetable.'), pin: true },
    {
      ...field(
        'status',
        'Load status',
        'Compare occupancy excluding PD with the inclusive Offloaded Range. Below is underload, within is at load and above is overload. At 100% offload show At load. A weekly cap on full occupancy takes priority.',
      ),
      render: (r) => {
        if (!r.status) return '';
        const pill = button(r.status, () => showCalculation(r), 'load-pill load-' + pills[r.status]);
        pill.title = 'Show calculation for ' + r.name;
        pill.setAttribute('aria-label', pill.title);
        pill.setAttribute('aria-haspopup', 'dialog');
        return pill;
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
      'Multiply schoolwide demand by the retained percentage and apply the weekly cap. Round 90% down and 110% up. Select the status to see the calculation.',
    ),
    field('compared', 'Compared periods', 'TTb Occupancy less PD. Includes Form and safety duties.'),
    field('offload', 'Offload %', 'Effective offload after all matched rules or a manual override.'),
    field('target', 'Target', 'Multiply schoolwide demand by the retained percentage and apply the weekly cap.'),
    field('form', 'Form periods', 'Sum of weekly Form periods assigned to this teacher.'),
    field(
      'teaching',
      'Teaching periods',
      'Sum of assigned periods marked Teaching Subj in Subject Specifics, excluding Form and PD.',
    ),
    field('duties', 'Duties', 'One period for each assigned occurrence in Safety Duties.'),
    field('pd', 'PD', 'Professional development periods from enabled subjects and distinct eligible PLT or IMP groups. Each group counts once.'),
    field('specialist', 'Specialist subject', 'Specialist subjects selected manually in HR › Teachers.'),
    field(
      'periods',
      'Specialist periods',
      'Assigned weekly periods for each selected specialist subject, in the same order.',
    ),
    field(
      'average',
      'Specialist average',
      'Divide specialist periods by assigned specialist teachers for each subject. Count each manually tagged teacher with matching periods once, including FAJT. No offload applied.',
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
  ];
}

export function teacherReport(plan) {
  const { staff, demand, planned, full } = schoolReport(plan);
  const subjects = [...plan.subjects].sort((a, b) => Number(form(b)) - Number(form(a)));
  const source = new Map([...classRows(plan), ...(plan.ip?.rows || [])].map((r) => [r.id, r]));
  const assignedGroups = new Map(staff.map(p => [p.t.id, p.teams]));
  const bySubject = new Map(subjects.map(s => [s.id, s]));
  const codes = new Map(staff.map((p) => [p.t.id, new Map()]));
  for (const a of plan.ip?.assignments || []) {
    const map = codes.get(a.teacherId),
      row = source.get(a.rowId);
    const subject = bySubject.get(a.subjectId);
    if (!map || !row || !subject || placedGroup(assignedGroups.get(a.teacherId), subject, row)) continue;
    if (!map.has(a.subjectId)) map.set(a.subjectId, []);
    map.get(a.subjectId).push(rowName(plan, row));
  }
  const hasImp = subjects.some(imp);
  const order = teacherOrder(plan);
  const rows = staff
    .sort((a, b) => order(a.t, b.t))
    .map((p) => {
      const { t } = p;
      const { teams, pd: extra, occupancy: actual } = p;
      const target = benchmark(demand, p.retainedPercent, p.cap);
      const assignments = codes.get(t.id);
      let teaching = 0;
      for (const s of subjects) {
        if (pd(s)) {
          assignments.set(s.id, [...(assignments.get(s.id) || []), ...teams.filter(g => !hasImp || !g.imp).map(g => g.name)]);
          continue;
        }
        if (imp(s)) {
          const labels = [...(assignments.get(s.id) || []), ...teams.filter(g => g.imp).map(g => g.name)];
          assignments.set(s.id, [...new Set(labels)]);
        }
        const n = p.periods.get(s.id) || 0;
        if (!form(s) && !plan.specifics?.[s.id]?.staffDevt && plan.specifics?.[s.id]?.teaching !== false) teaching += n;
      }
      return {
        id: t.id,
        name: t.ttbName,
        actual,
        compared: actual - extra,
        offload: +format(100 - p.retainedPercent),
        retained: p.retainedPercent,
        target: target == null ? '' : +target.toFixed(2),
        demand, planned, full, cap: p.cap, factors: p.factors, custom: p.customOffload,
        ...loadBand(demand, actual, p.retainedPercent, extra, p.cap),
        form: p.form,
        teaching,
        duties: p.duties,
        pd: extra,
        groupPeriods: p.groupPeriods,
        specialist: p.specialists.map((x) => x.label).join('\n'),
        periods: p.specialists.map((x) => x.periods).join('\n'),
        average: p.specialists.map((x) => x.average).join('\n'),
        codes: assignments,
      };
    });
  return { rows, columns: columnsFor(subjects), planned, full, demand };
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
    const { rows, columns, planned, full, demand } = teacherReport(plan);
    table = sheet(grid, { key: ['teacherLoad', ctx.user.email, plan.id].join(':'), rows, columns });
    bar.replaceChildren(
      button('Compact', () => table.compact()),
      button('Columns', (e) => table.columnsMenu(e.currentTarget)),
      excelExport({ name: 'Teacher Ttb Load', rows, columns, sheet: table }),
      demandExplanation(planned, full, demand),
      el('span', 'Select a status to see the calculation.'),
    );
  }
  update();
  return { update, destroy: () => table.destroy() };
}
