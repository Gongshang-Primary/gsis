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

// The opaque link selects a single current demand. It never applies an
// assignment or sends a request, even when a proposal is ready.
export function proposalPanel(host, ctx, date, { schedule, state, render } = {}) {
  const proposals = ctx.exchange?.[date]?.proposals || [];
  if (schedule && state) {
    const url = new URL(location.href);
    const id = url.searchParams.get('proposal');
    if (id && url.searchParams.get('date') === date) {
      const target = proposals.find(p => p.id === id && p.from && p.demandId);
      const current = target && schedule.demands.some(d => !d.retainedOnly && d.id === target.demandId &&
        d.period === target.period && d.absentStaffIds.includes(target.from));
      if (current) Object.assign(state, { date, id: target.from, period: target.period });
      else {
        const alert = el('p', 'This proposal no longer matches a lesson. Check the current timetable.');
        alert.setAttribute('role', 'alert');
        host.append(alert);
      }
      url.searchParams.delete('proposal');
      history.replaceState(history.state, '', url);
    }
  }
  if (!proposals.length) return;
  const section = el('section');
  section.append(el('h3', 'Proposed arrangements · ' + date));
  for (const p of proposals) {
    const item = el('article');
    const heading = [p.fromName, p.label, (p.combine ? 'Combine with ' : 'Cover by ') + p.toName,
      p.colleagueLesson].filter(Boolean).join(' · ');
    item.append(el('strong', heading), el('p', p.reason));
    if (p.atConfirmation && p.atConfirmation.outcome !== p.outcome)
      item.append(el('small', 'At confirmation · ' + p.atConfirmation.reason), el('br'));
    function link(title, path) {
      const a = el('a', title);
      a.href = '?date=' + encodeURIComponent(date) + path;
      item.append(a, ' ');
    }
    if (p.from && p.demandId)
      link('Assign Relief · P' + p.period, '&proposal=' + encodeURIComponent(p.id) + '#assignRelief');
    if (!p.combine && p.outcome === 'ready') {
      const label = 'Review request for P' + p.period;
      if (!render) link(label, '#Lesson%20cover');
      else item.append(button(label, () =>
        confirmAction('Send cover request?', date + ' · ' + heading + '. The colleague must reply.',
          'Send request', async () => {
            if (!item.isConnected) throw Error('Open the proposal again.');
            await ctx.save({ lessonAction: { date, id: p.id, action: 'requestProposal' } });
            if (!item.isConnected) return;
            render();
            ctx.status('Request saved. Awaiting a reply.');
          })));
    }
    section.append(item);
  }
  host.append(section);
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
  proposalPanel(ui.tools, ctx, date, { render });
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
