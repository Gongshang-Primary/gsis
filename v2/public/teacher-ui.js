import { effectiveOffload } from './offloads.js';
import { schoolReport } from './school-stats.js';
import { el } from './ui.js';
import {
  teacherCatalog,
  rolesOf,
  roleLabel,
  teacherName,
  teacherErrors,
  teacherFields,
  shortName,
  ids,
  normal,
  statuses,
  emptyTeacher,
} from './teacher-policy.js';

const tooltip =
  'Deploy: active and available for lesson assignments in this Plan. Active: current staff without lesson deployment. Both count as active in Contacts. Inactive: historical record only.';
const multiple = ['employmentIds', 'subjectIds'];
const list = (catalog, key) => (key === 'employmentIds' ? catalog.employment : catalog.subjects);
const display = (items, value) =>
  items
    .filter((item) => ids(value).includes(item.id))
    .map(shortName)
    .join('; ');
const choice = (label, options) => {
  const input = el('select');
  input.setAttribute('aria-label', label);
  for (const [text, key] of options) input.add(new Option(text, key));
  return input;
};

function pickerHeader(menu, label) {
  const bar = el('div', null, 'teacher-picker-header');
  const done = el('button', 'Done');
  done.type = 'button';
  done.popoverTargetElement = menu;
  done.popoverTargetAction = 'hide';
  const heading = el('strong');
  bar.append(heading, done);
  menu.prepend(bar);
  // The stored row order is independent of the sorted and filtered teacher list.
  return (row) => {
    const name = row?.ttbName || row?.basicName || 'New teacher';
    heading.textContent = label.replace(/ for row [0-9]+$/, '') + ' · ' + name;
  };
}

function picker(box, items, label) {
  const trigger = el('button');
  trigger.type = 'button';
  trigger.setAttribute('aria-label', label);
  const menu = el('div', null, 'teacher-choices');
  menu.popover = 'auto';
  trigger.popoverTargetElement = menu;
  const showName = pickerHeader(menu, label);
  let current;
  menu.addEventListener('beforetoggle', (event) => {
    if (event.newState === 'open') showName(current);
  });
  if (!items.length) menu.append(el('span', 'No choices configured'));
  for (const item of items) {
    const line = el('label'),
      check = el('input');
    check.type = 'checkbox';
    check.value = item.id;
    line.append(check, ' ' + shortName(item));
    line.title = item.name;
    menu.append(line);
  }
  box.append(trigger, menu);
  box.read = () => Array.from(menu.querySelectorAll(':checked'), (item) => item.value).join(',');
  box.sync = (value, disabled, row) => {
    current = row;
    trigger.disabled = disabled;
    if (disabled && menu.matches(':popover-open')) menu.hidePopover();
    trigger.textContent = (display(items, value) || 'Choose') + ' ▾';
    const keys = ids(value);
    for (const check of menu.querySelectorAll('input')) {
      check.disabled = disabled;
      check.checked = keys.includes(check.value);
    }
  };
}

function appointmentPicker(box, items, label) {
  const trigger = el('button');
  trigger.type = 'button';
  trigger.setAttribute('aria-label', label);
  const menu = el('div', null, 'teacher-choices');
  menu.popover = 'auto';
  trigger.popoverTargetElement = menu;
  box.append(trigger, menu);
  const fields = [];
  const showName = pickerHeader(menu, label);
  let current;
  menu.addEventListener('beforetoggle', (e) => {
    if (e.newState !== 'open') return;
    showName(current);
    if (menu.childElementCount > 1) return;
    if (!items.length) menu.append(el('span', 'No appointments configured'));
    for (const item of items) {
      const line = el('div', null, 'teacher-role');
      const select = el('input'),
        acting = el('input');
      select.type = acting.type = 'checkbox';
      const title = el('label');
      title.append(select, ' ' + shortName(item));
      title.title = item.name;
      const flag = el('label');
      flag.append(acting, ' Ag.');
      acting.setAttribute('role', 'switch');
      acting.setAttribute('aria-label', 'Ag. ' + shortName(item));
      line.append(title, flag);
      menu.append(line);
      fields.push({ id: item.id, select, acting });
    }
    box.sync(null, false, current);
  });
  box.readRoles = () => {
    const chosen = fields.filter((f) => f.select.checked);
    return {
      appointmentId: chosen.map((f) => f.id).join(','),
      acting: false,
      actingIds: chosen
        .filter((f) => f.acting.checked)
        .map((f) => f.id)
        .join(','),
    };
  };
  box.sync = (value, disabled, row) => {
    current = row;
    trigger.disabled = disabled;
    if (disabled && menu.matches(':popover-open')) menu.hidePopover();
    trigger.textContent = (roleLabel(row, items) || 'Choose') + ' ▾';
    const { all, acting } = rolesOf(row);
    for (const f of fields) {
      f.select.checked = all.includes(f.id);
      f.select.disabled = disabled;
      f.acting.disabled = disabled || !f.select.checked;
      f.acting.checked = acting.includes(f.id);
    }
  };
}
function teacherEditor(box, key, suffix, catalog, rate) {
  const label = teacherFields[key] + suffix;
  if (multiple.includes(key)) return picker(box, list(catalog, key), label);
  if (key === 'appointmentId') return appointmentPicker(box, catalog.appointments, label);
  if (key === 'manualOffload') {
    const input = el('input'),
      tag = el('small');
    input.inputMode = 'decimal';
    input.setAttribute('aria-label', label);
    box.append(input, tag);
    box.read = () => input.value.trim();
    box.sync = (v, disabled, row) => {
      const custom = v !== 'auto' && v !== '';
      const text = v === 'auto' ? String(rate(row)) : v;
      if (input.value !== text) input.value = text;
      input.disabled = disabled;
      input.title = 'Calculated ' + rate(row) + '%. Enter a percentage to override.';
      tag.textContent = custom ? 'Custom' : '';
      box.classList.toggle('teacher-custom', custom);
    };
    return;
  }
  if (key === 'status')
    box.append(
      choice(
        label,
        statuses.map((s) => [s, s]),
      ),
    );
  else {
    const input = el('textarea');
    input.rows = 1;
    input.setAttribute('aria-label', label);
    box.append(input);
    if (key === 'custom') {
      input.placeholder = 'Custom';
      box.prepend(el('span'));
      box.sync = (value, disabled, row) => {
        box.firstChild.textContent = row.automatic;
        input.disabled = disabled;
        if (input.value !== value) input.value = value;
      };
    }
  }
}

export function teacherColumns(ctx, order) {
  const catalog = teacherCatalog(ctx.plan);
  const periods = new Map(schoolReport(ctx.plan).staff.map((p) => [p.t.id, p.periods]));
  const rate = (row) =>
    effectiveOffload(ctx.plan, { ...row, manualOffload: 'auto' }, periods.get(row.id)).percent;
  const columns = [{ key: 'ttbName', label: 'TTb Name', pin: true, value: (r) => r.ttbName }];
  for (const [key, label] of Object.entries(teacherFields)) {
    if (key === 'acting' || key === 'actingIds') continue;
    columns.push({
      key,
      label,
      tooltip:
        key === 'status'
          ? tooltip
          : key === 'manualOffload'
            ? 'Default = 100% minus the product of all retained fractions. Enter a custom percentage or clear the value. An empty value stays blank until a role or group changes.'
            : undefined,
      ...(key === 'manualOffload'
        ? { excel: (r) => (r.manualOffload === 'auto' ? 'Auto (' + rate(r) + '%)' : r.manualOffload) }
        : {}),
      value(row) {
        if (multiple.includes(key)) return display(list(catalog, key), row[key]);
        if (key === 'appointmentId') return roleLabel(row, catalog.appointments);
        if (key === 'manualOffload' && row[key] === 'auto') return String(rate(row));
        return row[key];
      },
      render(row) {
        const box = el('div', null, 'class-editor');
        teacherEditor(box, key, ' for row ' + order(row), catalog, rate);
        return box;
      },
    });
  }
  if (ctx.user.role === 'admin') columns.push({ key: 'id', label: 'ID', value: (r) => r.staffId ?? '' });
  return columns;
}
export function refreshNames(rows, plan) {
  const catalog = teacherCatalog(plan);
  for (const row of rows) Object.assign(row, teacherName(row, plan, catalog));
}
export function teacherRows(plan) {
  const rows = plan.teachers.map((t) => ({
    ...emptyTeacher,
    ...t,
    name: t.ttbName,
    inactive: t.status === 'Inactive',
  }));
  refreshNames(rows, plan);
  return rows;
}
export function importTeachers(matrix, rows, ctx, other) {
  const next = structuredClone(rows),
    seen = new Set(),
    catalog = teacherCatalog(ctx.plan);
  const admin = ctx.user.role === 'admin';
  function findId(options, text) {
    const matches = options.filter((o) => normal(shortName(o)) === normal(text));
    if (matches.length !== 1) throw Error('Check the selection: ' + text);
    return matches[0].id;
  }
  function many(options, text) {
    return text
      ? text
          .split(';')
          .map((t) => findId(options, t))
          .join(',')
      : '';
  }
  for (const [
    ttbName,
    custom,
    basicName,
    appointment,
    employment,
    subjects,
    status,
    notes,
    offload = '',
    id,
  ] of matrix) {
    const row =
      admin && id
        ? next.find((r) => r.staffId === id)
        : ttbName
          ? next.find((r) => r.ttbName && normal(r.ttbName) === normal(ttbName))
          : null;
    if (((admin && id) || ttbName) && !row)
      throw Error('Unknown teacher. Leave TTb Name and ID blank for new rows.');
    if (row && seen.has(row.id)) throw Error('Repeated teacher: ' + ttbName);
    const roles = appointment ? appointment.split(';').map((x) => x.trim()) : [];
    const roleIds = roles.map((r) => findId(catalog.appointments, r.replace(/^Ag\.\s+/i, '')));
    const actingIds = roleIds.filter((id, i) => /^Ag\.\s+/i.test(roles[i])).join(',');
    const incoming = {
      ...emptyTeacher,
      basicName,
      custom,
      notes,
      appointmentId: roleIds.join(','),
      actingIds,
      manualOffload: /^auto(?: \(\d+(?:\.\d+)?%\))?$/i.test(offload) || (!row && !offload) ? 'auto' : offload,
      employmentIds: many(catalog.employment, employment),
      subjectIds: many(catalog.subjects, subjects),
      status: status || 'Deploy',
    };
    if (row) {
      seen.add(row.id);
      for (const key of Object.keys(incoming))
        if (row[key] !== incoming[key] && other(row.id, key.startsWith('acting') ? 'appointmentId' : key))
          throw Error('Cell in use: ' + ttbName);
      Object.assign(row, incoming);
    } else next.push({ id: crypto.randomUUID(), ...incoming });
  }
  if (next.length > 500) throw Error('Maximum of 500 teachers.');
  const [error] = teacherErrors(next, ctx.plan);
  if (error) throw Error(error.label);
  refreshNames(next, ctx.plan);
  return next;
}
