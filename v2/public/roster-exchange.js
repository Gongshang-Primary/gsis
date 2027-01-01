import { instructionDelivery, noteCounter } from './roster-note-field.js';
import { enhanceStaffSelect } from './staff-picker.js';
import { button, el, modal } from './ui.js';
import { actions, confirmAction, pick } from './suite-calendar-ui.js';
import { periods as lessonPeriods } from './suite-roster-policy.js';
import { schoolInterval } from './roster-period-time.js';
import { publicationLabel } from './roster-publication-label.js';
import { installTableScroll } from './table.js';

function coverLabel(row) {
  return [row.label, row.venue || 'Venue not recorded', row.time || 'Time not recorded'].join(' · ');
}

export function dutyTime(period, duty, starts) {
  const published = duty?.periodTimes?.[period], earlier = duty?.earlierHours?.[period];
  if (published) return earlier && !duty.acknowledged ? 'Now ' + published + ' · Earlier ' + earlier : published;
  const current = !duty?.periodTimes && schoolInterval(starts,period);
  return current ? current + ' · Current reference only' : 'Time not recorded';
}

export function changedHours(duty, starts) {
  return (duty.periods || []).some(({period}) => {
    const saved = duty.periodTimes?.[period], current = schoolInterval(starts,period);
    return saved && current && current !== saved;
  });
}

const stamp = new Intl.DateTimeFormat('en-SG', {
  timeZone:'Asia/Singapore', dateStyle:'medium', timeStyle:'short',
});
export function publicationText(duty) {
  return publicationLabel({id:duty.publication, publishedAt:duty.publishedAt});
}

export function receiptText(duty) {
  if (!(duty.acknowledgedAt > 0) || !Number.isFinite(new Date(duty.acknowledgedAt).getTime()))
    return 'You have acknowledged these duties.';
  const earlier = duty.acknowledgedAt < duty.publishedAt;
  return 'Acknowledged ' + stamp.format(duty.acknowledgedAt) + ' SGT' +
    (earlier ? ' · Receipt carried over from an earlier publication.' : '');
}

export const dutyAuthor = row => (row.assignedBy || 'Not recorded') + (row.combined ? ' · Combined' : '');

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
    const heading = [p.fromName, coverLabel(p), (p.combine ? 'Combine with ' : 'Cover by ') + p.toName,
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

function responseControls(row, date, save) {
  if (row.status !== 'pending') return '';
  const summary = ['Relief cover', date, coverLabel(row), row.incoming ? row.from : row.to].join(' · ');
  if (!row.incoming)
    return row.mine ? button('Withdraw', () => confirmAction('Withdraw request?', summary, 'Withdraw',
      () => save('withdraw', row.id, {}, 'Request withdrawn.'))) : '';
  const accept = button('Accept', () => confirmAction('Accept request?',
    summary + '. Duty officers can change cover before publication.', 'Accept',
    () => save('accept', row.id, {}, 'Request accepted. Check My Relief Duties after publication.')), 'primary');
  const decline = button('Decline', () => {
    const dialog = modal('Decline request?');
    const field = el('label', 'Reason for declining');
    const input = el('textarea');
    input.required = true;
    input.maxLength = 2000;
    input.rows = 3;
    field.append(input);
    dialog.add(el('strong', summary), field, el('p', row.unverifiedRequester
      ? 'This older request has no verified sender account. Only you can see the reason.'
      : 'Only you and the requesting teacher can see the reason.'));
    dialog.submit('Decline', () => {
      const reason = input.value.trim();
      if (!reason) throw Error('Enter a reason for declining.');
      return save('decline', row.id, { reason }, 'Request declined.');
    });
    dialog.show();
  });
  return actions(accept, decline);
}

function requestStatus(row) {
  const status = el('div', row.status);
  if (row.reason) status.append(instructionNote({ instruction: row.reason }));
  return status;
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
    text.value = block.instruction || '';
    label.append(text, noteCounter(text).counter);
    dialog.add(
      el('strong', coverLabel(block)),
      label,
      el(
        'p',
        'The published relief teacher can read this in Roster and may receive it by WhatsApp. '+instructionDelivery+' Leave blank to clear.',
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
      el('strong', coverLabel(block)),
      label,
      el('p', 'Duty officers can change accepted cover before publication.'),
    );
    dialog.submit('Send request', () =>
      save('ask', block.id, { recipientId: teacher.value }, 'Cover requested.'),
    );
    dialog.show();
  }
  if (state.requests) {
    if (!requests.length) ui.tools.append(el('p', 'No cover requests for this date.'));
    const table = ui.render('Cover requests', requests, [
      ['label', 'Lesson', undefined, coverLabel],
      ['from', 'From'],
      ['to', 'To'],
      ['status', 'Status', requestStatus],
      ['actions', 'Action', (row) => responseControls(row, date, save)],
    ]);
    focusIncomingRequest(table.records, state, date);
    return table;
  }
  if (!blocks.length) ui.tools.append(el('p', 'No lessons available for this date.'));
  ui.render('My lessons', blocks, [
    ['label', 'Lesson', undefined, coverLabel],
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

// Only the current visible publication for each date is eligible. No drafts,
// superseded publications or other teachers' requests belong here.
export function myReliefDuties({ ui, ctx, date, today, render, request, personalDuties }) {
  const dates = Object.keys(ctx.waDuties || {}).filter(day => ctx.waDuties[day]?.periods?.length).sort();
  const content = el('div', null, 'ops-page');
  const periods = day => [...(ctx.waDuties?.[day]?.periods || [])].sort((a,b) => a.period - b.period);
  const time = (day, row) => dutyTime(row.period, ctx.waDuties[day], ctx.periodStarts);
  const sheet = button('View ' + date + ' as a table', () => {
    sheet.replaceWith(button('All duties', () => render()));
    personalDuties(date);
    const rows = periods(date).map((row, id) => ({...row, id, time:time(date,row), assignedBy:dutyAuthor(row),
      venue:row.venue || 'Venue not recorded'}));
    ui.render('My Relief Duties', rows, [
      ['period','Period'], ['time','Time'], ['className','Class / TG'], ['subject','Subject'],
      ['venue','Venue'], ['assignedBy','Assigned by'], ['instruction','Instructions',instructionNote],
    ]);
    ctx.status([rows.length + ' published periods', date, rows.length && publicationText(ctx.waDuties[date])]
      .filter(Boolean).join(' · '));
  });
  ui.tools.append(button('Request relief', request), sheet);
  // V2 receipts cover one exact publication. Review each date separately,
  // including any instructions, even when several updates are waiting.
  function receipts(title, days) {
    if (!days.length) return;
    const panel = el('details');
    panel.style.overflowWrap = 'anywhere';
    panel.append(el('summary', title + ' · ' + days.length),
      el('p','Only the latest visible duties for each date are listed.','hint'));
    let offset = 0;
    const more = button('Show more dates', show);
    function show() {
      more.remove();
      for (const day of days.slice(offset,offset+30)) {
        const duty = ctx.waDuties[day], item = el('article');
        personalDuties(day, item, 'Review ' + day);
        item.append(' · ' + periods(day).map(row => 'P' + row.period).join(', '),
          el('div', duty.acknowledged ? receiptText(duty) : publicationText(duty)));
        panel.append(item);
      }
      offset += 30;
      if (offset < days.length) panel.append(more);
    }
    panel.ontoggle = () => { if (panel.open && !offset) show(); };
    content.append(panel);
  }
  if (typeof ctx.whatsapp === 'function') {
    const pending = dates.filter(day => !ctx.waDuties[day].acknowledged);
    if (dates.length && !pending.length) content.append(el('p','All visible duties acknowledged.','hint'));
    receipts('Updates to acknowledge', [...pending.filter(day => day >= today), ...pending.filter(day => day < today).reverse()]);
    receipts('Acknowledgement history', dates.filter(day => ctx.waDuties[day].acknowledged).reverse());
  }
  function section(title, empty, items) {
    const host = el('section');
    host.append(el('h3', title));
    if (!items.length) host.append(el('p', empty, 'hint'));
    content.append(host);
    return host;
  }
  function duties(title, empty, days) {
    const host = section(title, empty, days);
    if (!days.length) return;
    const wrap = el('div', null, 'table-scroll'), table = el('table', null, 'ops-record-table');
    const heading = table.createTHead().insertRow();
    for (const label of ['Date', 'Period and time', 'Class / TG / venue', 'Assigned by', 'Relief instructions'])
      heading.append(el('th', label));
    for (const day of days) {
      const body = table.createTBody();
      const rows = periods(day);
      for (const [index, row] of rows.entries()) {
        const tr = body.insertRow();
        if (!index) {
          const cell = tr.insertCell();
          cell.rowSpan = rows.length;
          cell.style.overflowWrap = 'anywhere';
          cell.append(el('strong', day), el('br'));
          cell.append(el('small', publicationText(ctx.waDuties[day]), 'hint'), el('br'));
          personalDuties(day, cell);
        }
        tr.insertCell().append(el('strong', 'P' + row.period), el('br'), time(day,row));
        const lesson = tr.insertCell();
        lesson.append(el('span', [row.className, row.subject, row.venue].filter(Boolean).join(' · ')));
        if (!row.venue) lesson.append(el('br'), el('small','Venue not recorded','hint'));
        tr.insertCell().textContent = dutyAuthor(row);
        tr.insertCell().append(instructionNote(row));
      }
    }
    wrap.append(table);
    installTableScroll(wrap, table);
    host.append(wrap);
  }
  duties('Today · ' + today, 'No relief duties assigned for today.', dates.filter(day => day === today));
  duties('Upcoming', 'No published upcoming duties.', dates.filter(day => day > today));
  duties('Past duties', 'No past duties.', dates.filter(day => day < today).reverse());
  const records = Object.entries(ctx.exchange || {}).flatMap(([day, entry]) =>
    (entry.requests || []).filter(r => r.incoming || r.mine).map(r => ({...r, date:day})));
  records.sort((a,b) => Number(b.status === 'pending') - Number(a.status === 'pending') ||
    (a.status === 'pending' ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date)));
  function requests(title, empty, rows) {
    const host = section(title, empty, rows);
    for (const row of rows) {
      const item = el('article');
      item.append(el('strong', row.incoming ? row.from : row.to), ' · ' + row.date + ' · ' + coverLabel(row),
        requestStatus(row), responseControls(row, row.date, async (action,id,values,message) => {
          if (!item.isConnected) throw Error('Open the request again.');
          await ctx.save({ lessonAction:{ date:row.date, action, id, ...values } });
          if (!item.isConnected) return;
          render();
          ctx.status(message);
        }));
      host.append(item);
    }
  }
  requests('Colleagues’ relief requests', 'No colleague requests.', records.filter(r => r.incoming));
  requests('Requests you sent', 'No requests sent.', records.filter(r => r.mine));
  ui.showContent(content);
  if (ctx.teacherPattern) personalTimetable(content, ctx, today);
  ctx.status(dates.length + ' dates with published duties · ' +
    records.filter(r => r.incoming && r.status === 'pending').length + ' awaiting your reply');
}

export function personalTimetable(content, ctx, date, expected = ctx.waDuties?.[date]?.publication) {
  const host = el('section'), body = el('div');
  const revision = ctx.revision, owner = ctx.user?.email;
  host.append(el('h3', 'Your timetable · ' + date), body);
  content.prepend(host);
  async function load() {
    body.replaceChildren(el('p','Loading your published timetable…','hint'));
    try {
      const {day, publication} = await ctx.teacherPattern(date, undefined, 'mine');
      if (!host.isConnected) return;
      const duty = ctx.waDuties?.[date];
      if (!day || day.date !== date)
        return body.replaceChildren(el('p','No published timetable is linked to your account for this date.','hint'));
      if (ctx.revision !== revision || ctx.user?.email !== owner ||
          duty?.publication !== expected || (expected && publication !== expected))
        return body.replaceChildren(el('p','The roster changed. Refresh before comparing your timetable.','hint'));
      const wrap = el('div', null, 'table-scroll'), table = el('table', null, 'ops-record-table');
      const header = table.createTHead().insertRow();
      header.append(el('th', 'Period'));
      const grid = table.createTBody();
      function row(label) {
        const tr = grid.insertRow();
        tr.append(el('th',label));
        return tr;
      }
      const baseline = day.baseline && row('Baseline');
      const published = row('Published');
      const relief = row('Relief');
      const label = item => [item.suspended && 'Suspended',item.groupOnly && 'TG',item.className,
        item.subject,item.venue,item.combined && 'Combined'].filter(Boolean).join(' · ');
      function lessons(list) {
        const slots = new Map();
        for (const lesson of list || []) for (const n of lessonPeriods(lesson.periods)) {
          if (!slots.has(n)) slots.set(n, []);
          slots.get(n).push(label(lesson));
        }
        return slots;
      }
      const original = lessons(day.baseline), current = lessons(day.lessons);
      const last = Math.max(16,...day.absent,...original.keys(),...current.keys(),...(duty?.periods || []).map(r=>r.period));
      for (let n=0; n<=last; n++) {
        const cell = el('th','P' + n);
        cell.style.minWidth = '120px';
        cell.append(el('br'),el('small',dutyTime(n,duty,ctx.periodStarts)));
        header.append(cell);
        if (baseline) baseline.insertCell().textContent = original.get(n)?.join(' / ') || '';
        published.insertCell().textContent = day.absent.includes(n) ? 'Absent' : current.get(n)?.join(' / ') || '';
        relief.insertCell().textContent = (duty?.periods || []).filter(r=>r.period===n).map(label).join(' / ');
      }
      wrap.append(table);
      body.replaceChildren(wrap);
      installTableScroll(wrap,table);
    } catch {
      if (host.isConnected) body.replaceChildren(el('p','The timetable could not load.','hint'),
        button('Retry timetable', load));
    }
  }
  load();
}
