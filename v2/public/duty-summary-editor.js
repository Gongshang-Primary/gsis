import { el, button, modal } from './ui.js';
import { classicSummaryTimes, normalizeSummaryTimes } from './duty-summary-times.js';

const phases = ['evening','morning'];
const name = { evening:'Previous evening', morning:'Morning' };
const list = values => values.join(', ') || 'Off';

export function summaryReadout(times) {
  const out = el('div');
  for (const phase of phases) {
    const row = el('p');
    row.append(el('strong',name[phase]+' · '),list(times[phase]));
    out.append(row);
  }
  return out;
}

export async function editSummaryTimes(ctx, status) {
  const dialog = modal('Duty SMC WhatsApp summaries');
  const loading = el('p','Checking the current schedule…');
  dialog.add(loading);
  dialog.show();
  let state;
  try {
    state = await ctx.whatsapp('summaryTimes');
  } catch (error) {
    loading.remove();
    dialog.error.textContent = error.message;
    return;
  }
  if (!loading.isConnected) return;
  loading.remove();
  const checks = [
    !state.enabled && 'Automatic dispatch is off.',
    !state.ready && 'WhatsApp credentials are missing.',
    !state.evening && 'The evening category is off.',
    !state.morning && 'The morning category is off.',
  ].filter(Boolean);
  dialog.add(el('p','Singapore time · All dates. Only the assigned duty officers receive summaries. Closed days are skipped. The 06:30 final outcome stays separate.'));
  if (checks.length) dialog.add(el('p',checks.join(' ')+' Review WhatsApp settings separately.','warning'));
  dialog.add(el('p','Separate times with commas or spaces. Leave a field empty to switch off its checks.'));
  const fields = {}, editor = el('div'), review = el('div');
  const clear = () => {
    dialog.error.textContent='';
    for (const input of Object.values(fields)) input.removeAttribute('aria-invalid');
  };
  for (const phase of phases) {
    const label = el('label',name[phase] + (phase === 'evening'
      ? ' · 16:00 to 23:59 for tomorrow' : ' · 00:00 to 06:29 for today'));
    const input = fields[phase] = el('textarea');
    input.rows = phase === 'evening' ? 3 : 2;
    input.spellcheck = false;
    input.value = state.smcSummaryTimes[phase].join(', ');
    input.oninput = clear;
    label.append(input);
    editor.append(label);
  }
  editor.append(button('Restore default summary times',()=>{
    const defaults = classicSummaryTimes();
    for (const phase of phases) fields[phase].value = defaults[phase].join(', ');
    clear();
    fields.evening.focus();
  }),el('p','Classic defaults include 21:30, 05:30 and 06:29. Review before saving.'));
  dialog.add(editor,review);
  const cancel = dialog.actions.firstElementChild;
  cancel.textContent = 'Cancel changes';
  const next = button('Review times',reviewChanges,'primary');
  const back = button('Back to times',()=>{
    clear();
    showEditor(true);
    fields.evening.focus();
  });
  let draft;
  dialog.actions.append(next,back);
  const save = dialog.submit('Save summary times',async()=>{
    if (!draft || !editor.hidden) throw Error('Review the times before saving.');
    const saved = await ctx.whatsapp('saveSummaryTimes',{revision:state.revision,smcSummaryTimes:draft});
    status.textContent = 'Saved for all dates. Evening · '+list(saved.smcSummaryTimes.evening)+'. Morning · '+list(saved.smcSummaryTimes.morning)+'.';
  },'Cancel changes');
  function showEditor(editing) {
    editor.hidden = next.hidden = !editing;
    back.hidden = save.hidden = review.hidden = editing;
    if (editing) draft = null;
  }
  function reviewChanges() {
    clear();
    try {
      draft = normalizeSummaryTimes(Object.fromEntries(phases.map(phase=>
        [phase,fields[phase].value.split(/[,\s]+/).filter(Boolean)])));
    } catch (error) {
      const input = fields[error.phase];
      input.setAttribute('aria-invalid','true');
      input.focus();
      dialog.error.textContent = error.message;
      return;
    }
    if (JSON.stringify(draft) === JSON.stringify(state.smcSummaryTimes)) {
      dialog.error.textContent = 'These times are already in use.';
      return;
    }
    review.replaceChildren(el('h3',state.custom ? 'Current times' : 'Current V2 defaults'),
      summaryReadout(state.smcSummaryTimes),el('h3','Proposed times'),summaryReadout(draft),
      el('p','Saving cancels queued summaries and retry options for removed times. Other settings stay as they are. Saving sends no message.'));
    showEditor(false);
    back.focus();
  }
  showEditor(true);
  fields.evening.focus();
}
