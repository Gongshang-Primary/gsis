import { readerPages } from './deploy-reader.js';
import { sessionChanged, watchSession } from './session-guard.js';
import { teacherLoad } from './teacher-load.js';
import { schoolStats } from './school-stats.js';
import { dutyCards } from './duty-cards.js';
import { safety } from './safety.js';
import { classInfo } from './class-info.js';
import { ip } from './ip.js';
import { placements } from './placements.js';
import { span } from './span.js';
import { programLists, listKeys } from './program-lists.js';
import { users } from './users.js';
import { pal } from './pal.js';
import { layout, viewer } from './layout.js';
import {
  classes,
  venues,
  appointments,
  groups,
  memberships,
  offloads,
  exclusions,
  teachers,
  subjects,
  loads,
  types,
  splits,
  specifics,
  programList,
} from './classes.js';
import { checks } from './checks.js';
import { plans, audit } from './plans.js';
import { el, button, modal, alias } from './ui.js';
const tree = {
  Plans: null,
  Settings: {
    Program: [
      'Classes',
      'Venues',
      'PAL',
      'Subjects',
      'Subject Load',
      'Subject Type',
      'Subject Specifics',
      'Fortnight Split',
      ...Object.values(programLists),
    ],
    HR: [
      'Appointments',
      'Groups',
      'Group Membership',
      'Offload Factors',
      'Exclusions',
      'Teachers',
      'Span of Control',
    ],
  },
  Deploy: ['IP', 'Safety Duties', 'Department', 'Committees', 'CCAs', 'PLTs', 'Events', 'Duties'],
  Info: ['Teacher Ttb Load', 'School Stats', 'Duty Cards', 'Classes & TGs', 'Checks'],
  Audit: ['Plan history', 'Users'],
};
const assignmentPages = Object.fromEntries(
  listKeys.map((k) => ['assign-' + k, k === 'departments' ? 'Department' : programLists[k]]),
);
const pages = {
  ...Object.fromEntries(listKeys.map((k) => ['assign-' + k, placements(k)])),
  ...Object.fromEntries(listKeys.map((k) => [programLists[k], programList(k)])),
  List: venues,
  Layout: layout,
  '3D': viewer,
  PAL: pal,
  Plans: plans,
  IP: ip,
  'Safety Duties': safety,
  Classes: classes,
  'Teacher Ttb Load': teacherLoad,
  'School Stats': schoolStats,
  'Duty Cards': dutyCards,
  'Classes & TGs': classInfo,
  Appointments: appointments,
  Groups: groups,
  'Group Membership': memberships,
  'Offload Factors': offloads,
  Exclusions: exclusions,
  Teachers: teachers,
  'Span of Control': span,
  Subjects: subjects,
  'Subject Load': loads,
  'Subject Type': types,
  'Fortnight Split': splits,
  'Subject Specifics': specifics,
  'Plan history': audit,
  Checks: checks,
  Users: users,
};
const get = (id) => document.getElementById(id);
const menu = get('drawer'),
  root = get('page'),
  history = [];
const paths = {};
let state,
  selected,
  page = 'Plans',
  view,
  ws,
  currentLock,
  retry,
  version = 0,
  writing = false,
  changed = false;
const clientId = crypto.randomUUID();
const reversals = new Map();
const ctx = {
  module: 'deploy',
  clientId,
  locks: [],
  online: false,
  get plan() {
    return state?.plans.find((p) => p.id === selected);
  },
  get user() {
    return state.user;
  },
  get state() {
    return state;
  },
  refreshPending,

  status(message) {
    history.unshift(message);
    history.length = Math.min(4, history.length);
    get('history').textContent = history.join('   ·   ');
    get('history').title = history.join('\n');
  },
  lock(rowId, field, planId = selected) {
    if (
      !ctx.online ||
      ctx.locks.some(
        (l) => l.planId === planId && l.rowId === rowId && l.field === field && l.clientId !== clientId,
      )
    )
      return false;
    currentLock = { planId, rowId, field };
    signal('lock');
    return true;
  },
  unlock(rowId, field) {
    if (currentLock && (!rowId || (currentLock.rowId === rowId && currentLock.field === field))) {
      signal('unlock');
      currentLock = null;
    }
  },
  mutate,
  go: navigate,
  reviewTeachers(id) {
    if (!canLeave()) return false;
    page = 'Teachers';
    load(id);
    return true;
  },
  request,
  acceptReader(next) {
    const previous = page;
    accept(next);
    if (page === previous) render();
  },
  reversal(plan) {
    const previous = reversals.get(plan.id);
    return previous?.revision === plan.revision ? previous.action : null;
  },
  load,
  editHeaders(kind) {
    const destination = programLists[kind];
    const origin = 'assign-' + kind;
    navigate(destination);
    if (page === destination) {
      const back = button('Back to ' + assignmentPages[origin], () => navigate(origin));
      root.querySelector('[data-excel]').after(back);
    }
  },
  redraw: render,
  get selected() {
    return selected;
  },
  alert: (message) => notice(message),
};
function refreshPending(dirty, scope) {
  const items = [];
  for (const plan of state.plans) {
    const suffix = state.user.email + ':' + plan.id;
    const drafts = {};
    try {
      for (const key of [
        ...listKeys,
        'note',
        'classes',
        'venues',
        'appointments',
        'groups',
        'memberships',
        'offloads',
        'exclusions',
        'teachers',
        'span',
        'ip',
        'safety',
        ...Object.keys(assignmentPages),
        'subjects',
        'loads',
        'types',
        'splits',
        'specifics',
      ])
        drafts[key] = sessionStorage.getItem('gsis:' + key + ':' + suffix);
    } catch {
      // The active editor can still report private changes in memory.
    }
    if (drafts.note != null && drafts.note !== plan.note) items.push(plan.name + ' · Notes');
    if (plan.id === selected && scope) drafts[scope] = dirty;
    for (const [key, label] of Object.entries({
      ...programLists,
      venues: 'Venues',
      appointments: 'Appointments',
      groups: 'Groups',
      memberships: 'Group Membership',
      offloads: 'Offload Factors',
      exclusions: 'Exclusions',
      teachers: 'Teachers',
      span: 'Span of Control',
      ip: 'IP',
      safety: 'Safety Duties',
      ...assignmentPages,
      subjects: 'Subjects',
      loads: 'Subject Load',
      types: 'Subject Type',
      splits: 'Fortnight Split',
      specifics: 'Subject Specifics',
      classes: 'Classes',
    }))
      if (drafts[key]) items.push(plan.name + ' · ' + label);
  }
  const indicator = get('dirty'),
    details = get('drafts');
  if (!items.length && details.matches(':popover-open')) details.hidePopover();
  indicator.hidden = !items.length;
  const label = items.length ? 'Pending (' + items.length + ')' : '';
  if (indicator.textContent !== label) indicator.textContent = label;
  if (details.textContent !== items.join('')) details.replaceChildren(...items.map((item) => el('p', item)));
}
function signal(type) {
  if (currentLock && ws?.readyState === 1) ws.send(JSON.stringify({ type, ...currentLock }));
}
setInterval(() => signal('lock'), 5000);
window.addEventListener('pagehide', () => {
  ctx.unlock();
  ws?.close();
});
window.addEventListener('blur', () => {
  if (currentLock) document.activeElement?.blur();
});
function notice(msg = '') {
  get('notice').textContent = msg;
  get('notice').hidden = !msg;
}
function canLeave() {
  return !view?.dirty?.() || confirm('Leave this page? Your private draft will remain in this tab.');
}
document.querySelector('#path a').addEventListener('click', (event) => {
  if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && !canLeave())
    event.preventDefault();
});
function navigate(next) {
  if (page === next) {
    menu.close();
    return;
  }
  if (!['Plans', 'Users', 'Published plan'].includes(next) && !ctx.plan) {
    notice('Load a plan first.');
    menu.close();
    return;
  }
  if (!canLeave()) return;
  page = next;
  menu.close();
  notice();
  render();
  window.scrollTo(0, 0);
}
function branches(parent, items, path = []) {
  for (const [title, children] of Object.entries(
    Array.isArray(items)
      ? Object.fromEntries(items.map((t) => [t, t === 'Venues' ? ['List', 'Layout', '3D'] : null]))
      : items,
  )) {
    if (title === 'Users' && !ctx.state.access) continue;
    const next = [...path, title];
    if (children) {
      const group = el('details');
      group.append(el('summary', title));
      branches(group, children, next);
      parent.append(group);
    } else {
      const b = el('button', title);
      const route =
        path[0] === 'Deploy'
          ? (Object.keys(assignmentPages).find((k) => assignmentPages[k] === title) ?? title)
          : title;
      b.disabled = !Object.hasOwn(pages, route) && !(ctx.user.role === 'user' && Object.hasOwn(readerPages, route));
      if (!b.disabled) {
        paths[route] = next;
        b.dataset.page = route;
        b.onclick = () => navigate(route);
      }
      parent.append(b);
    }
  }
}

// Check only a static asset when returning to Deploy. Never reload an editor automatically.
const buildLabel = document.createElement('small');
menu.append(buildLabel);
let loadedBuild, lastCheck = 0;
async function checkBuild() {
  if (document.hidden || Date.now() - lastCheck < 60000) return;
  lastCheck = Date.now();
  try {
    const response = await fetch('/deploy/deploy-build.json', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (!response.ok) return;
    const { build } = await response.json();
    if (!/^[a-f0-9]{10}$/.test(build)) return;
    loadedBuild ??= build;
    buildLabel.textContent = 'Build ' + loadedBuild;
    if (build !== loadedBuild) {
      buildLabel.textContent += ' · Update available. Save your work, then reload.';
      ctx.status('Update available. Save your work, then reload.');
    }
  } catch {
    // A missing build label must never prevent editing or recovery.
  }
}
checkBuild();
document.addEventListener('visibilitychange', checkBuild);
get('menu').onclick = () => {
  checkBuild();
  for (const item of menu.querySelectorAll('[data-page]')) {
    if (page === item.dataset.page) {
      item.setAttribute('aria-current', 'page');
      for (let p = item.parentElement; p.tagName === 'DETAILS'; p = p.parentElement) p.open = true;
    } else item.removeAttribute('aria-current');
  }
  menu.showModal();
};
menu.querySelector('button').onclick = () => menu.close();
menu.onclick = (e) => {
  if (e.target === menu && e.clientX > menu.getBoundingClientRect().right) menu.close();
};
get('account').onclick = () => {
  const m = modal('Account');
  m.add(
    el('strong', alias(ctx.user.email)),
    el('span', ctx.user.email),
    el('span', { admin: 'Administrator', power: 'Power user', user: 'User' }[ctx.user.role]),
  );
  if (!['localhost', '127.0.0.1'].includes(location.hostname)) {
    const link = el('button', 'Sign out', 'account-link');
    link.onclick = async () => {
      link.disabled = true;
      try {
        const r = await fetch('/deploy/api/logout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
        if (!r.ok) throw Error();
        sessionChanged('logout');
        location.replace('/deploy/');
      } catch {
        link.disabled = false;
        link.textContent = 'Sign out failed. Retry';
      }
    };
    m.add(link);
  } else m.add(el('p', 'Local test session', 'muted'));
  m.show();
};
function load(id) {
  selected = id;
  sessionStorage.setItem('gsis.plan.' + ctx.user.email, id);
  notice();
  ctx.status('Plan “' + ctx.plan.name + '” loaded');
  render();
}
function render() {
  view?.destroy();
  view = null;
  ctx.unlock();
  const reader = ctx.user.role === 'user';
  if (!reader) refreshPending();
  root.replaceChildren();
  get('plan').textContent = ctx.plan?.name || '';
  get('trail').textContent = ' › ' + ['Deploy', ...paths[page]].join(' › ');
  document.querySelector('h1').textContent = assignmentPages[page] ?? page;
  document.title = (assignmentPages[page] ?? page) + ' · GSiS Deploy';
  if (reader && page === 'Published plan') {
    get('plan').textContent = state.published?.name || '';
    document.querySelector('h1').textContent = 'Published plan · Read only';
  }
  view = (reader ? readerPages[page] || pages[page] : pages[page])(root, ctx);
}
let expireTimer;
async function request(op, data, signal) {
  const r = await fetch(
    '/deploy/api/' + op,
    data
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...data, clientId, expectedActor: ctx.user.email }),
        }
      : { cache: 'no-store', signal },
  );
  if (r.headers.has('X-Session-Seconds')) {
    clearTimeout(expireTimer);
    expireTimer = setTimeout(
      () => location.reload(),
      Math.max(1, Number(r.headers.get('X-Session-Seconds'))) * 1000,
    );
  }
  if (r.status === 401) {
    location.replace('/deploy/');
    throw Error('Sign in again.');
  }
  if (!r.headers.get('content-type')?.includes('application/json'))
    throw Error('Session interrupted. Reload to sign in again.');
  const result = await r.json();
  if (!r.ok) throw Error(result.error || 'Could not complete the request.');
  return result;
}
function accept(next) {
  if (state && state.user.email !== next.user.email) {
    location.reload();
    return;
  }
  state = next;
  if (state.user.role !== 'user') refreshPending();
  if (selected && !ctx.plan) {
    if (page === 'Users') {
      selected = null;
      get('plan').textContent = '';
      return;
    }
    selected = null;
    page = 'Plans';
    notice('The loaded plan is no longer available.');
    render();
  }
  get('plan').textContent = ctx.plan?.name || '';
}
async function sync() {
  if (writing) {
    changed = true;
    return;
  }
  const seq = ++version;
  const next = await request('state');
  if (seq !== version) return;
  accept(next);
  view?.update();
}
async function mutate(op, data) {
  if (ctx.user.role === 'user') throw Error('This view is read only.');
  if (!ctx.online || writing) throw Error('Wait for the current operation or reconnect.');
  writing = true;
  version++;
  const old = new Set(state.plans.map((p) => p.id));
  try {
    const next = await request(op, data);
    if (next.signedOut) {
      location.replace('/deploy/');
      return;
    }
    const updated = next.plans.find((p) => p.id === data.id);
    if (op === 'delete' && selected === data.id) {
      sessionStorage.removeItem('gsis.plan.' + ctx.user.email);
      selected = null;
      page = 'Plans';
    }
    if (updated && !['publish', 'duplicate', 'republish', 'users', 'pal-access', 'pull-contacts'].includes(op)) {
      reversals.set(updated.id, {
        revision: updated.revision,
        action: op === 'undoSave' ? 'redoSave' : 'undoSave',
      });
    }
    accept(next);
    notice();
    if (op === 'create' || op === 'duplicate' || op === 'recover') {
      const created = next.plans.find((p) => !old.has(p.id) && p.name === data.name.trim());
      if (created) load(created.id);
      else render();
    } else if (
      ![
        ...listKeys,
        'classes',
        'appointments',
        'groups',
        'memberships',
        'offloads',
        'exclusions',
        'teachers',
        'span',
        'ip',
        'safety',
        'placements',
        'subjects',
        'loads',
        'types',
        'splits',
        'specifics',
        'venues',
        'note',
        'pdperiods',
        'pal',
      ].includes(op)
    )
      render();
    return next;
  } finally {
    writing = false;
    if (changed) {
      changed = false;
      sync().catch((e) => notice(e.message));
    }
  }
}
function online(value) {
  ctx.online = value;
  get('connection').textContent = value ? '' : 'Offline';
  view?.update();
}
function connect() {
  if (!state || ctx.user.role === 'user') return;
  let connected = false;
  clearTimeout(retry);
  const url = new URL('/deploy/api/live', location.href);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('clientId', clientId);
  const socket = new WebSocket(url);
  ws = socket;
  socket.onmessage = async (e) => {
    if (socket !== ws) return;
    const message = JSON.parse(e.data);
    if (message.type === 'signedOut') {
      sessionChanged();
      return location.reload();
    }
    try {
      if (message.type === 'locks') {
        ctx.locks = message.locks;
        if (!connected) {
          connected = true;
          await sync();
          if (ws === socket && socket.readyState === 1) online(true);
        } else view?.update();
      } else if (message.type === 'changed') await sync();
    } catch (err) {
      notice(err.message);
      socket.close();
    }
  };
  socket.onclose = (event) => {
    if (event.code === 4001 || event.code === 1008) {
      location.reload();
      return;
    }
    if (ws !== socket) return;
    connected = false;
    ctx.locks = [];
    currentLock = null;
    online(false);
    if (!event.wasClean && navigator.onLine) request('state').catch(() => {});
    retry = setTimeout(connect, 2000);
  };
}
window.addEventListener('offline', () => {
  if (!state || ctx.user.role === 'user') return;
  ctx.locks = [];
  currentLock = null;
  online(false);
  ws?.close();
});
window.addEventListener('online', () => {
  if (!ws || ws.readyState >= 2) connect();
});
// Bound only the initial read. A timed out write may already have been applied.
async function loadPlans() {
  for (const attempt of [1, 2]) {
    const signal = AbortSignal.timeout(15000);
    try {
      return await request('state', undefined, signal);
    } catch (error) {
      if (!signal.aborted) throw error;
      if (attempt === 2) throw Error('Plans took too long to load. Check your connection and reload.');
      get('connection').textContent = 'Retrying…';
    }
  }
}
async function start() {
  try {
    state = await loadPlans();
    watchSession('deploy', ctx.user);
    get('account').disabled = false;
    get('account').textContent = alias(ctx.user.email) + ' ▾';
    if (ctx.user.role === 'user') {
      get('connection').textContent = 'Read only';
      branches(menu.querySelector('nav'), {'Published plan':null, ...tree});
      selected = state.plans.find(p => p.id === state.published?.id)?.id || state.plans[0]?.id;
      page = 'Published plan';
      ctx.status('Open Menu to view plans, settings and reports.');
      return render();
    }
    branches(menu.querySelector('nav'), tree);
    // Resolve once on entry. Live publication changes must not switch an open editor.
    selected = state.published?.id;
    if (!ctx.plan) selected = sessionStorage.getItem('gsis.plan.' + ctx.user.email);
    if (!ctx.plan) selected = null;
    ctx.status(ctx.plan ? 'Plan “' + ctx.plan.name + '” loaded' : 'Plans loaded');
    render();
    connect();
  } catch (e) {
    notice(e.message);
    root.replaceChildren(button('Reload plans', () => location.reload()));
    get('connection').textContent = 'Unavailable';
  }
}
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload();
});
start();
