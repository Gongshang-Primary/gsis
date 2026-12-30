import { alias, button, el, modal } from './ui.js';
import { users } from './users.js';
import { renderDirectory } from './contacts-directory.js';
import { renderDIY, renderSignature } from './contacts-personal.js';
import { renderLegacy } from './contacts-legacy.js';
import { renderProfiles, renderSettings } from './contacts-admin.js';

const $ = (s) => document.querySelector(s),
  root = $('#page'),
  drawer = $('#drawer');
const temp = location.pathname === '/' || location.pathname.startsWith('/temp/');
const guard = temp ? null : await import('./session-guard.js');
const base = temp ? '/api/' : '/contacts/api/';
const status = (message) => {
  $('#history').textContent = message;
};
const labels = {
  directory: 'Directory',
  diy: 'DIY edit',
  signature: 'My signature',
  data: 'Edit Info',
  access: 'Users',
  settings: 'Signature settings',
};
let state,
  view = 'directory',
  handle,
  epoch = 0,
  loading = false,
  showInactive = false;
if (temp) $('#version').textContent = 'v0.9';

async function api(action, body, credential) {
  // A different school account may have signed in on another tab.
  if (temp && state && body && !['session', 'logout'].includes(action)) {
    const session = await api('session');
    if (!state || session?.user?.email !== state.user.email) {
      clear('Account changed. Sign in again.');
      throw Error('Account changed. Sign in again.');
    }
  }
  if (body && !temp && state) body = { ...body, expectedActor: state.user.email };
  const headers = body ? { 'Content-Type': 'application/json' } : {};
  if (credential) headers.Authorization = 'Bearer ' + credential;
  const response = await fetch(base + action, {
    method: body ? 'POST' : 'GET',
    headers,
    cache: 'no-store',
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(body ? 80000 : 55000),
  });
  const result = await response.json();
  if (!response.ok || result.ok === false) {
    if (response.status === 401 && state) clear('Session expired. Sign in again.');
    throw Object.assign(Error(result.error || 'Request failed. Please retry.'), {
      status: response.status,
      code: result.code,
    });
  }
  return temp ? result.data : result;
}
function dispose() {
  handle?.destroy?.();
  handle = null;
  root.replaceChildren();
}
function clear(message) {
  epoch++;
  state = null;
  dispose();
  view = 'directory';
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  $('#account').hidden = $('#refresh').hidden = $('#menu').disabled = true;
  $('#account').textContent = $('#plan').textContent = '';
  $('#path').textContent = 'GSiS › Contacts';
  $('nav').replaceChildren();
  $('.contact-heading').hidden = true;
  status(message);
  root.append(button('Sign in again', () => location.reload(), 'primary'));
}
function canLeave() {
  if (handle?.saving?.()) {
    status('Wait for the save to finish.');
    return false;
  }
  return !handle?.dirty?.() || confirm('Discard your unsaved changes?');
}
function pages() {
  const role = state.user.role,
    list = ['directory', 'diy', 'signature'];
  if (['admin', 'power'].includes(role)) list.push('data');
  if (role === 'admin' || (temp && role === 'power')) list.push('access');
  if (role === 'admin') list.push('settings');
  return list;
}
function show(next) {
  const allowed = pages();
  if (view !== next) showInactive = false;
  view = allowed.includes(next) ? next : 'directory';
  const title = labels[view];
  document.title = title + ' · GSiS Contacts';
  $('#path').textContent = 'GSiS › Contacts › ' + title;
  $('.contact-heading').hidden = false;
  $('h1').textContent = title;
  $('#menu').disabled = $('#account').hidden = $('#refresh').hidden = false;
  $('#plan').textContent = temp ? '' : state.planName;
  $('#account').textContent = alias(state.user.email) + ' ▾';
  $('nav').replaceChildren(
    ...allowed.map((key) => {
      const link = button(labels[key], () => {
        drawer.close();
        if (key !== view && canLeave()) {
          status('');
          show(key);
        }
      });
      if (key === view) link.setAttribute('aria-current', 'page');
      return link;
    }),
  );
  dispose();
  $('#refresh').hidden = view === 'diy';
  const ctx = { temp, api, status, refresh: (saved = true) => load(saved) };
  if (view === 'directory') {
    if (!temp && !state.deploymentAvailable && !state.people.length && !state.inactivePeople?.length) {
      const empty = el('section', null, 'empty');
      empty.append(
        el('h2', 'No published Plan'),
        el('p', 'Publish a Deploy plan or add contacts in Contact profiles to populate the directory.'),
      );
      root.append(empty);
      return;
    }
    handle = { destroy: renderDirectory(root, state, ctx) };
  } else if (view === 'diy') handle = renderDIY(root, state, ctx);
  else if (view === 'signature') handle = renderSignature(root, state, ctx);
  else if (view === 'settings') handle = renderSettings(root, state, ctx);
  else if (temp) handle = renderLegacy(root, state, ctx, view);
  else if (view === 'data')
    handle = renderProfiles(root, state, {
      ...ctx,
      showInactive,
      onVisibilityChange: (visible) => {
        showInactive = visible;
      },
    });
  else
    handle = users(root, {
      module: 'contacts',
      user: state.user,
      state,
      online: true,
      redraw: load,
      async mutate(action, body) {
        await api(action, { ...body, expectedActor: state.user.email });
        await load(true);
      },
    });
}
async function legacyTeaching(snapshot) {
  try {
    const dep = await api('deployment');
    if (state !== snapshot) return;
    if (!dep.available) throw Error();
    const byStaff = new Map();
    for (const a of dep.assignments || []) {
      if (!byStaff.has(a.staffId)) byStaff.set(a.staffId, []);
      byStaff.get(a.staffId).push(a);
    }
    state.subjectHeaders = dep.subjectHeaders || [];
    state.organisations = dep.organisations || {};
    for (const person of state.people) {
      const list = byStaff.get(person.id) || [],
        forms = list.filter((a) => a.subject === 'FT');
      person.teachingAssignments = list;
      person.ftLevels = forms.map((a) => 'P' + a.level);
      person.formTeacher = forms.map((a) => a.groupName).join(', ');
      person.memberships = Object.fromEntries(
        Object.entries(state.organisations).map(([k, groups]) => [
          k,
          groups.filter((g) => g.slots.includes(person.id)).map((g) => g.id),
        ]),
      );
    }
    state.deploymentAvailable = true;
  } catch {
    if (state !== snapshot) return;
    state.deploymentAvailable = false;
  }
  state.deploymentPending = false;
  if (['directory', 'signature'].includes(view)) {
    status(state.deploymentAvailable ? '' : 'Teaching information unavailable. Refresh to retry.');
    if (view === 'directory') handle = { destroy: renderDirectory(root, state, { status, temp }) };
    else show(view);
  }
}
async function load(saved = false) {
  if (loading) return;
  const attempt = ++epoch;
  loading = root.inert = $('#refresh').disabled = true;
  status('Loading contacts…');
  try {
    const next = await api('bootstrap');
    if (attempt !== epoch) return;
    if (!next?.user?.email?.toLowerCase().endsWith('@gsps.edu.sg')) throw Error('Use your school account.');
    if (state && state.user.email !== next.user.email) {
      clear('Account changed. Sign in again.');
      return;
    }
    if (temp) {
      next.user.role = next.user.roles.includes('Admin')
        ? 'admin'
        : next.user.roles.includes('KP')
          ? 'power'
          : 'user';
      next.deploymentPending = true;
    }
    if (!state && guard)
      guard.watchSession('contacts', next.user, () => {
        clear('Session changed. Sign in again.');
        guard.clearSession();
      });
    state = next;
    status(saved ? 'Changes saved.' : temp ? 'Loading teaching information…' : '');
    show(view);
    if (temp) legacyTeaching(state);
  } catch (e) {
    status(e.message);
    if (!state) clear(e.message);
    if (saved) throw e;
  } finally {
    loading = root.inert = $('#refresh').disabled = false;
  }
}
async function signIn() {
  if (!temp) return load();
  $('.contact-heading').hidden = true;
  const session = await fetch('/api/session', { cache: 'no-store' }).then((r) => r.json());
  if (session.ok) return load();
  const config = await fetch('/api/config', { cache: 'no-store' }).then((r) => r.json());
  if (!config.configured || !config.clientId) throw Error('School sign in unavailable.');
  const login = el('section', null, 'contacts-login'),
    target = el('div');
  login.append(el('h1', 'Sign in to Contacts'), el('p', 'Use your @gsps.edu.sg Google account.'), target);
  root.replaceChildren(login);
  status('');
  const script = el('script');
  script.src = 'https://accounts.google.com/gsi/client';
  script.onerror = () => clear('Google sign in unavailable. Please retry.');
  script.onload = () => {
    google.accounts.id.initialize({
      client_id: config.clientId,
      hd: 'gsps.edu.sg',
      auto_select: false,
      async callback({ credential }) {
        try {
          status('Checking your account…');
          await api('session', {}, credential);
          await load();
        } catch (e) {
          clear(e.message);
        }
      },
    });
    google.accounts.id.renderButton(target, { theme: 'outline', size: 'large', text: 'signin_with' });
  };
  document.head.append(script);
}
$('#refresh').onclick = () => {
  if (canLeave()) load();
};
$('#menu').onclick = () => drawer.showModal();
$('.drawer-head button').onclick = () => drawer.close();
$('#account').onclick = () => {
  const m = modal(alias(state.user.email));
  m.add(
    el('p', state.user.email),
    button(
      'Sign out',
      async () => {
        if (!canLeave()) return;
        clear('Signing out…');
        try {
          await api('logout', {});
          guard?.sessionChanged('logout');
          location.reload();
        } catch {
          status('Could not sign out. Retry or close this browser session.');
        }
      },
      'danger',
    ),
  );
  m.show();
};
addEventListener('beforeunload', (event) => {
  if (handle?.dirty?.() || handle?.saving?.()) {
    event.preventDefault();
    event.returnValue = true;
  }
});
addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload();
});
signIn().catch((e) => clear(e.message));
