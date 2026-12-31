import { enhanceStaffSelect } from './staff-picker.js';
import { button, el, modal } from './ui.js';
import { actions, confirmAction, pick } from './suite-calendar-ui.js';

export function instructionNote(row) {
  const note = el('div', row.instruction || '');
  note.style.whiteSpace = 'pre-wrap';
  note.style.overflowWrap = 'anywhere';
  return note;
}

// Land on the linked row once. An action still requires an explicit choice
// and confirmation. Never move focus to an Accept or Decline button.
export function focusIncomingRequest(records, state, date) {
  const id = state.focusRequestId;
  delete state.focusRequestId;
  if (!id || date !== state.date) return;
  for (const [request, row] of records) {
    if (request.id !== id || !request.incoming) continue;
    row.tabIndex = -1;
    row.scrollIntoView({ block: 'center', inline: 'nearest' });
    row.focus({ preventScroll: true });
    return;
  }
}

export function lessonCover({ ui, ctx, date, state, render }) {
  const { blocks = [], requests = [] } = ctx.exchange[date] || {};
  const waiting = requests.filter((r) => r.incoming && r.status === 'pending').length;
  if (state.date !== date) {
    delete state.focusRequestId;
    state.date = date;
    state.requests = waiting > 0 || (!blocks.length && requests.length > 0);
  }
  if (location.hash === '#Requests') {
    state.requests = true;
    history.replaceState(null, '', '#Lesson%20cover');
  }
  const switcher = (label, showRequests) => {
    const selected = showRequests === state.requests;
    const tab = button(
      label,
      () => {
        state.requests = showRequests;
        render();
      },
      selected ? 'primary' : '',
    );
    tab.setAttribute('aria-pressed', String(selected));
    return tab;
  };
  ui.tools.append(
    actions(
      switcher('My lessons · ' + blocks.length, false),
      switcher('Cover requests · ' + requests.length, true),
    ),
  );
  const status = waiting
    ? waiting + (waiting === 1 ? ' request needs' : ' requests need') + ' your reply'
    : date;
  ctx.status(status);
  async function save(action, id, values, message) {
    if (!ui.tools.isConnected) throw Error('Open the lesson again.');
    await ctx.save({ lessonAction: { date, action, id, ...values } });
    if (!ui.tools.isConnected) return;
    state.requests = action !== 'instruct';
    render();
    ctx.status(message);
  }
  function instruct(block) {
    const dialog = modal('Lesson instructions');
    const label = el('label', 'Instructions');
    const text = el('textarea');
    text.rows = 5;
    text.maxLength = 500;
    text.value = block.instruction || '';
    const count = el('small');
    text.oninput = () => {
      count.textContent = text.value.length + ' / 500';
    };
    text.oninput();
    label.append(text, count);
    dialog.add(
      el('strong', block.label),
      label,
      el(
        'p',
        'The published relief teacher can read this in Roster and may receive it by WhatsApp. Leave blank to clear.',
      ),
    );
    dialog.submit('Save instructions', () =>
      save('instruct', block.id, { text: text.value.trim() }, 'Instructions saved.'),
    );
    dialog.show();
  }
  function ask(block) {
    const dialog = modal('Ask a colleague');
    const teacher = pick(
      'Colleague',
      [['', 'Choose a colleague'], ...block.choices.map(({ id, name }) => [id, name])],
      '',
    );
    teacher.required = true;
    const label = el('label', 'Colleague');
    label.append(teacher);
    enhanceStaffSelect(teacher);
    dialog.add(
      el('strong', block.label),
      label,
      el('p', 'Duty officers can change accepted cover before publication.'),
    );
    dialog.submit('Send request', () =>
      save('ask', block.id, { recipientId: teacher.value }, 'Cover requested.'),
    );
    dialog.show();
  }
  function respond(row, action, label, message) {
    const other = row.incoming ? row.from : row.to;
    return button(
      label,
      () =>
        confirmAction(
          label + ' request?',
          row.label +
            ' · ' +
            other +
            (action === 'accept' ? '. Duty officers can change cover before publication.' : ''),
          label,
          () => save(action, row.id, {}, message),
        ),
      action === 'accept' ? 'primary' : '',
    );
  }
  if (state.requests) {
    if (!requests.length) ui.tools.append(el('p', 'No cover requests for this date.'));
    const table = ui.render('Cover requests', requests, [
      ['label', 'Lesson'],
      ['from', 'From'],
      ['to', 'To'],
      ['status', 'Status'],
      [
        'actions',
        'Action',
        (row) => {
          if (row.status !== 'pending') return '';
          if (row.incoming)
            return actions(
              respond(
                row,
                'accept',
                'Accept',
                'Request accepted. Check My Relief Duties after publication.',
              ),
              respond(row, 'decline', 'Decline', 'Request declined.'),
            );
          return row.mine ? respond(row, 'withdraw', 'Withdraw', 'Request withdrawn.') : '';
        },
      ],
    ]);
    focusIncomingRequest(table.records, state, date);
    return table;
  }
  if (!blocks.length) ui.tools.append(el('p', 'No lessons available for this date.'));
  ui.render('My lessons', blocks, [
    ['label', 'Lesson'],
    [
      'actions',
      'Action',
      (row) =>
        actions(
          row.choices?.length ? button('Ask a colleague', () => ask(row)) : null,
          button(row.instruction ? 'Edit instructions' : 'Add instructions', () => instruct(row)),
        ),
    ],
    ['instruction', 'Instructions', instructionNote],
  ]);
}
