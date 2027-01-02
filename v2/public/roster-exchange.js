import { cancellationCard, cancellationHistory, currentCancellations } from './roster-cancellations.js';
import { instructionDelivery, noteCounter } from './roster-note-field.js';
import { enhanceStaffSelect } from './staff-picker.js';
import { button, el, modal } from './ui.js';
import { actions, confirmAction, pick } from './suite-calendar-ui.js';
import { dateLabel, personalTimetable } from './roster-personal-timetable.js';
import { schoolInterval } from './roster-period-time.js';
import { publicationLabel } from './roster-publication-label.js';
import { personalHistoryPanel } from './roster-personal-history.js';
import { archiveLink } from './roster-archive.js';
import { assignmentDetails, personalDutyTable } from './roster-personal-duties.js';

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
    if (request.id !== id || !request.incoming || request.status !== 'pending') continue;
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
        confirmAction('Send cover request?', date + ' · ' + heading + '. The colleague must reply. '+reservation(p),
          'Send request', async () => {
            if (!item.isConnected) throw Error('Open the proposal again.');
            const saved=await ctx.save({ lessonAction: { date, id: p.id, action: 'requestProposal' } });
            if (!item.isConnected) return;
            render();
            ctx.status(saved?.warning || 'Request saved. Awaiting a reply.');
          })));
    }
    section.append(item);
  }
  host.append(section);
}

const deadline = new Intl.DateTimeFormat('en-GB', {
  timeZone:'Asia/Singapore', day:'numeric', month:'short', hour:'2-digit', minute:'2-digit', hourCycle:'h23',
});
const expired = row => Number.isFinite(row.expiresAt) && Date.now() >= row.expiresAt;
function reservation(row) {
  if (!Number.isFinite(row.reserveUntil)) return '';
  return Date.now()<row.reserveUntil ?
    'Held from Auto until '+deadline.format(row.reserveUntil)+' SGT.' :
    'No hold on Auto. A colleague can accept only while the lesson is unfilled and has not started.';
}
const cutoff = row => Number.isFinite(row.expiresAt)
  ? (row.incoming ? 'Reply before ' : 'Replies close at ') + deadline.format(row.expiresAt) + ' SGT' : '';
const expiredMessage = 'This request has expired. Close this window to review your duties.';

// These rows belong to this view only. Leave the server snapshot and any
// open draft alone when a bell or a return from a sleeping tab ends an offer.
function requestView(row) {
  return {...row, status:row.status==='pending' && expired(row) ? 'expired' : row.status};
}

function watchCutoffs(rows, watch, changed) {
  const pending=rows.filter(row=>row.status==='pending' && Number.isFinite(row.expiresAt));
  if (!pending.length) return;
  watch?.(()=>{
    let next=Infinity, retired=false;
    for (const row of pending) {
      if (row.status!=='pending') continue;
      if (!expired(row)) {
        next=Math.min(next,row.expiresAt);
        if (Number.isFinite(row.reserveUntil)) {
          if (Date.now()<row.reserveUntil) next=Math.min(next,row.reserveUntil);
          else {
            for (const node of [row.holdNode,row.dialogHold]) if (node) node.textContent=reservation(row);
          }
        }
        continue;
      }
      row.status='expired';
      if (row.statusNode) row.statusNode.textContent='expired';
      row.controls?.remove();
      if (row.dialog?.actions.isConnected) {
        row.dialog.error.textContent=expiredMessage;
        row.dialog.actions.lastElementChild.disabled=true;
      }
      retired=true;
    }
    if (retired) changed();
    return next;
  });
}

function responseControls(row, date, save) {
  if (row.status !== 'pending' || !(row.incoming || row.mine)) return '';
  const summary = ['Relief cover', date, coverLabel(row), row.incoming ? row.from : row.to].join(' · ');
  function choice(label,message) {
    return button(label,()=>{
      const dialog = modal(label+' request?');
      row.dialog=dialog;
      dialog.add(el('strong',summary));
      if (cutoff(row)) dialog.add(el('p',cutoff(row)));
      if (reservation(row)) {
        row.dialogHold=el('p',reservation(row));
        dialog.add(row.dialogHold);
      }
      if (label==='Accept') {
        const cost = Number.isInteger(row.reliefCharge)
          ? 'This cover uses '+row.reliefCharge+' R from your weekly balance.'
          : 'This cover counts towards your weekly R balance.';
        dialog.add(el('p',cost+' Your remaining R can fall below zero. Duty officers can change cover before publication.'));
      }
      let input;
      if (label==='Decline') {
        const field = el('label', 'Reason for declining');
        input = el('textarea');
        input.required = true;
        input.maxLength = 2000;
        input.rows = 3;
        field.append(input);
        dialog.add(field, el('p', row.unverifiedRequester
          ? 'This older request has no verified sender account. Only you can see the reason.'
          : 'Only you and the requesting teacher can see the reason.'));
      }
      dialog.submit(label,()=>{
        if (expired(row) || row.status!=='pending') throw Error(expiredMessage);
        const reason=input?.value.trim();
        if (input && !reason) throw Error('Enter a reason for declining.');
        return save(label.toLowerCase(), row.id, reason ? {reason} : {}, message);
      });
      dialog.show();
    },label==='Accept' ? 'primary' : '');
  }
  row.controls = row.incoming ? actions(
    choice('Accept','Request accepted. Check My Relief Duties after publication.'),
    choice('Decline','Request declined.')) : choice('Withdraw','Request withdrawn.');
  return row.controls;
}

function requestStatus(row) {
  const status = el('div', row.retainedPeriods?.length ?
    'Agreement partly replaced · Remaining periods '+row.retainedPeriods.map(p=>'P'+p).join(', ') : row.status);
  if (row.status==='replaced') {
    if (!row.retainedPeriods?.length) status.textContent='Agreement replaced';
    status.append(el('br'),el('small','Check My Relief Duties for published cover.'));
  }
  if (row.status==='pending' && cutoff(row)) {
    row.statusNode=status;
    status.append(el('br'),el('small',cutoff(row)));
    if (reservation(row)) {
      row.holdNode=el('small',reservation(row));
      status.append(el('br'),row.holdNode);
    }
  }
  if (row.reason) status.append(instructionNote({ instruction: row.reason }));
  return status;
}

export function lessonCover({ ui, ctx, date, state, render, watchRequests }) {
  const { blocks:offers = [], requests:source = [] } = ctx.exchange[date] || {};
  const blocks=offers.filter(b=>!b.requestOnly);
  const remaining=offers.filter(b=>b.requestOnly && b.choices?.length);
  const requests=source.map(requestView);
  if (state.unavailableRequest || (state.focusRequestId && !requests.some(r =>
      r.incoming && r.id === state.focusRequestId && r.status === 'pending'))) {
    ui.tools.append(el('p','This request is unavailable. Review your current cover requests.'));
    delete state.unavailableRequest;
    delete state.focusRequestId;
  }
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
  const showCount = n => ctx.status(n ? n + (n === 1 ? ' request needs' : ' requests need') + ' your reply' : date);
  showCount(waiting);
  let table;
  watchCutoffs(requests,watchRequests,()=>{
    showCount(requests.filter(r=>r.incoming && r.status==='pending').length);
    table?.refresh();
  });
  async function save(action, id, values, message) {
    if (!ui.tools.isConnected) throw Error('Open the lesson again.');
    const saved=await ctx.save({ lessonAction: { date, action, id, ...values } });
    if (!ui.tools.isConnected) return;
    state.requests = action !== 'instruct';
    render();
    ctx.status(saved?.warning || message);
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
      el('p',reservation(block)),
      el('p', 'Duty officers can change accepted cover before publication.'),
    );
    dialog.submit('Send request', () =>
      save('ask', block.id, { recipientId: teacher.value }, 'Cover requested.'),
    );
    dialog.show();
  }
  if (state.requests) {
    if (!requests.length) ui.tools.append(el('p', 'No cover requests for this date.'));
    table = ui.render('Cover requests', requests, [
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
          ...remaining.filter(b=>b.parentId===row.id).map(b=>
            button('Ask a colleague for '+b.periods,()=>ask(b))),
          row.instructionsClosed ? null : button(row.instruction ? 'Edit instructions' : 'Add instructions', () => instruct(row)),
        ),
    ],
    ['instruction', 'Instructions', instructionNote],
  ]);
}

// Only the current visible publication for each date is eligible. No drafts,
// superseded publications or other teachers' requests belong here.
export function myReliefDuties({ ui, ctx, date, today, render, request, personalDuties, noticePublication, unavailableRequest, watchRequests }) {
  const selected = noticePublication ? date : undefined;
  const cancellation = currentCancellations(ctx,date);
  const current = ctx.waDuties?.[date]?.publication || cancellation?.publication;
  const noticeWarning = !selected || noticePublication===current ? '' : current
    ? 'This message links to an earlier roster. Review the latest publication below.'
    : 'This notice cannot be verified for your account. Refresh or check with the duty officer.';
  const dates = Object.keys(ctx.waDuties || {}).filter(day => ctx.waDuties[day]?.periods?.length || ctx.waDuties[day]?.timetableChanged).sort();
  const content = el('div', null, 'ops-page');
  const periods = day => {
    const duty=ctx.waDuties?.[day];
    return (duty?.periods || []).map(row=>row.decision && duty.publicationAction ?
      {...row,decision:row.decision+'\n'+duty.publicationAction} : row).sort((a,b)=>a.period-b.period);
  };
  const time = (day, row) => dutyTime(row.period, ctx.waDuties[day], ctx.periodStarts);
  const sheet = button('View ' + date + ' as a table', () => {
    sheet.replaceWith(button('All duties', () => render()));
    if (noticeWarning) ui.tools.append(el('p',noticeWarning,'ops-warning'));
    if (cancellation) ui.tools.append(cancellationCard(date,cancellation));
    personalDuties(date);
    const rows = periods(date).map((row, id) => ({...row, id, time:time(date,row), assignedBy:dutyAuthor(row),
      venue:row.venue || 'Venue not recorded'}));
    ui.render('My Relief Duties', rows, [
      ['period','Period'], ['time','Time'], ['className','Class / TG'], ['subject','Subject'],
      ['venue','Venue'], ['assignedBy','Assigned by',assignmentDetails], ['instruction','Instructions',instructionNote],
    ]);
    ctx.status([rows.length + ' published periods', date, rows.length && publicationText(ctx.waDuties[date])]
      .filter(Boolean).join(' · '));
  });
  ui.tools.append(button('Request relief', request));
  if (!cancellation || periods(date).length) ui.tools.append(sheet);
  if (unavailableRequest) content.append(el('p','This request is unavailable. Check your current requests below.','ops-warning'));
  if (noticeWarning) content.append(el('p',noticeWarning,'ops-warning'));
  if (selected && cancellation) content.append(cancellationCard(date,cancellation));
  if (selected && !periods(date).length && ctx.waDuties?.[date]?.timetableChanged) {
    const review=el('section');
    review.append(el('h3','Timetable update · '+date),el('p','Check the changed timetable below. There are no relief duties in this update.'));
    personalDuties(date,review);
    content.append(review);
  }
  if (selected && periods(date).length) duties('Selected duties · '+date,'',[date]);
  const timetable = ctx.teacherPattern && (!selected || current) && el('div');
  if (selected && timetable) content.append(timetable);
  const cancellations=el('div');
  cancellationHistory(cancellations,ctx,today,selected);
  content.append(cancellations);
  // V2 receipts cover one exact publication. Review each date separately,
  // including any instructions, even when several updates are waiting.
  function receipts(host, title, days, pending=false) {
    if (!days.length) return;
    const panel = el('details');
    panel.style.overflowWrap = 'anywhere';
    const summary = el('summary');
    const label = el(pending ? 'h3' : 'span', title + ' · ' + days.length);
    label.style.display = 'inline';
    summary.append(label);
    panel.append(summary, el('p','Each receipt covers one visible release, including its timetable changes and relief duties.','hint'));
    let offset = 0;
    const more = button('Show more dates', show);
    function show() {
      more.remove();
      for (const day of days.slice(offset,offset+30)) {
        const duty = ctx.waDuties[day], item = el('article');
        personalDuties(day, item, 'Review ' + day);
        item.append(' · ' + [duty.timetableChanged && 'Timetable update',
          periods(day).map(row => 'P' + row.period).join(', ')].filter(Boolean).join(' · '),
          el('div', duty.acknowledged ? receiptText(duty) : publicationText(duty)));
        panel.append(item);
      }
      offset += 30;
      if (offset < days.length) panel.append(more);
    }
    panel.ontoggle = () => { if (panel.open && !offset) show(); };
    host.append(panel);
  }
  if (typeof ctx.whatsapp === 'function' && ctx.waDuties && !ctx.brief) {
    const updates = el('section',null,'ops-acknowledgements');
    const pending = dates.filter(day => !ctx.waDuties[day].acknowledged);
    if (!pending.length) updates.append(el('h3','Updates to acknowledge'),
      el('p','No outstanding updates.'),el('p','Only visible V2 updates are included.','hint'));
    receipts(updates,'Updates to acknowledge', [...pending.filter(day => day >= today), ...pending.filter(day => day < today).reverse()],true);
    receipts(updates,'Acknowledgement history', dates.filter(day => ctx.waDuties[day].acknowledged).reverse());
    content.append(updates);
  }
  if (ctx.personalHistory && !ctx.brief) {
    if (!ctx.offline) content.append(archiveLink());
    content.append(personalHistoryPanel(ctx));
  }
  if (!selected && timetable) content.append(timetable);
  function section(title, empty, items, target=content) {
    const host = el('section');
    host.append(el('h3', title));
    if (!items.length) host.append(el('p', empty, 'hint'));
    target.append(host);
    return host;
  }
  function duties(title, empty, days, target) {
    const host = section(title, empty, days, target);
    host.className = 'ops-duty-section';
    if (!days.length) return;
    const releases = days.map(day => ({
      date:day,
      publication:publicationText(ctx.waDuties[day]),
      rows:periods(day).map(row => ({...row, author:dutyAuthor(row), time:time(day,row)})),
    }));
    host.append(personalDutyTable(title, releases, personalDuties));
  }
  const other = dates.filter(day=>day!==selected && periods(day).length);
  const dated=el('div');
  content.append(dated);
  function renderDates() {
    dated.replaceChildren();
    if (today!==selected) duties('Today · ' + dateLabel(today), 'No published relief duties for today.', other.filter(day => day === today), dated);
    duties('Upcoming', selected ? 'No other published upcoming duties.' : 'No published upcoming duties.', other.filter(day => day > today), dated);
    duties('Past duties', selected ? 'No other past duties.' : 'No past duties.', other.filter(day => day < today).reverse(), dated);
  }
  renderDates();
  const records = Object.entries(ctx.exchange || {}).flatMap(([day, entry]) =>
    (entry.requests || []).filter(r => r.incoming || r.mine).map(r => requestView({...r, date:day})));
  records.sort((a,b) => Number(b.status === 'pending') - Number(a.status === 'pending') ||
    (a.status === 'pending' ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date)));
  function requests(title, empty, rows) {
    const host = section(title, empty, rows);
    for (const row of rows) {
      const item = el('article');
      item.append(el('strong', row.incoming ? row.from : row.to), ' · ' + row.date + ' · ' + coverLabel(row),
        requestStatus(row), responseControls(row, row.date, async (action,id,values,message) => {
          if (!item.isConnected) throw Error('Open the request again.');
          const saved=await ctx.save({ lessonAction:{ date:row.date, action, id, ...values } });
          if (!item.isConnected) return;
          render();
          ctx.status(saved?.warning || message);
        }));
      host.append(item);
    }
  }
  requests('Colleagues’ relief requests', 'No colleague requests.', records.filter(r => r.incoming));
  requests('Requests you sent', 'No requests sent.', records.filter(r => r.mine));
  ui.showContent(content);
  function compareDay() {
    if (!timetable) return;
    timetable.replaceChildren();
    if (selected) personalTimetable(timetable,ctx,date,current);
    else personalTimetable(timetable,ctx,today);
  }
  compareDay();
  const showCount=()=>ctx.status(dates.length + ' dates with published duties · ' +
    records.filter(r => r.incoming && r.status === 'pending').length + ' awaiting your reply');
  showCount();
  watchCutoffs(records,watchRequests,showCount);
  // Reclassify dated sections without closing a request, changing the
  // working date, or navigating away from an explicitly selected notice.
  return now=>{
    if (today===now || !content.isConnected) return;
    today=now;
    cancellations.replaceChildren();
    cancellationHistory(cancellations,ctx,today,selected);
    renderDates();
    compareDay();
  };
}

export { personalTimetable };
