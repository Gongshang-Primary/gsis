import { today } from './suite-calendar-ui.js';
import { button, el } from './ui.js';

// Preserve the previous home order while exposing only tasks available for this date.
const tasks = [
  ['Report', 'Report Absence', 'absence-report', 'Absences'],
  ['Mine', 'Manage my absences', 'absence-manage', 'Absences'],
  ['Relief', 'Assign Relief', 'assign-relief', 'Relief', 'duty'],
  ['Notify', 'Daily Notify', 'daily-notify', 'Relief', 'duty'],
  ['Absences', 'Manage school-wide absences', 'absences-date', 'Absences', 'manage'],
  ['Manage ad hoc relief', 'Manage ad hoc relief', 'relief-adhoc', 'Relief', 'duty'],
  ['Stapler', 'Shared STAPLER', 'stapler', 'Timetable'],
  ['WhatsApp Inbox', 'WhatsApp Inbox', 'whatsapp-inbox', 'WhatsApp', 'inbox'],
  ['Download', 'Download STAPLER', 'stapler-download', 'Timetable'],
  ['Capacity', 'Check availability', 'availability', 'Relief'],
  ['Simulation', 'Simulate allocation', 'simulation', 'Relief', 'duty'],
  ['Timetable', 'Timetable', 'timetable', 'Timetable'],
  ['Updates', 'Daily Updates', 'daily-employment', 'Relief'],
  ['Statistics', 'Statistics', 'statistics', 'Relief', 'duty'],
  ['Workload', 'Workload', 'workload', 'Relief', 'duty'],
  ['Baseline', 'Baseline Timetable', 'baseline', 'Timetable', 'duty'],
  ['Staff', 'Staff', 'staff', 'Timetable', 'duty'],
  ['Duties', 'My Relief Duties', 'relief-duties', 'Relief'],
  ['Lesson cover', 'Lesson cover', 'lesson-cover', 'Relief'],
  ['Learn', 'How relief works', 'allocation-learning', 'Relief'],
  ['Relief calculations', 'Relief calculations', 'relief-calculator', 'Relief'],
  ['Recess Regression', 'Recess Regression', 'recess-regression', 'Relief', 'admin'],
  ['Duty roster', 'SMC Duty Roster', 'smc-duty', 'Relief', 'power'],
  ['Custom Notifications', 'Custom Notifications', 'custom-notifications', 'Relief', 'admin'],
  ['Manage Absence Type', 'Absence types', 'absence-types', 'Absences', 'admin'],
  ['Settings', 'System config', 'system-config', 'Settings'],
  ['Relief periods', 'Relief periods', 'relief-periods', 'Relief', 'duty'],
  ['Requests', 'Requests', 'requests', 'Relief'],
  ['Runs', 'Allocation log', 'allocation-log', 'Relief'],
  ['Opening balances', 'Opening balances', 'opening-balances', 'Relief', 'duty'],
  ['Archive', 'Archive', 'archive', 'Relief', 'duty'],
  ['Health', 'System Health', 'health', 'Settings', 'admin'],
  ['Class view', 'Class view', 'class-view', 'Relief', 'duty'],
  ['Lessons', 'Edit lessons', 'edit-lessons', 'Timetable', 'duty'],
  ['WhatsApp settings', 'WhatsApp settings', 'whatsapp-settings', 'WhatsApp', 'power'],
  ['WhatsApp dispatch', 'WhatsApp dispatch', 'whatsapp-dispatch', 'WhatsApp', 'power'],
  ['WhatsApp testing', 'WhatsApp testing', 'whatsapp-readiness', 'WhatsApp', 'power'],
];

export function pages(editor, manager, inbox = manager, exchange = false, admin = false) {
  return tasks
    .map(([key, label, icon, section, access], index) => ({
      key,
      label: key === 'Requests' && !editor ? 'My requests' : label,
      icon,
      section,
      access,
      primary: index < 8,
    }))
    .filter(({ access }) => access !== 'admin' || admin)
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

export function initialPage(location, ctx, date, coverState) {
  const key = location.hash.slice(1);
  const params = new URLSearchParams(location.search);
  const peer = params.get('peerRequest');
  delete coverState.focusRequestId;
  delete coverState.unavailableRequest;
  if (key === 'myReliefDuties' && peer && params.get('date') === date &&
    ctx.exchange?.[date]?.requests?.some(r => r.incoming && r.id === peer && r.status === 'pending')) {
    coverState.date = date;
    coverState.requests = true;
    coverState.focusRequestId = peer;
    return 'Lesson cover';
  }
  if (key === 'myReliefDuties' && params.has('peerRequest')) coverState.unavailableRequest = true;
  if (key === 'Requests' && ctx.exchange?.[date]?.requests?.some((r) => r.incoming))
    return 'Lesson cover';
  const legacy = {
    stapler: 'Stapler',
    systemHealth: 'Health',
    reportAbsence: 'Report',
    report: 'Report',
    inbox: 'WhatsApp Inbox',
    whatsappInbox: 'WhatsApp Inbox',
    myReliefDuties: 'Duties',
    dailyNotify: 'Notify',
    assignRelief: 'Relief',
    myAbsences: 'Mine',
    absencesByDate: 'Absences',
    checkAvailability: 'Capacity',
    simulate: 'Simulation',
    timetable: 'Timetable',
    statistics: 'Statistics',
    smcDuty: 'Duty roster',
    openingBalances: 'Opening balances',
    dailyUpdates: 'Updates',
    allocationLearning: 'Learn',
    classView: 'Class view',
    baseline: 'Baseline',
  };
  return (
    (Object.hasOwn(legacy, key) && legacy[key]) ||
    pages(true, true, true, !!ctx.exchange, ctx.user.role === 'admin').find((item) => encodeURIComponent(item.key) === key)
      ?.key ||
    (!key && params.has('publication') ? 'Duties' : 'Home')
  );
}

const descriptions = {
  Report: 'Choose dates and periods',
  Mine: 'Check or change a report',
  Relief: 'Assign, combine or fill gaps',
  Notify: 'Publish and check messages',
  Absences: 'Review school absences',
  'Manage ad hoc relief': 'Set available periods',
  Download: 'Suspended Timetable Advance PLannER for offline use',
  Stapler: 'Suspended Timetable Advance PLannER',
  'WhatsApp Inbox': 'Read, assign or reply',
  'WhatsApp settings': 'Set rules and links',
  'WhatsApp dispatch': 'Check message delivery',
  Capacity: 'Find common periods to meet',
  Simulation: 'Rehearse absences and scheduled cover without sending',
  Timetable: 'Teacher, class or teaching group (TG)',
  Updates: 'See published cover',
  Workload: 'Compare draft and published duties',
  Statistics: 'Absences and relief by date or teacher',
  Baseline: 'Open or copy a saved date',
  Learn: 'Rules, timing and logs',
  Staff: 'Manage teachers and weekly relief periods (R)',
  Duties: 'Check duties and instructions',
  'Lesson cover': 'Ask a colleague or leave instructions',
  'Relief calculations': 'Check your weekly relief periods (R)',
  'Duty roster': 'School Management Committee duty dates',
  Settings: 'View allocation rules',
  'Relief periods': 'Set when cover is needed',
  Requests: 'Track relief requests',
  Runs: 'See how duties were assigned',
  Archive: 'Review earlier publications',
  Health: 'Check draft runs and storage',
  'Opening balances': 'Set opening relief balances (R)',
  'Recess Regression': 'Plan classroom supervision',
  'Custom Notifications': 'Set relief directions',
  'Manage Absence Type': 'Set reasons and time limits',
  'WhatsApp testing': 'Check templates and test delivery',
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
  if (editor && ctx.brief) info = ctx.timetable ? ctx.timetable + ' timetable · ' : 'No timetable · ';
  else if (editor && !day.lessons.length) info = 'No timetable · ';
  else if (editor)
    info = day.staplerDate === day.date || day.lessons.some((l) => l.suspended)
      ? 'Suspended timetable · '
      : 'Regular timetable · ';
  else if (state?.published) info = 'Published · ';
  note.append(info);
  const datePicker = ui.tools.querySelector('input[type=date]');
  const label = el('label', title, 'roster-date');
  label.append(datePicker);
  note.append(label);
  const search = el('input', null, 'roster-find');
  search.type = 'search';
  search.placeholder = 'Find a task';
  search.setAttribute('aria-label', 'Find a Roster task');
  heading.append(el('h2', 'Roster'), note, search);
  const mine = el('p', null, 'home-note');
  const periods = [...new Set((ctx.waDuties?.[date]?.periods || []).map((p) => p.period))].sort(
    (a, b) => a - b,
  );
  const when = el('span', current ? 'today' : 'on this date', 'roster-duty-date');
  if (periods.length) {
    const link = el('a');
    link.append('Your relief ', when, ' · ' + periods.map((n) => 'P' + n).join(', ') + '.');
    link.href = '#myReliefDuties';
    mine.append(link);
  } else {
    const link=el('a','Check changes and cancellations');
    link.href='#myReliefDuties';
    mine.append('No relief duties listed ',when,'. ',link);
  }
  const duty = el('p', null, 'home-duty');
  const officers = state?.officers ?? (ctx.data.onDuty?.[date] || []).map((e) => e.split('@')[0]);
  duty.append('SMC on duty · ' + officers.join(', ') + ' · ');
  const contacts = el('a', 'Contacts');
  contacts.href = '/v2/contacts/';
  contacts.target = '_blank';
  contacts.rel = 'noopener';
  duty.append(contacts);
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
    for (const item of items.filter((i) => i.primary === primary && !['Lessons', 'Class view'].includes(i.key))) {
      const tile = el(
        'div',
        null,
        'function-tile roster-tile' + (item.key === 'Report' ? ' absence-entry' : ''),
      );
      tile.dataset.page = item.label;
      tile.dataset.task = item.key;
      const action = button(item.label, () => go(item.key), 'function-title');
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const use = document.createElementNS(svg.namespaceURI, 'use');
      use.setAttribute('href', './roster-icons.svg#' + item.icon);
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('focusable', 'false');
      svg.setAttribute('viewBox', '0 0 64 64');
      svg.append(use);
      tile.append(
        svg,
        action,
        el('span', descriptions[item.key], 'function-description'),
      );
      if (item.access)
        tile.append(
          el(
            'span',
            item.access === 'admin' ? 'Admin' : item.access === 'duty'
              ? 'SMC'
              : item.access === 'power'
                ? 'Power / Admin'
                : 'SMC / Power',
            'access-label',
          ),
        );
      const details = [...tile.querySelectorAll('.function-description, .access-label')];
      details.forEach((node, i) => { node.id = 'task-' + items.indexOf(item) + '-' + i; });
      action.setAttribute('aria-describedby', details.map(node => node.id).join(' '));
      grid.append(tile);
    }
    if (grid.childElementCount) page.append(grid);
    if (primary) page.append(el('hr', null, 'function-divider'));
  }
  const noMatches = el('p', 'No matching tasks.', 'home-note');
  noMatches.setAttribute('role', 'status');
  noMatches.hidden = true;
  page.append(noMatches);
  search.oninput = () => {
    const terms = search.value.trim().toLowerCase().split(/\s+/);
    const grids = [...page.querySelectorAll('.function-grid')];
    for (const grid of grids) {
      for (const tile of grid.children) {
        const task = (tile.dataset.task + ' ' + tile.dataset.page + ' ' + tile.textContent).toLowerCase();
        tile.hidden = !terms.every(term => task.includes(term));
      }
      grid.hidden = !grid.querySelector('.function-tile:not([hidden])');
    }
    page.querySelector('hr').hidden = grids.length < 2 || grids.some(grid => grid.hidden);
    noMatches.hidden = grids.some(grid => !grid.hidden);
  };
  search.onkeydown = event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    const matches = page.querySelectorAll('.function-tile:not([hidden])');
    if (matches.length === 1) matches[0].querySelector('button').click();
  };
  ui.tools.replaceChildren();
  ui.tools.after(page);
  ctx.status('Ready');
}

export function breadcrumb(ui, items, tab, go) {
  const item = items.find((i) => i.key === tab);
  const nav = crumbs(item.label === item.section ? [item.label] : [item.section, item.label], go);
  if (!nav.isConnected) ui.tabs.append(nav);
  if (!['Stapler', 'Report', 'Mine', 'Absences', 'Timetable', 'Manage Absence Type', 'Recess Regression', 'Simulation'].includes(tab))
    ui.tabs.append(el('h2', item.label));
  const pairs = {
    Report: ['Mine', 'Absences'],
    Mine: ['Report', 'Absences'],
    Absences: ['Report', 'Mine', 'Relief periods', 'Manage Absence Type'],
    Relief: ['Class view', 'Relief periods', 'Manage ad hoc relief', 'Capacity', 'Notify', 'Simulation'],
    Notify: ['Relief', 'Class view', 'Custom Notifications', 'Archive'],
    'Custom Notifications': ['Notify', 'WhatsApp settings'],
    Updates: ['Duties', 'Requests', 'Runs'],
    Duties: ['Lesson cover', 'Updates', 'Requests', 'Runs'],
    Runs: ['Duties', 'Updates', 'Learn'],
    Requests: ['Lesson cover'],
    'Lesson cover': ['Duties', 'Requests'],
    ...(tab.startsWith('WhatsApp ')
      ? { [tab]: items.filter((i) => i.section === 'WhatsApp' && i.key !== tab).map((i) => i.key) }
      : {}),
    Timetable: ['Baseline', 'Staff', 'Relief periods'],
    'Class view': ['Relief', 'Notify', 'Workload'],
    Learn: ['Relief calculations', 'Settings', 'Runs'],
    Stapler: ['Download','Timetable','Baseline'],
    Baseline: ['Staff', 'Timetable', 'Lessons', 'Stapler'],
    Staff: ['Baseline', 'Timetable', 'Opening balances', 'Relief calculations'],
    'Opening balances': ['Staff', 'Workload', 'Relief calculations'],
    Workload: ['Statistics', 'Opening balances', 'Relief'],
    Statistics: ['Workload', 'Absences', 'Opening balances'],
    Capacity: ['Relief', 'Timetable', 'Manage ad hoc relief'],
    'Manage ad hoc relief': ['Relief', 'Capacity'],
    'Recess Regression': ['Relief', 'Timetable'],
    'Duty roster': ['Relief', 'Notify'],
    'Relief calculations': ['Learn', 'Settings', 'Runs', 'Workload'],
    'Manage Absence Type': ['Report', 'Absences'],
    Archive: ['Notify', 'Runs'],
    Lessons: ['Timetable', 'Staff', 'Relief periods'],
    'Relief periods': ['Relief', 'Timetable'],
  };
  let related=ui.tabs;
  if (tab==='Stapler' && window.matchMedia('(max-width: 700px)').matches) {
    related=el('details',null,'stapler-related');
    related.append(el('summary','Related pages'));
    ui.tabs.append(related);
  }
  for (const key of pairs[tab] || []) {
    const other = items.find((i) => i.key === key);
    if (other) related.append(button(other.label, () => go(key), 'roster-link'));
  }
}
