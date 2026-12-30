import { compareBaseline } from './compare.js';
import { mount } from '../public/suite-roster.js';
import { schedule } from '../public/suite-roster-policy.js';
import { calculateQuotas, validateQuotaSettings } from '../public/roster-quota.js';
import { modal, el } from '../public/ui.js';

// Capture the file before any user edits. Only serialized data goes into subsequent copies.
const shell = document.documentElement.cloneNode(true);
const get = (id) => document.getElementById(id);
const state = get('state');
let ctx,
  mounted,
  dirty = false;

// Only carry the local roster schema forward from backups. The staff baseline
// flag controls relief eligibility and never identifies an external timetable.
function standaloneDay({ date, policy, staff, lessons, started, absences, assignments }) {
  const pick = (keys) => (row) =>
    Object.fromEntries(keys.filter((key) => Object.hasOwn(row, key)).map((key) => [key, row[key]]));
  return {
    date,
    policy,
    started,
    staff: staff.map(
      pick([
        'id',
        'name',
        'group',
        'available',
        'quota',
        'given',
        'entitlement',
        'annual',
        'baseline',
        'rotation',
      ]),
    ),
    lessons: lessons.map(pick(['id', 'teachers', 'className', 'periods', 'subject', 'venue', 'suspended'])),
    absences: absences.map(pick(['id', 'staff', 'periods', 'note'])),
    assignments: assignments.map(pick(['demandId', 'staffId', 'origin'])),
  };
}

function openDocument(payload) {
  const { format, date, data, quotaInputs } = payload;
  if (
    format !== 'gsis-stapler/2' ||
    !/^20\d\d-\d\d-\d\d$/.test(date) ||
    new Date(date).toISOString().slice(0, 10) !== date ||
    !data?.days ||
    !Array.isArray(data.runs)
  )
    throw Error('Choose a STAPLER JSON export.');
  const days = {};
  for (const [key, day] of Object.entries(data.days)) {
    if (key !== day.date) throw Error('Check the roster dates.');
    schedule(day);
    days[key] = standaloneDay(day);
  }
  if (data.policy)
    schedule({
      date,
      policy: data.policy,
      staff: [],
      lessons: [],
      assignments: [],
      absences: [],
      started: '',
    });
  if (data.quotaSettings) validateQuotaSettings(data.quotaSettings);
  if (quotaInputs) calculateQuotas(quotaInputs, data.quotaSettings);
  for (const r of data.runs)
    if (!r || !['id', 'date', 'at', 'mode', 'text'].every((k) => typeof r[k] === 'string'))
      throw Error('Invalid run records.');
  // A local editor has no account, credentials or remote storage.
  ctx = {
    offline: true,
    offlineDate: date,
    user: { email: 'offline', role: 'admin' },
    data: { days, runs: data.runs, policy: data.policy, quotaSettings: data.quotaSettings },
    quotaInputs,
    status: (message) => (get('status').textContent = message),
    async save(next) {
      ctx.data = { ...ctx.data, ...structuredClone(next) };
      dirty = true;
      state.classList.add('dirty');
      state.textContent = 'Unsaved changes. Save an HTML copy before closing.';
    },
  };
  mounted?.destroy();
  mounted = mount(get('content'), ctx);
  dirty = false;
  state.classList.remove('dirty');
  state.textContent = 'Private file. Changes stay in this tab until you save a copy.';
}
function download(asHTML) {
  const json = JSON.stringify({
    format: 'gsis-stapler/2',
    date: ctx.offlineDate,
    data: ctx.data,
    quotaInputs: ctx.quotaInputs,
  });
  shell.querySelector('#stapler-data').textContent = json.replaceAll('<', '\\u003c');
  const payload = asHTML ? '<!doctype html>\n' + shell.outerHTML : json;
  const a = el('a');
  a.href = URL.createObjectURL(
    new Blob([payload], { type: asHTML ? 'text/html;charset=utf-8' : 'application/json' }),
  );
  a.download = 'GSiS STAPLER ' + ctx.offlineDate + (asHTML ? '.html' : '.json');
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  dirty = false;
  state.classList.remove('dirty');
  state.textContent = 'Download requested. Check your saved copy before closing.';
}
get('save').onclick = () => download(true);
get('export').onclick = () => download(false);
get('compare').onclick = () =>
  compareBaseline(ctx.data.days[ctx.offlineDate] ?? { date: ctx.offlineDate, staff: [], lessons: [] });
get('print').onclick = () => window.print();
get('open').onclick = () => {
  const dialog = modal('Open STAPLER JSON');
  dialog.add(el('p', 'This replaces all dates in this tab. Save a copy first to keep current changes.'));
  const file = dialog.field('Choose a local backup', '', 'file');
  file.accept = '.json';
  dialog.submit('Open backup', async () => {
    const backup = file.files[0];
    if (!backup || backup.size > 32 * 1024 * 1024) throw Error('Select a STAPLER backup up to 32 MB.');
    openDocument(JSON.parse(await backup.text()));
  });
  dialog.show();
};
window.addEventListener('beforeunload', (event) => {
  if (dirty) {
    event.preventDefault();
    event.returnValue = true;
  }
});
openDocument(JSON.parse(get('stapler-data').textContent));
