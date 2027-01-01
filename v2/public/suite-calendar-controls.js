import { installTableScroll } from './table.js';
import { button, el, modal } from './ui.js';
import { actions } from './suite-calendar-ui.js';
import { plannedChanges } from './suite-calendar-google.js';
import { clearSession } from './session-guard.js';
const labels = { school: 'School calendar', parent: 'Parent calendar' };
const reviewTime = new Intl.DateTimeFormat('en-SG', {
  timeZone: 'Asia/Singapore', day: 'numeric', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const when = (time) => time?.date || (time?.dateTime ? reviewTime.format(new Date(time.dateTime)) : '');
function details(event, previous, protectedRow) {
  const description = event.description === '' && previous?.description
    ? 'Description will be cleared' : event.description;
  return [event.summary, when(event.start), when(event.end), event.location, !protectedRow && description]
    .filter(Boolean).join(' · ');
}

// A row number belongs to one Helper preview. Grouping here only flags
// lookalike display fields. It never identifies, merges or filters events.
export function reviewChoices(rows) {
  const groups = new Map();
  return rows.map(({ action, event, before }, index) => {
    const item = action === 'Remove' ? before || event : event || before;
    const start = when(item.start), end = when(item.end);
    const key = JSON.stringify([item.summary, start, end, item.location].map(value =>
      (value || '').trim().replace(/\s+/gu, ' ').toLowerCase()));
    if (!groups.has(key)) groups.set(key, []);
    const matches = groups.get(key);
    matches.push(index + 1);
    const row = 'Row ' + (index + 1);
    const label = [row, action, item.summary, item.location, start, end && 'Ends ' + end]
      .filter(Boolean).join(' · ');
    return { row, label, matches };
  });
}

export function calendarControls({ board, ctx, year, draw, reviewTarget }) {
  const { calendars, years, lastSync } = ctx.data;
  const admin = ctx.user.role === 'admin';
  const canSync = admin || ctx.user.role === 'power';
  const published = years?.[year]?.published;
  const data = Object.entries(labels).map(([id, label]) => ({
    key: id,
    label,
    ...calendars[id],
    count: published
      ? published.events.filter((e) => id === 'school' || e.audience === 'Staff and parents').length
      : 'Unpublished',
    last: lastSync?.[id]
      ? lastSync[id].year +
        ' · ' +
        lastSync[id].completed +
        ' of ' +
        lastSync[id].count +
        ' · ' +
        new Date(lastSync[id].at).toLocaleString('en-SG', { timeZone: 'Asia/Singapore' })
      : 'No V2 sync recorded',
  }));
  function settings() {
    const m = modal('Calendar settings', true);
    m.add(
      el(
        'p',
        'Paste a Google Calendar subscription URL or a shared calendar ID. Saving settings never sends events. Use separate destinations for school and parents.',
      ),
    );
    const fields = data.map((r) => {
      const input = m.field(r.label, r.url);
      input.disabled = !!ctx.data.usedTargets?.[r.key];
      if (input.disabled)
        m.add(el('small', 'This destination has a sync history. Reconcile existing links before moving it.'));
      return [r.key, input];
    });
    m.submit('Save settings', async () => {
      await ctx.save({
        calendarControl: { action: 'settings', ...Object.fromEntries(fields.map(([k, f]) => [k, f.value])) },
      });
      draw();
      ctx.status('Calendar links saved. No events sent.');
    });
    m.show();
  }
  function preview(r) {
    delete ctx.calendarReceipt;
    board.tools.querySelector('.cal-receipt')?.remove();
    const m = modal('Review ' + r.label.toLowerCase() + ' · ' + year, true);
    const dialog = m.actions.closest('dialog');
    dialog.classList.add('cal-sync');
    const revision = ctx.revision, actor = ctx.user.email, role = ctx.user.role;
    const sameEditor = () => actor === ctx.user?.email && role === ctx.user?.role;
    const stale = () => !dialog.open || !board.tools.isConnected || ctx.calendarDraft?.dirty ||
      ctx.revision !== revision || !sameEditor();
    const destination = { target: r.key, year };
    const state = el('p', 'Preparing a preview for ' + r.label + '. No changes sent.');
    state.setAttribute('role', 'status');
    const progress = el('progress');
    progress.style.width = '100%';
    progress.style.accentColor = '#00716b';
    progress.setAttribute('aria-label', 'Reading ' + r.label);
    const elapsed = el('small', null, 'hint');
    let timer;
    function waiting(message) {
      const start = performance.now();
      const tick = () => {
        const seconds = Math.floor((performance.now() - start) / 1000);
        elapsed.textContent = seconds + 's elapsed · ' + message;
      };
      tick();
      timer = setInterval(tick, 1000);
    }
    function stopWaiting() {
      clearInterval(timer);
      elapsed.textContent = '';
      progress.hidden = true;
    }
    // The browser queues the close event. A second review or an account
    // change can happen in the same turn, before that event removes the form.
    function dismiss() {
      stopWaiting();
      dialog.close();
      dialog.remove();
    }
    m.actions.firstElementChild.onclick = dismiss;
    dialog.addEventListener('cancel', event => {
      if (m.actions.firstElementChild.disabled) return;
      event.preventDefault();
      dismiss();
    });
    dialog.addEventListener('close', stopWaiting, {once:true});
    const wrap = el('div', null, 'sheet-scroll');
    wrap.style.maxHeight = '43vh';
    const remove = el('input');
    remove.type = 'checkbox';
    remove.style.width = 'auto';
    const label = el('label');
    label.append(remove, 'Include removal of V2 events missing from this publication');
    label.hidden = true;
    if (years[year].visible === false)
      m.add(el('p', 'Hidden from teachers in GSiS. Google sync uses the last publication. Hiding a year does not remove Google events.'));
    const scope = el('select');
    const selection = el('label', 'Sync selection ');
    selection.append(scope);
    selection.hidden = true;
    scope.style.maxWidth = '100%';
    const selected = el('p', null, 'cal-sync-selected');
    const warning = el('p', null, 'cal-sync-warning');
    selected.hidden = warning.hidden = true;
    warning.setAttribute('role', 'status');
    warning.id = 'cal-sync-warning';
    m.add(state, progress, elapsed, label, selection, selected, warning, wrap);
    const check = el('input');
    check.type = 'checkbox';
    check.style.width = 'auto';
    const confirm = el('label');
    confirm.append(check, 'I verified the destination and the selected changes.');
    confirm.hidden = true;
    m.add(confirm);
    let changes = [],
      choices = [],
      planned = [],
      reviewedIndex,
      reviewedRemoval,
      reviewId,
      name = '';
    const submit = m.actions;
    const send = () => submit.lastElementChild;
    check.onchange = () => {
      if (!sameEditor()) return dismiss();
      send().disabled = !reviewId || !check.checked || !planned.length;
    };
    const selectionIndex = () => scope.value === '' ? undefined : Number(scope.value);
    function options() {
      const previous = scope.value;
      scope.replaceChildren(new Option('Next batch (up to 50 changes)', ''));
      changes.forEach((c, index) => {
        if (plannedChanges([c], remove.checked).length)
          scope.add(new Option(choices[index].label, String(index)));
      });
      if (previous && [...scope.options].some(o => o.value === previous)) scope.value = previous;
      selection.hidden = scope.options.length < 2;
      refresh();
    }
    function refresh() {
      if (!sameEditor()) return dismiss();
      const syncable = changes.filter(
        (c) => c.action === 'Update' || c.action === 'Create' || (remove.checked && c.action === 'Remove'),
      );
      const index = selectionIndex();
      reviewedIndex = index;
      reviewedRemoval = remove.checked;
      const shown = index === undefined ? changes : [changes[index]];
      const choice = choices[index];
      selected.hidden = !choice;
      selected.textContent = choice?.label || '';
      warning.hidden = choice ? choice.matches.length < 2 : !choices.some(c => c.matches.length > 1);
      if (warning.hidden) check.removeAttribute('aria-describedby');
      else check.setAttribute('aria-describedby', warning.id);
      warning.textContent = warning.hidden ? '' :
        (choice ? 'Rows ' + choice.matches.join(', ') : 'Some rows') +
        ' have the same title, start, end and location. They may be separate events. ' +
        'Row numbers apply only to this preview. If unsure, cancel and check the original events and backup.';
      planned = plannedChanges(shown, remove.checked);
      state.textContent =
        r.label +
        ' · ' +
        name +
        ' · ' +
        r.id +
        ' · ' +
        planned.length +
        ' of ' +
        syncable.length +
        ' changes selected. Existing external events are preserved. All day end dates are exclusive.';
      if (shown.some(c => c.action === 'Review managed match'))
        state.textContent += ' A Google event has the same title and start but a different GSiS ID. Check both entries. Sync leaves this match untouched even when removals are selected.';
      const table = el('table', null, 'sheet-grid');
      const head = table.createTHead().insertRow();
      for (const title of ['Action', 'Google event now', 'Published event']) head.append(el('th', title));
      const body = table.createTBody();
      for (const [position, c] of shown.entries()) {
        const entry = choices[index ?? position];
        const tr = body.insertRow();
        const action = planned.includes(c)
          ? c.action
          : ['Update', 'Create', 'Remove'].includes(c.action)
            ? 'Skipped · ' + c.action
            : c.action;
        for (const text of [
          entry.row + ' · ' + action + (entry.matches.length > 1 ? ' · Check match' : ''),
          c.before ? details(c.before, null, c.action === 'Protected') : '',
          c.action !== 'Remove' ? details(c.event, c.before, c.action === 'Protected') : '',
        ])
          tr.append(el('td', text));
      }
      wrap.replaceChildren(table);
      installTableScroll(wrap, table);
      check.checked = false;
      confirm.hidden = !planned.length;
      check.onchange();
    }
    remove.onchange = options;
    scope.onchange = refresh;
    m.submit('Sync selected changes', async () => {
      if (!sameEditor()) return dismiss();
      if (!check.checked || !planned.length || !reviewId ||
          reviewedIndex !== selectionIndex() || reviewedRemoval !== remove.checked)
        throw Error('Review the changes and tick the confirmation box first.');
      const request = { operation: 'apply', ...destination, reviewId, remove: reviewedRemoval };
      if (reviewedIndex !== undefined) request.only = reviewedIndex;
      scope.disabled = true;
      // Never retry a possibly applied batch without a fresh preview.
      reviewId = null;
      check.disabled = remove.disabled = true;
      send().hidden = true;
      submit.firstElementChild.textContent = 'Close';
      if (stale()) {
        state.textContent = 'The calendar changed. No changes sent.';
        throw Error('Close this preview and review again.');
      }
      state.textContent = 'Helper is syncing ' + planned.length + ' changes to ' + r.label + '.';
      progress.max = planned.length;
      progress.setAttribute('aria-label', 'Syncing ' + r.label);
      progress.hidden = false;
      state.scrollIntoView({ block: 'nearest' });
      waiting('Waiting for Google Calendar confirmation.');
      let result;
      try {
        result = await ctx.helperSync(request);
      } catch (error) {
        if (!sameEditor() || error.status === 401 || error.status === 403) {
          dismiss();
          // Close the review without repeating event or provider details.
          if (board.tools.isConnected)
            ctx.status('Calendar access changed. Check the sync outcome before trying again.');
          return;
        }
        state.textContent = error.notSent ? 'No changes sent.' :
          'Sync outcome unconfirmed. Refresh and review again before retrying.';
        throw error;
      } finally {
        stopWaiting();
      }
      const { completed, count, error } = result || {};
      const confirmed = count === planned.length && Number.isInteger(completed) && completed >= 0 && completed <= count;
      if (result?.accessChanged || !sameEditor()) {
        // A 401 may already have cleared the page. Never redisplay the old review.
        if (!dialog.isConnected) return;
        document.body.replaceChildren();
        const notice = modal('Calendar access changed');
        notice.add(el('p', (confirmed ? completed + ' of ' + count + ' changes confirmed.' :
          'Sync outcome unconfirmed.') + ' Reload to check your access before reviewing again.'));
        notice.actions.firstElementChild.textContent = 'Reload';
        notice.actions.closest('dialog').addEventListener('close', clearSession, {once:true});
        notice.show();
        return;
      }
      if (!confirmed) {
        state.textContent = 'Sync outcome unconfirmed.';
        throw Error('Unexpected sync receipt. Refresh and review again.');
      }
      progress.setAttribute('aria-label', 'Confirmed changes for ' + r.label);
      progress.value = completed;
      progress.hidden = false;
      const receipt = completed + ' of ' + count + ' changes confirmed · ' + r.label + ' ' + year;
      ctx.calendarReceipt = {year, text:receipt, warning:!!error || completed !== count || result.refreshFailed};
      draw();
      ctx.status(receipt);
      state.textContent = receipt;
      if (result.refreshFailed)
        throw Error((error ? error + ' ' : '') + 'The Calendar view could not refresh. Reload and review the remaining changes before syncing again.');
      if (error || completed !== count) throw Error((error || 'Incomplete batch.') + ' Review again.');
      dismiss();
    });
    send().disabled = true;
    m.show();
    waiting('Reading Google Calendar.');
    ctx.helperSync({ operation: 'preview', ...destination })
      .then((result) => {
        stopWaiting();
        if (!dialog.open) return;
        if (!sameEditor()) return dismiss();
        if (stale()) throw Error('The calendar changed. Close this preview and review again.');
        if (!result.reviewId || !Array.isArray(result.rows)) throw Error('Incomplete Helper preview.');
        reviewId = result.reviewId;
        name = result.name || r.id;
        // Helper already orders these rows and verifies the original index on apply.
        changes = result.rows;
        choices = reviewChoices(changes);
        label.hidden = !changes.some((c) => c.action === 'Remove');
        options();
      })
      .catch((err) => {
        stopWaiting();
        if (!dialog.open) return;
        if (!sameEditor() || err.status === 401 || err.status === 403) {
          dismiss();
          if (board.tools.isConnected) ctx.status('Calendar access changed. No changes sent.');
          return;
        }
        reviewId = null;
        send().hidden = true;
        submit.firstElementChild.textContent = 'Close';
        state.textContent = err.message + ' No changes sent.';
      });
  }
  const fields = [
    ['label', 'Destination'],
    [
      'url',
      'Subscription',
      (r) => {
        const a = el('a', 'Open ' + r.label.toLowerCase());
        a.href = r.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        return a;
      },
    ],
    ['count', 'Published events · ' + year],
  ];
  if (admin) board.tools.append(button('Calendar settings', settings));
  if (canSync) {
    if (ctx.calendarReceipt?.year === year) {
      const receipt = el('p',ctx.calendarReceipt.text,'cal-receipt');
      if (ctx.calendarReceipt.warning) {
        receipt.classList.add('warning');
        receipt.append(' · Reload and review before syncing again.');
      }
      receipt.setAttribute('role','status');
      board.tools.prepend(receipt);
    }
    board.tools.append(diagnostics(ctx, year, published));
    fields.push(
      ['last', 'Last sync batch'],
      [
        'actions',
        'Review',
        (r) => {
          const b = button('Review ' + r.label.toLowerCase(), () => preview(r));
          b.disabled = !published;
          b.title = published ? 'Review changes without sending them.' : 'Publish the selected year first.';
          return actions(b);
        },
      ],
    );
    ctx.status(
      !published
        ? 'Publish this year before syncing.'
        : 'Helper syncs published events only. Review each destination separately.',
    );
  }
  board.render('Google calendars', data, fields);
  const target = data.find((r) => r.key === reviewTarget);
  if (canSync && published && target) preview(target);
}

function diagnostics(ctx, year, published) {
  const panel = el('details', null, 'cal-diagnostics');
  const target = el('select');
  target.setAttribute('aria-label', 'Calendar to test');
  for (const [id, name] of Object.entries(labels)) target.add(new Option(name, id));
  const results = el('div');
  results.setAttribute('role', 'status');
  const reset = () => results.replaceChildren(el('p', 'No checks run for this calendar.'));
  target.onchange = reset;
  reset();
  const controls = el('div', null, 'toolbar');
  const tests = [
    ['configuration', 'Check configuration'],
    ['access', 'Test Google access'],
    ['reconcile', 'Reconciliation dry run'],
  ];
  function display(operation, result) {
    if (operation === 'configuration') {
      const r = result.receipt;
      return [
        result.connected ? 'Helper credentials configured. Test Google access to verify them.' : 'Connect the school Helper account.',
        result.configured ? 'Destination matches the approved calendar.' : 'Destination mismatch. Check Calendar settings.',
        result.integrity, result.sync,
        r ? 'Last sync · ' + r.year + ' · ' + r.completed + ' of ' + r.count + ' confirmed' +
            (r.completed !== r.count ? '. Run reconciliation before retrying.' : '') : 'No previous sync recorded.',
      ];
    }
    if (operation === 'access') return [
      'Google reports ' + result.role + ' access.',
      ['writer', 'owner'].includes(result.role) ? 'Write permission reported. No write attempted.' :
        'Sync requires writer or owner access. Check sharing with the school Helper account.',
    ];
    const lines = Object.entries(result.counts).map(([name, count]) => name + ' · ' + count);
    return lines.length ? [...lines, 'Use Review to inspect differences before syncing.'] : ['No published or managed events to compare.'];
  }
  async function run(operation, title, trigger) {
    if (target.disabled) return;
    const destination = target.value;
    const buttons = controls.querySelectorAll('button:not(:disabled)');
    target.disabled = true;
    // Keep the trigger in the tab order. Restoring focus after a slow
    // response could interrupt someone who has moved to another control.
    trigger.setAttribute('aria-disabled', 'true');
    for (const b of buttons) if (b !== trigger) b.disabled = true;
    results.replaceChildren(el('p', 'Checking ' + labels[destination] + '…'));
    try {
      const result = await ctx.helperSync({ operation, target: destination, year: String(year) });
      const list = el('ul');
      for (const line of display(operation, result)) list.append(el('li', line));
      results.replaceChildren(el('strong', title + ' · ' + labels[destination] + ' · ' + year), list);
    } catch (error) {
      results.replaceChildren(el('p', error.message, 'error'));
    } finally {
      target.disabled = false;
      trigger.removeAttribute('aria-disabled');
      for (const b of buttons) b.disabled = false;
    }
  }
  controls.append(target);
  for (const [operation, title] of tests) {
    const b = button(title, () => run(operation, title, b));
    b.disabled = operation === 'reconcile' && !published;
    controls.append(b);
  }
  panel.append(el('summary', 'Diagnostics · ' + year),
    el('p', 'Configuration checks saved settings. Access and reconciliation read Google Calendar. No events are changed.'),
    controls, results);
  if (!published) panel.append(el('small', 'Reconciliation needs a published year.'));
  return panel;
}
