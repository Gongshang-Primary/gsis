import { ascDay, standaloneDay } from './day.js';
import { exportStaplerDay } from '../public/roster-day-excel.js';
import { compareBaseline } from './compare.js';
import { mount } from '../public/suite-roster.js';
import { schedule } from '../public/suite-roster-policy.js';
import { calculateQuotas, validateQuotaSettings } from '../public/roster-quota.js';
import { button, modal, el } from '../public/ui.js';

// Capture the file before any user edits. Only serialized data goes into subsequent copies.
const shell = document.documentElement.cloneNode(true);
const get = (id) => document.getElementById(id);
const state = get('state');
let ctx,
  mounted,
  dirty = false;

function openDocument(payload) {
  const { format, date, data, quotaInputs } = payload;
  if (
    format !== 'gsis-stapler/2' ||
    !/^20\d\d-\d\d-\d\d$/.test(date) ||
    new Date(date).toISOString().slice(0, 10) !== date ||
    !data?.days || typeof data.days !== 'object' || Array.isArray(data.days) ||
    Object.keys(data.days).length === 0 ||
    !Array.isArray(data.runs)
  )
    throw Error('Choose a STAPLER JSON export.');
  const days = {};
  for (const [key, day] of Object.entries(data.days)) {
    if (key !== day.date) throw Error('Check the roster dates.');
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
  // Browsers can block or cancel downloads without notifying this page.
  // Any later edit replaces the status text and removes this confirmation.
  state.textContent = 'Download requested. Check your saved copy before closing. ';
  if (dirty) state.append(button('I verified my saved copy', () => {
    dirty = false;
    state.classList.remove('dirty');
    state.textContent = 'Saved copy verified.';
  }));
}
get('planExcel').onclick = async event => {
  const date = ctx.offlineDate, day = ctx.data.days[date];
  if (!day) return ctx.status('Add a timetable for '+date+' first.');
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await exportStaplerDay(standaloneDay(day));
  } catch (e) { ctx.status(e.message); }
  finally { button.disabled = false; }
};
get('asc').onclick = () => {
  const date = ctx.offlineDate;
  const dialog = modal('Import aSc · '+date,true);
  const current = ctx.data.days[date];
  if (current && (current.staff.length || current.lessons.length || current.absences.length ||
      current.assignments.length || current.started || current.manualNoCover?.length ||
      current.peerReservations?.length || current.recess?.activations.length) ||
      ctx.data.runs.some(r=>r.date===date)) {
    dialog.add(el('p','This date has a plan. Choose an unused date to import a copy.'));
    return dialog.show();
  }
  dialog.add(el('p','Copy only '+date+'. Check staff, availability and weekly R before allocating relief.'));
  const file = dialog.field('Teachers Summary','','file');
  file.accept = '.xls,.xlsx,.html,.htm';
  const week = el('select'), status = el('p');
  week.setAttribute('aria-label','Timetable week');
  week.hidden = true;
  status.setAttribute('role','status');
  dialog.add(week,status);
  let source, preview;
  function review() {
    preview = null;
    dialog.error.textContent = '';
    if (!source || !week.value) { status.textContent='Choose the timetable week.'; return; }
    try {
      preview = ascDay(source,date,week.value,current?.policy || ctx.data.policy);
      const count=(n,name)=>n+' '+name+(n===1?'':'s');
      status.textContent=[count(preview.staff.length,'teacher'),count(preview.lessons.length,'lesson'),date].join(' · ');
    } catch (e) { dialog.error.textContent=e.message; status.textContent=''; }
  }
  week.onchange=review;
  file.onchange=async()=>{
    const selected = file.files[0];
    source = preview = null;
    status.textContent='Reading…';
    dialog.error.textContent='';
    week.hidden=true;
    file.disabled=true;
    try {
      const model=await window.readStaplerAsc(selected);
      if (!file.isConnected) return;
      source=model;
      week.replaceChildren();
      if (model.layoutMode==='single-week') week.add(new Option('Single week','single'));
      else {
        week.add(new Option('Choose a week',''));
        week.add(new Option('Odd week','odd'));
        week.add(new Option('Even week','even'));
      }
      week.hidden=false;
      review();
    } catch(e) { dialog.error.textContent=e.message; status.textContent=''; }
    finally { file.disabled=false; }
  };
  dialog.submit('Use this day',async()=>{
    if (!preview) throw Error('Check the file and timetable week first.');
    if (ctx.offlineDate!==date || ctx.data.days[date]!==current) throw Error('Reopen this date.');
    await ctx.save({days:{...ctx.data.days,[date]:preview}});
    mounted.refresh();
    ctx.status('Saved in this tab. Check availability and weekly R in Staff.');
  });
  dialog.show();
};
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
