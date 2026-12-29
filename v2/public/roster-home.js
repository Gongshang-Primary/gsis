import { today } from './suite-calendar-ui.js';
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
  ['WhatsApp Inbox', 'WhatsApp Inbox', 'whatsapp-inbox', 'WhatsApp', 'inbox'],
  ['WhatsApp settings', 'WhatsApp settings', 'system-config', 'WhatsApp', 'power'],
  ['WhatsApp dispatch', 'WhatsApp dispatch', 'whatsapp-inbox', 'WhatsApp', 'power'],
  ['Capacity', 'Check availability', 'availability', 'Relief', 'duty'],
  ['Timetable', 'Timetable', 'timetable', 'Timetable', 'duty'],
  ['Updates', 'Daily Updates', 'daily-employment', 'Relief'],
  ['Workload', 'Workload', 'statistics', 'Relief', 'duty'],
  ['Staff', 'Staff', 'baseline', 'Timetable', 'duty'],
  ['Duties', 'My Relief Duties', 'relief-duties', 'Relief'],
  ['Lesson cover', 'Lesson cover', 'custom-notifications', 'Relief'],
  ['Relief calculations', 'Relief calculations', 'allocation-learning', 'Relief'],
  ['Duty roster', 'SMC Duty Roster', 'smc-duty', 'Relief', 'power'],
  ['Settings', 'System config', 'system-config', 'Settings'],
  ['Relief periods', 'Relief periods', 'absence-types', 'Relief', 'duty'],
  ['Requests', 'Requests', 'custom-notifications', 'Relief'],
  ['Runs', 'Allocation log', 'records-prune', 'Relief'],
  ['Archive', 'Archive', 'daily-notify', 'Relief', 'duty'],
  ['Lessons', 'Edit lessons', 'timetable', 'Timetable', 'duty'],
  ['WhatsApp testing', 'WhatsApp testing', 'whatsapp-readiness', 'WhatsApp', 'power'],
];

export function pages(editor, manager, inbox = manager, exchange = false) {
  return tasks
    .map(([key, label, icon, section, access], index) => ({
      key,
      label: key === 'Requests' && !editor ? 'My requests' : label,
      icon,
      section,
      access,
      primary: index < 8,
    }))
    .filter(({ key }) => key !== 'Lesson cover' || exchange)
    .filter(
      ({ access }) =>
        !access ||
        (access === 'inbox'
          ? inbox
          : access === 'duty'
            ? editor
            : access === 'power'
              ? manager
              : manager || editor),
    );
}

const descriptions = {
  Report: 'Report an absence for a full day or selected periods',
  Mine: 'View and manage your submitted entries',
  Relief: 'Allocate classroom relief',
  Notify: 'Review and publish the day’s timetable changes',
  Absences: 'Review school absences by date range',
  'Manage ad hoc relief': 'Select external relief teachers for a date',
  Download: 'Suspended Timetable Advance PLannER',
  'WhatsApp Inbox': 'Read, assign and reply to messages',
  'WhatsApp settings': 'Set message rules and school links',
  'WhatsApp dispatch': 'Review school messages and delivery status',
  Capacity: 'Find available relief teachers by period',
  Timetable: 'View and export teacher, class or TG timetables',
  Updates: 'View published relief for a school day',
  Workload: 'Explore and export relief statistics',
  Staff: 'Manage your teachers, availability and opening balances',
  Duties: 'Your published relief and lesson instructions',
  'Lesson cover': 'Ask a colleague, reply to requests or leave instructions',
  'Relief calculations': 'Your calculations and current business rules',
  'Duty roster': 'Choose duty members and duty dates',
  Settings: 'View subject rules and automatic allocation settings',
  'Relief periods': 'Select periods that need cover',
  Requests: 'View and manage relief requests',
  Runs: 'See why duties were assigned and who changed them',
  Archive: 'Review previous publications',
  'WhatsApp testing': 'Check templates and send a test message',
};
function crumbs(labels, go) {
  const nav = document.querySelector('#nav') || el('nav');
  const list = el('ol', null, 'breadcrumbs');
  for (const [i, label] of ['Home', ...labels].entries()) {
    const li = el('li');
    const item = i === 0 && labels.length ? button('Home', () => go('Home')) : el('span', label);
    if (i === labels.length) item.setAttribute('aria-current', 'page');
    li.append(item);
    list.append(li);
  }
  nav.replaceChildren(list);
  return nav;
}

export function home(ui, ctx, items, go, date, day, editor) {
  crumbs([], go);
  const page = el('div', null, 'home');
  const heading = el('div', null, 'home-heading');
  const title = new Date(date).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const current = date === today();
  const note = el('p', null, 'home-note home-timetable');
  const state = ctx.rosterSummary?.[date];
  let info = '';
  if (editor && !day.lessons.length) info = 'No timetable active ';
  else if (editor)
    info = day.lessons.some((l) => l.suspended)
      ? 'Suspended timetable in effect '
      : 'No suspended timetable ';
  else if (state?.published) info = 'Roster published ';
  note.append(info + (current && info ? 'today ' : ''));
  const datePicker = ui.tools.querySelector('input[type=date]');
  const label = el('label', title, 'roster-date');
  label.append(datePicker);
  note.append(label);
  heading.append(el('h2', 'Roster'), note);
  const mine = el('p', null, 'home-note');
  const periods = [...new Set((ctx.waDuties?.[date]?.periods || []).map((p) => p.period))].sort(
    (a, b) => a - b,
  );
  const when = current ? 'today' : 'on this date';
  if (periods.length) {
    const link = el(
      'a',
      'Your relief duty ' + when + ': ' + periods.map((n) => 'P' + n).join(', ') + '.',
    );
    link.href = '#myReliefDuties';
    mine.append(link);
  } else mine.textContent = 'You have no relief duty ' + when + '.';
  const duty = el('p', null, 'home-duty');
  const officers = state?.officers ?? (ctx.data.onDuty?.[date] || []).map((e) => e.split('@')[0]);
  duty.append('SMC doing Relief Allocation: ' + officers.join(', ') + '. ');
  const contacts = el('a', 'Contacts');
  contacts.href = '/contacts/';
  contacts.target = '_blank';
  contacts.rel = 'noopener';
  duty.append('Visit ', contacts, ' for their contact numbers.');
  page.append(heading, mine);
  if (officers.length) page.append(duty);
  page.append(...ui.tools.children);
  for (const primary of [true, false]) {
    const grid = el(
      'div',
      null,
      'function-grid roster-grid' + (primary ? ' priority-functions' : ''),
    );
    grid.setAttribute(
      'aria-label',
      primary ? 'Primary Roster functions' : 'Other Roster functions',
    );
    for (const item of items.filter((i) => i.primary === primary && i.key !== 'Lessons')) {
      const tile = button(
        '',
        () => go(item.key),
        'function-tile roster-tile' + (item.key === 'Report' ? ' absence-entry' : ''),
      );
      tile.dataset.page = item.label;
      tile.dataset.task = item.key;
      tile.setAttribute('aria-label', item.label);
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const use = document.createElementNS(svg.namespaceURI, 'use');
      use.setAttribute('href', './roster-icons.svg#' + item.icon);
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('viewBox', '0 0 64 64');
      svg.append(use);
      tile.append(
        svg,
        el('span', item.label, 'function-title'),
        el('span', descriptions[item.key], 'function-description'),
      );
      if (item.access)
        tile.append(
          el(
            'span',
            item.access === 'duty'
              ? 'SMC'
              : item.access === 'power'
                ? 'Power / Admin'
                : 'SMC / Power',
            'access-label',
          ),
        );
      grid.append(tile);
    }
    if (grid.childElementCount) page.append(grid);
    if (primary) page.append(el('hr', null, 'function-divider'));
  }
  ui.tools.replaceChildren();
  ui.tools.after(page);
  ctx.status('Ready');
}

export function breadcrumb(ui, items, tab, go) {
  const item = items.find((i) => i.key === tab);
  const nav = crumbs(item.label === item.section ? [item.label] : [item.section, item.label], go);
  if (!nav.isConnected) ui.tabs.append(nav);
  if (!['Report', 'Mine', 'Absences', 'Timetable'].includes(tab))
    ui.tabs.append(el('h2', item.label));
  const pairs = {
    Report: ['Mine', 'Absences'],
    Mine: ['Report', 'Absences'],
    Absences: ['Report', 'Mine'],
    Relief: ['Relief periods', 'Manage ad hoc relief', 'Notify'],
    Notify: ['Relief', 'Archive'],
    Updates: ['Duties', 'Requests', 'Runs'],
    Duties: ['Lesson cover', 'Updates', 'Requests', 'Runs'],
    Runs: ['Duties', 'Updates'],
    Requests: ['Lesson cover'],
    'Lesson cover': ['Duties', 'Requests'],
    ...(tab.startsWith('WhatsApp ')
      ? { [tab]: items.filter((i) => i.section === 'WhatsApp' && i.key !== tab).map((i) => i.key) }
      : {}),
    Timetable: ['Staff', 'Relief periods'],
    Staff: ['Timetable'],
    Lessons: ['Timetable', 'Staff', 'Relief periods'],
    'Relief periods': ['Relief', 'Timetable'],
  };
  for (const key of pairs[tab] || []) {
    const other = items.find((i) => i.key === key);
    if (other) ui.tabs.append(button(other.label, () => go(key), 'roster-link'));
  }
}
