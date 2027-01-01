import { reportClockPanel } from './roster-report-hours.js';
import { schoolInterval } from './roster-period-time.js';
import { el, modal } from './ui.js';

function describe(period, instructions, proposal) {
  const parts = [];
  if (instructions) parts.push('instructions');
  if (proposal) parts.push(proposal.combine ? 'combination proposal' : 'cover proposal');
  return 'P' + period + ' · ' + parts.join(' and ');
}

// Keep the preview free of lesson text, private notes and colleague identities.
// A previous selection may still have drafts in this form, even after its
// lesson table closed or the user selected No relief instructions.
export function mergeImpact(saved, memory) {
  const keep = [], discard = [];
  const general = 'General note', omitted = 'No relief instructions selection';
  if (saved.generalNote) keep.push(general);
  if (saved.instructionsNA) keep.push(omitted);
  for (const item of saved.plan || []) {
    if (item.text || item.staffId) keep.push(describe(item.period, item.text, item.staffId && item));
  }
  const matches = (date,email) => date === saved.date && email === saved.email;
  let other = false;
  if (memory.scope === JSON.stringify([[saved.email],[saved.date]])) {
    if (memory.general?.trim()) discard.push(general);
    if (memory.omit) discard.push(omitted);
  } else if (memory.general?.trim() || memory.omit) other = true;
  for (const row of memory.personal?.values() || []) {
    if (matches(row.date,row.email)) discard.push('Note for this teacher and date');
    else other = true;
  }
  const keys = new Set([...(memory.notes?.keys() || []), ...(memory.choices?.keys() || [])]);
  for (const key of keys) {
    const [date,email,,period] = JSON.parse(key);
    if (matches(date,email)) discard.push(describe(period, memory.notes?.has(key), memory.choices?.get(key)));
    else other = true;
  }
  if (other) discard.push('Drafts for other teachers or dates');
  return {keep,discard};
}

export function reviewMerge({saved, input, merge, impact, timeLabel, starts, save}) {
  const dialog = modal('Review absence merge');
  const content = el('section',null,'report-review');
  const heading = el('strong', saved.email + ' · ' + saved.date);
  heading.tabIndex = -1;
  heading.autofocus = true;
  content.append(heading, el('p','Existing · ' + timeLabel(saved)), el('p','Requested · ' + timeLabel(input)),
    el('strong','After merge · ' + timeLabel(merge)));
  if (merge.periods) {
    const periods = merge.periods.filter(p => !saved.periods.includes(p));
    const added = periods.map(p => 'P' + p + ' (' + (schoolInterval(starts,p) || 'time unavailable') + ')');
    content.append(el('p','Adds only ' + added.join(', ') + '. Gaps stay out of this report.'),
      reportClockPanel(saved,starts));
  }
  const list = (title, items, style) => {
    const section = el('section',null,style);
    section.append(el('h3',title));
    for (const item of items) section.append(el('p',item));
    content.append(section);
  };
  if (impact.keep.length) list('Saved details kept',impact.keep);
  content.append(el('p','The reason and relief choice stay the same. This sends no requests and changes no confirmed duties.'));
  if (impact.discard.length) {
    list('Drafts that will be discarded',impact.discard,'ops-warning');
    const confirm = el('input');
    confirm.type = 'checkbox';
    confirm.required = true;
    const label = el('label',null,'check');
    label.append(confirm,el('span','Discard the listed drafts and save only the merged time.'));
    content.append(el('p','Cancel to keep your drafts. Choose Edit new report and restore your earlier selection to review them.'),
      el('p','After merging, enter any new notes or proposals separately on the saved report where available.'),label);
  }
  dialog.add(content);
  dialog.submit('Save merged absence',save);
  dialog.show();
  return dialog;
}
