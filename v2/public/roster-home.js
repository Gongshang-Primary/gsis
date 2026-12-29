import { button, el } from './ui.js';

// Preserve the previous home order while exposing only tasks available for this date.
const tasks = [
  ['Report', 'Report Absence', 'absence-report', 'Absences'],
  ['Mine', 'Manage my absences', 'absence-manage', 'Absences'],
  ['Relief', 'Assign Relief', 'assign-relief', 'Relief', 'duty'],
  ['Notify', 'Daily Notify', 'daily-notify', 'Relief', 'duty'],
  ['Absences', 'Absences by date', 'absences-date', 'Absences', 'manage'],
  ['Manage ad hoc relief', 'Manage ad hoc relief', 'relief-adhoc', 'Relief', 'duty'],
  ['Download', 'Download STAPLER', 'stapler', 'Timetable'],
  ['WhatsApp dispatch', 'WhatsApp dispatch', 'whatsapp-inbox', 'WhatsApp', 'power'],
  ['Capacity', 'Check availability', 'availability', 'Relief', 'duty'],
  ['Timetable', 'Timetable', 'timetable', 'Timetable', 'duty'],
  ['Updates', 'Daily Updates', 'daily-employment', 'Relief'],
  ['Workload', 'Workload', 'statistics', 'Relief', 'duty'],
  ['Staff', 'Staff', 'baseline', 'Timetable', 'duty'],
  ['Duties', 'My Relief Duties', 'relief-duties', 'Relief'],
  ['Relief calculations', 'Relief calculations', 'allocation-learning', 'Relief'],
  ['Duty roster', 'SMC Duty Roster', 'smc-duty', 'Relief', 'power'],
  ['Settings', 'System config', 'system-config', 'Settings'],
  ['Relief periods', 'Relief periods', 'absence-types', 'Relief', 'duty'],
  ['Requests', 'Requests', 'custom-notifications', 'Relief'],
  ['Runs', 'Allocation log', 'records-prune', 'Relief', 'duty'],
  ['Archive', 'Archive', 'daily-notify', 'Relief', 'duty'],
  ['WhatsApp testing', 'WhatsApp testing', 'whatsapp-readiness', 'WhatsApp', 'power'],
];

export function pages(editor, manager) {
  return tasks
    .map(([key, label, icon, section, access], index) => ({
      key,
      label: key === 'Requests' && !editor ? 'My requests' : label,
      icon,
      section,
      access,
      primary: index < 8,
    }))
    .filter(
      ({ access }) =>
        !access || (access === 'duty' ? editor : access === 'power' ? manager : manager || editor),
    );
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', './roster-icons.svg#' + name);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('viewBox', '0 0 64 64');
  svg.append(use);
  return svg;
}

export function home(ui, ctx, items, go, date, day, editor) {
  const head = el('section', null, 'roster-summary');
  const title = new Date(date).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  head.append(el('strong', title));
  if (editor)
    head.append(el('span', day.lessons.length ? day.lessons.length + ' lessons' : 'No timetable'));
  const duty = ctx.waDuties?.[date];
  const periods = [...new Set((duty?.periods || []).map((p) => p.period))].sort((a, b) => a - b);
  if (periods.length)
    head.append(
      button('My relief · ' + periods.map((n) => 'P' + n).join(', '), () => go('Duties'), 'roster-link'),
    );
  else head.append(el('span', 'No relief listed for you'));
  if (['admin', 'power'].includes(ctx.user.role)) {
    const officers = ctx.data.onDuty?.[date] || [];
    head.append(
      el('span', 'SMC · ' + (officers.map((email) => email.split('@')[0]).join(', ') || 'Unassigned')),
    );
  } else if (editor) head.append(el('span', 'On SMC duty'));
  ui.tools.prepend(head);
  const groups = el('div', null, 'roster-home');
  for (const primary of [true, false]) {
    const grid = el('nav', null, 'roster-grid');
    grid.setAttribute('aria-label', primary ? 'Primary Roster functions' : 'Other Roster functions');
    for (const item of items.filter((item) => item.primary === primary)) {
      const tile = button('', () => go(item.key), 'roster-tile');
      tile.setAttribute('aria-label', item.label);
      tile.dataset.task = item.key;
      tile.append(icon(item.icon), el('span', item.label));
      if (item.access === 'duty') tile.append(el('small', 'SMC'));
      if (item.key === 'Requests') {
        const count = (ctx.data.requests || []).filter(
          (r) => r.date === date && r.status === 'pending',
        ).length;
        if (count) tile.append(el('small', count + ' pending'));
      }
      grid.append(tile);
    }
    if (grid.childElementCount) groups.append(grid);
  }
  ui.tools.after(groups);
  ctx.status('Home');
}

export function breadcrumb(ui, items, tab, go) {
  const item = items.find((i) => i.key === tab);
  const heading = document.querySelector('#suite-actions h1');
  const nav = el('nav', null, 'roster-trail');
  nav.setAttribute('aria-label', 'Breadcrumb');
  const back = button('Home', () => go('Home'), 'roster-link');
  back.setAttribute('aria-label', 'Home');
  nav.append(back);
  if (item.section !== item.label) nav.append(el('span', item.section));
  const current = el('strong', item.label);
  current.setAttribute('aria-current', 'page');
  nav.append(current);
  ui.tabs.append(nav);
  if (heading) heading.textContent = item.label;
  const pairs = {
    Report: ['Mine', 'Absences'],
    Mine: ['Report', 'Absences'],
    Absences: ['Report', 'Mine'],
    Relief: ['Relief periods', 'Manage ad hoc relief', 'Notify'],
    Notify: ['Relief', 'Archive'],
    Updates: ['Duties', 'Requests'],
    Duties: ['Updates', 'Requests'],
    'WhatsApp dispatch': ['WhatsApp testing'],
    'WhatsApp testing': ['WhatsApp dispatch'],
    Timetable: ['Staff', 'Relief periods'],
    Staff: ['Timetable'],
    'Relief periods': ['Relief', 'Timetable'],
  };
  for (const key of pairs[tab] || []) {
    const other = items.find((i) => i.key === key);
    if (other) ui.tabs.append(button(other.label, () => go(key), 'roster-link'));
  }
}
