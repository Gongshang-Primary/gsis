import { el, modal } from './ui.js';

export function pullLabel(last) {
  if (!last) return 'No saved Contacts pull';
  const time = new Intl.DateTimeFormat('en-SG', {
    timeZone: 'Asia/Singapore',
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(last.saved);
  return 'Last pull · Contacts revision ' + last.source + ' · ' + time + ' SGT';
}

function reviewRow(row) {
  const section = el('section');
  const title = el('strong', row.name);
  const choices = new Map();
  const warning = el('p', 'This status will clear affected assignments or reporting links.', 'error');
  section.append(title);
  if (row.roleLabel) section.append(el('span', 'Directory role · ' + row.roleLabel + ' · Label only'));
  if (row.newTeacher) section.append(el('span', 'New in draft · No current Contacts record'));
  if (row.previous !== undefined)
    section.append(el('span', 'Previous preferred name · ' + (row.previous || 'Blank')));
  if (row.name !== row.sourceName) section.append(el('span', 'Contacts timetable name · ' + row.sourceName));
  for (const field of row.fields) {
    const select = el('select');
    const name = { status: 'Status', basicName: 'Basic Name', appointmentId: 'Appointment' }[field.key];
    select.setAttribute('aria-label', row.name + ' · ' + name);
    select.add(new Option('Choose a value', ''));
    select.add(new Option('Keep draft · ' + field.saved, 'draft'));
    if (field.manual)
      section.append(
        el(
          'span',
          'Contacts · ' +
            field.incoming +
            '. Keep the draft or close and reconcile the appointment list first.',
        ),
      );
    else select.add(new Option('Use Contacts · ' + field.incoming, 'contacts'));
    select.value = field.choice;
    const label = el('label', name);
    label.append(select);
    section.append(label);
    choices.set(field.key, select);
    if (field.removes) {
      const notice = el('p', 'This appointment will remove the reporting link.', 'error');
      select.onchange = () => {
        notice.hidden = select.value !== 'contacts';
      };
      select.onchange();
      section.append(notice);
    }
    if (field.key === 'status' && row.removes) {
      select.onchange = () => {
        warning.hidden = select.value !== 'contacts';
      };
      select.onchange();
      section.append(warning);
    }
  }
  const preferred = el('input');
  preferred.maxLength = 150;
  preferred.value = row.preferred;
  preferred.setAttribute('aria-label', row.name + ' · Preferred Name');
  const label = el('label', 'Preferred Name');
  label.append(preferred);
  section.append(label);
  if (row.previous !== undefined || row.conflict || row.preferred !== row.incoming)
    section.append(el('span', 'Current Contacts preference · ' + (row.incoming || 'Blank')));
  const reviewed = el('input');
  if (row.conflict) {
    reviewed.type = 'checkbox';
    const check = el('label', 'I reviewed the changed preferred name for ' + row.name);
    check.prepend(reviewed);
    section.append(check);
  }
  return {
    section,
    attention: !!(
      row.roleLabel ||
      row.newTeacher ||
      row.previous !== undefined ||
      row.fields.length ||
      row.name !== row.sourceName ||
      row.conflict ||
      row.preferred !== row.incoming
    ),
    read() {
      const fields = {};
      for (const [key, select] of choices) {
        if (!select.value) {
          select.focus();
          throw Error('Choose the draft or Contacts value for ' + row.name + '.');
        }
        fields[key] = select.value;
      }
      if (row.conflict && !reviewed.checked) {
        reviewed.focus();
        throw Error('Check the preferred name for ' + row.name + '.');
      }
      return { id: row.id, fields, preferred: preferred.value, reviewed: reviewed.checked };
    },
    removes: () =>
      (row.removes && choices.get('status')?.value === 'contacts') ||
      row.fields.some((field) => field.removes && choices.get(field.key)?.value === 'contacts'),
    name: row.name,
  };
}

export function reviewPull(ctx, target, review, stale) {
  const dialog = modal('Pull latest Contacts', true);
  const summary = el('p', pullLabel(review.last) + ' · Latest revision ' + review.source.revision);
  const rows = review.rows.map(reviewRow);
  const compare = el('div', null, 'contact-pull');
  const unchanged = el('details');
  const same = rows.filter((row) => !row.attention).length;
  unchanged.append(el('summary', 'Other matches · ' + same + ' · Review preferred names'));
  for (const row of rows) (row.attention ? compare : unchanged).append(row.section);
  if (same) compare.append(unchanged);
  const message = el(
    'p',
    'Review · ' +
      (rows.length - review.draftOnly) +
      ' matched · ' +
      review.draftOnly +
      ' only in draft · ' +
      review.unlinked +
      ' only in Contacts',
  );
  message.setAttribute('role', 'status');
  dialog.add(
    summary,
    message,
    el(
      'div',
      'Save updates this draft only. Preferred names stay in the review until publication. Use Add from Contacts for missing teachers.',
    ),
    compare,
  );
  let pending;
  const submit = dialog.submit('Save pull to draft', async () => {
    if (!pending) {
      if (stale()) throw Error('The draft or access changed. Close and pull again.');
      const decisions = rows.map((row) => row.read());
      const leaving = rows.filter((row) => row.removes()).map((row) => row.name);
      if (
        leaving.length &&
        !confirm('Clear affected assignments and reporting links for ' + leaving.join(', ') + '?')
      )
        throw Error('Assignments retained. Review status before saving.');
      pending = {
        ...target,
        source: review.source,
        decisions,
        operationId: crypto.randomUUID(),
        ...(leaving.length && { clearAssignmentsRevision: target.revision }),
      };
      for (const field of compare.querySelectorAll('input, select')) field.disabled = true;
    }
    message.textContent = 'Applying your choices to the saved draft…';
    dialog.error.textContent = '';
    try {
      const state = await ctx.mutate('pull-contacts', pending);
      const receipt = state?.pullReceipt;
      if (
        receipt?.plan !== target.id ||
        receipt.source !== review.source.revision ||
        receipt.matched !== rows.length - review.draftOnly ||
        (receipt.draftOnly ?? 0) !== review.draftOnly ||
        receipt.revision !== target.revision + 1 ||
        !receipt.saved
      )
        throw Error('Could not verify the saved pull.');
      ctx.status('Saved to draft · ' + pullLabel(receipt));
    } catch (error) {
      message.textContent = 'Save unconfirmed. Retry the same choices or close and compare again.';
      submit.textContent = 'Retry save';
      throw error;
    }
  });
  dialog.show();
}
