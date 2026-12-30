import { button, el, modal } from './ui.js';
import { sheet } from './table.js';
import { excelExport } from './excel.js';
import { classRows, rowName, tgLoad, allowed } from './ip-policy.js';
import { exclusionStatus } from './exclusions.js';
import { days, dutyConflicts, slotKey, timeRange } from './safety-policy.js';
import { splitRows, mismatch } from './split-policy.js';
import { pd, schoolReport, benchmark } from './school-stats.js';
import { loadBand } from './teacher-load.js';

// A staffed TG can overlap class provision. It does not fill the class cell.
function staffedScopes(plan, rows) {
  const scopes = new Set();
  for (const { rowId, subjectId } of plan.ip?.assignments || []) {
    const group = rows.get(rowId);
    if (!group || group.classId) continue;
    const keys = group.allClasses
      ? (group.levels ?? [group.level])
      : (group.classKeys ?? (group.classIds || []).map((id) => group.level + ':' + id));
    for (const key of keys) scopes.add(key + ':' + subjectId);
  }
  return scopes;
}

export function issues(plan) {
  const result = [];
  function add(page, label, blocking = false) {
    result.push({ page, label, blocking });
  }
  const names = new Map(plan.teachers.map((t) => [t.id, t.ttbName]));
  const conflicts = dutyConflicts(plan.safety);
  let openSafety = 0,
    openClasses = 0,
    openGroups = 0;
  for (const slot of plan.safety) {
    const open = [];
    for (const day of slot.days) {
      const teacher = slot.teachers[day];
      const weekday = days[day] ?? day;
      if (!teacher) open.push(weekday);
      if (conflicts.has(slotKey(slot.id, day)))
        add(
          'Safety Duties',
          names.get(teacher) +
            ' · overlapping duty on ' +
            weekday +
            ' · ' +
            slot.name +
            ' ' +
            timeRange(slot),
          true,
        );
    }
    openSafety += open.length;
    if (open.length)
      add('Safety Duties', slot.name + ' ' + timeRange(slot) + ' · unfilled on ' + open.join(', '));
  }
  for (const row of plan.exclusions || []) {
    const warning = exclusionStatus(row, plan);
    if (warning) add('Exclusions', names.get(row.teacherId) + ' · ' + warning);
  }
  const report = schoolReport(plan);
  if (!report.full) add('Teachers', 'No eligible full time teachers. Schoolwide demand is unavailable.');
  for (const name of report.specialistGaps || [])
    add('Teachers', name + ' · no manually tagged specialist has a matching assignment.');
  const allocated = new Set((plan.ip?.assignments || []).map((a) => a.rowId + ':' + a.subjectId));
  // Use projected assignments including automatic PAL. Blank loads are unknown, not zero.
  const rows = new Map(classRows(plan).map((r) => [r.id, r]));
  for (const row of plan.ip?.rows || []) rows.set(row.id, row);
  const shared = new Map();
  const staffed = staffedScopes(plan, rows);
  for (const row of rows.values()) {
    const name = rowName(plan, row);
    if (row.venueId && row.classId) {
      if (!shared.has(row.venueId)) shared.set(row.venueId, []);
      shared.get(row.venueId).push(name);
    }
    if (row.weeklyPeriods)
      add(
        'IP',
        name +
          ' · existing manual load of ' +
          row.weeklyPeriods +
          ' periods. Edit the TG to use Subject Load.',
      );
    const vacant = [],
      review = [],
      missing = [];
    for (const subject of plan.subjects) {
      if (pd(subject)) continue;
      const assigned = allocated.has(row.id + ':' + subject.id);
      if (!assigned && (row.classId ? !allowed(plan, row, subject) : row.subjectId !== subject.id)) continue;
      const load =
        row.weeklyPeriods || tgLoad(plan, row.levels ?? [row.level], subject.id, row.referenceLevel);
      const label = subject.short || subject.name;
      if (assigned && (load === '' || load == null)) missing.push(label);
      if (!assigned && !plan.specifics?.[subject.id]?.staffDevt && Number(load) > 0) {
        vacant.push(label + ' (' + load + ')');
        if (row.classId) {
          openClasses += Number(load);
          if (staffed.has(row.id + ':' + subject.id) || staffed.has(row.level + ':' + subject.id))
            review.push(label);
        } else openGroups += Number(load);
      }
    }
    if (vacant.length) {
      const note = review.length
        ? '. Staffed TGs include this class for ' + review.join(', ') + '. Review separate class provision.'
        : '';
      add(
        'IP',
        name +
          (row.classId ? ' · unfilled class cells for ' : ' · unfilled TG for ') +
          vacant.join(', ') +
          note,
      );
    }
    if (missing.length)
      add(
        'Subject Load',
        name + ' · no weekly load for assigned ' + missing.join(', ') + '. Totals exclude these periods.',
      );
  }
  const uncovered = report.planned - report.actual;
  if (uncovered > 0) {
    const detail =
      openClasses + openGroups + openSafety === uncovered
        ? ' · classes ' + openClasses + ' · TGs ' + openGroups + ' · safety ' + openSafety
        : ' · Review IP and Safety Duties';
    add('School Stats', uncovered + ' uncovered weekly periods' + detail + '. PD and Staff Devt excluded.');
  }
  for (const [id, list] of shared)
    if (list.length > 1)
      add(
        'IP',
        (plan.venues.find((v) => v.id === id)?.unit || 'Venue') +
          ' · shared by form classes ' +
          list.join(', '),
      );
  for (const row of splitRows(plan)) {
    for (const weekly of row.enabled ? [true, false] : [true]) {
      const warning = mismatch(row, weekly);
      if (warning)
        add('Fortnight Split', row.label + (weekly ? ' weekly' : ' fortnightly') + ' · ' + warning);
    }
  }
  for (const p of report.staff) {
    const { status, range } = loadBand(
      report.demand,
      p.occupancy,
      p.retainedPercent,
      p.pd + p.staffDevt,
      p.cap,
    );
    if (!status || status === 'At load') continue;
    const comparison =
      status === 'Over cap'
        ? p.occupancy + ' periods, cap ' + p.cap
        : p.occupancy - (p.pd + p.staffDevt) + ' excluding PD and Staff Devt, range ' + range +
          ' · Demand ' + +report.demand.toFixed(4) + ' × ' + +p.retainedPercent.toFixed(4) +
          '% retained, target ' + benchmark(report.demand, p.retainedPercent, p.cap).toFixed(2) +
          (Number.isFinite(p.cap) ? ' (cap ' + p.cap + ')' : '');
    add('Teacher Ttb Load', p.t.ttbName + ' · ' + status + ' · ' + comparison);
  }
  return result.sort((a, b) => Number(b.blocking) - Number(a.blocking));
}

export const isPublished = (plan, published) =>
  plan.id === published?.id && plan.revision === published.revision;

export function publishPlan(ctx, plan, reviewing = false) {
  if (ctx.user.role === 'user') return;
  const m = modal('Publish · ' + plan.name);
  m.add(el('p', 'Publish this saved revision immediately to connected modules? Plan dates are informational. Unsaved edits are excluded.'));
  const checks = issues(plan);
  const blocked = checks.filter((r) => r.blocking).length;
  m.add(el('strong', blocked + ' blockers · ' + (checks.length - blocked) + ' warnings'));
  if (checks.length) {
    m.add(el('p', blocked ? 'Resolve overlapping safety duties before publication.' : 'Warnings allow publication.'));
    if (!reviewing) {
      m.add(button('Review checks', () => {
        m.close();
        if (ctx.selected !== plan.id) ctx.load(plan.id);
        ctx.go('Checks');
      }));
    }
  }
  if (!blocked) {
    m.submit('Publish', async () => {
      await ctx.mutate('publish', { id: plan.id, revision: plan.revision });
      ctx.status('Snapshot published');
    });
  }
  m.show();
}

export function checks(root, ctx) {
  const summary = el('div', null, 'toolbar teacher-load');
  summary.setAttribute('role', 'status');
  const bar = el('div', null, 'toolbar'),
    grid = el('div');
  const publish = button('Publish', () => publishPlan(ctx, ctx.plan, true), 'primary');
  root.append(summary, bar, grid);
  let key, table;
  function update() {
    const plan = ctx.plan;
    publish.disabled = !ctx.online || isPublished(plan, ctx.state.published);
    const nextKey = plan.id + ':' + plan.revision;
    if (nextKey === key) return;
    key = nextKey;
    table?.destroy();
    const rows = issues(plan).map((r, id) => ({
      ...r,
      id,
      status: r.blocking ? 'Blocks publication' : 'Warning',
    }));
    const blocked = rows.filter((r) => r.blocking).length;
    summary.replaceChildren(
      el(
        'strong',
        blocked ? blocked + ' duty slots block publication' : 'No publication blockers',
        'load-pill ' + (blocked ? 'load-high' : 'load-normal'),
      ),
      el(
        'span',
        rows.length -
          blocked +
          ' warnings · ' +
          (blocked ? 'Resolve overlapping duties before publishing.' : 'You can publish with warnings.') +
          ' Checks use saved data.',
      ),
    );
    bar.replaceChildren();
    if (ctx.user.role !== 'user') bar.append(publish);
    grid.replaceChildren();
    if (!rows.length) return;
    const columns = [
      {
        key: 'status',
        label: 'Status',
        value: (r) => r.status,
        render: (r) => {
          const wrap = el('span', null, 'teacher-load');
          wrap.append(el('span', r.status, 'load-pill ' + (r.blocking ? 'load-high' : 'load-low')));
          return wrap;
        },
      },
      {
        key: 'page',
        label: 'Open page',
        value: (r) => r.page,
        render: (r) => button(r.page, () => ctx.go(r.page)),
      },
      { key: 'label', label: 'Check', value: (r) => r.label },
    ];
    table = sheet(grid, { key: ['checks', ctx.user.email, plan.id].join(':'), rows, columns });
    bar.append(
      button('Compact', () => table.compact()),
      button('Columns', (e) => table.columnsMenu(e.currentTarget)),
      excelExport({ name: 'Checks', rows, columns, sheet: table }),
    );
  }
  update();
  return { update, destroy: () => table?.destroy() };
}
