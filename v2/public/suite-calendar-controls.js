import { button, el, modal } from './ui.js';
import { actions } from './suite-calendar-ui.js';
import {
  connected,
  connectCalendar,
  disconnectCalendar,
  prepareCalendar,
  review,
  sendChange,
} from './suite-calendar-google.js';
const labels = { school: 'School calendar', parent: 'Parent calendar' };
const when = (time) =>
  time.date || new Date(time.dateTime).toLocaleString('en-SG', { timeZone: 'Asia/Singapore' });
const details = (event, parent) =>
  [event.summary, when(event.start), when(event.end), event.location, parent && event.description]
    .filter(Boolean)
    .join(' · ');

export function calendarControls({ board, ctx, year, draw, reviewTarget }) {
  const { calendars, years, lastSync } = ctx.data;
  const email = ctx.user.email,
    admin = ctx.user.role === 'admin';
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
  function connect(target) {
    const m = modal('Connect Google Calendar');
    m.add(
      el(
        'p',
        'Use ' +
          email +
          ' to review the selected published year against Google Calendar. Changes need separate confirmation. Access lasts in this tab only.',
      ),
    );
    m.submit('Connect', async () => {
      await connectCalendar(ctx.googleClientId, email);
      draw(false, target);
    });
    m.show();
  }
  function preview(r) {
    const m = modal('Review ' + r.label.toLowerCase() + ' · ' + year, true);
    const state = el('p', 'Reading Google Calendar. No changes sent.');
    const wrap = el('div', null, 'sheet-scroll');
    wrap.style.maxHeight = '43vh';
    const remove = el('input');
    remove.type = 'checkbox';
    remove.style.width = 'auto';
    const label = el('label');
    label.append(remove, 'Include removal of V2 events missing from this publication');
    label.hidden = true;
    m.add(state, wrap, label);
    const check = el('input');
    check.type = 'checkbox';
    check.style.width = 'auto';
    const confirm = el('label');
    confirm.append(check, 'I verified the destination and the selected changes.');
    confirm.hidden = true;
    m.add(confirm);
    let changes = [],
      planned = [],
      inProgress = false,
      name = '';
    const submit = m.error.nextElementSibling;
    function refresh() {
      const syncable = changes.filter(
        (c) => c.action === 'Update' || c.action === 'Create' || (remove.checked && c.action === 'Remove'),
      );
      planned = syncable.slice(0, 50);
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
      const table = el('table', null, 'sheet-grid');
      const head = table.createTHead().insertRow();
      for (const title of ['Action', 'Google event now', 'Published event']) head.append(el('th', title));
      const body = table.createTBody();
      for (const c of changes) {
        const tr = body.insertRow();
        const action = planned.includes(c)
          ? c.action
          : ['Update', 'Create', 'Remove'].includes(c.action)
            ? 'Skipped · ' + c.action
            : c.action;
        for (const text of [
          action,
          c.before ? details(c.before, r.key === 'parent') : '',
          c.action !== 'Remove' ? details(c.event, r.key === 'parent') : '',
        ])
          tr.append(el('td', text));
      }
      wrap.replaceChildren(table);
      check.checked = false;
      confirm.hidden = !planned.length;
      submit.lastElementChild.disabled = !planned.length;
    }
    remove.onchange = refresh;
    m.submit('Sync selected changes', async () => {
      if (!check.checked || !planned.length || inProgress)
        throw Error('Review the changes and tick the confirmation box first.');
      inProgress = true;
      check.disabled = remove.disabled = true;
      let completed = 0,
        lock;
      try {
        await ctx.save({
          calendarControl: { action: 'start', target: r.key, calendarId: r.id, year, count: planned.length },
        });
        lock = ctx.data.sync;
        for (const item of planned) {
          if (!lock || Date.now() + 22000 >= lock.expires)
            throw Error('The review window elapsed. Preview again.');
          state.textContent =
            'Sending change ' + (completed + 1) + ' of ' + planned.length + ' to ' + r.label;
          await sendChange(email, r.id, item);
          completed++;
          if (completed < planned.length) await new Promise((resolve) => setTimeout(resolve, 500));
        }
      } catch (error) {
        state.textContent =
          completed + ' changes confirmed. Refresh and review the calendar again. ' + error.message;
        throw error;
      } finally {
        if (lock) await ctx.save({ calendarControl: { action: 'finish', completed, id: lock.id } });
        draw();
        ctx.status(completed + ' changes confirmed · ' + r.label + ' ' + year);
      }
    });
    submit.lastElementChild.disabled = true;
    m.show();
    review(email, r.id, published, r.key, year)
      .then((result) => {
        if (!wrap.isConnected) return;
        name = result.name || r.id;
        changes = result.rows.sort(
          (a, b) => Number(a.action === 'Unchanged') - Number(b.action === 'Unchanged'),
        );
        label.hidden = !changes.some((c) => c.action === 'Remove');
        refresh();
      })
      .catch((err) => {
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
  if (admin) {
    prepareCalendar().catch(() => {});
    board.tools.append(
      button('Calendar settings', settings),
      connected(email)
        ? button('Disconnect Calendar', () => {
            disconnectCalendar();
            draw();
          })
        : button('Connect Google Calendar', () => connect()),
    );
    fields.push(
      ['last', 'Last sync batch'],
      [
        'actions',
        'Review',
        (r) => {
          const b = button('Review ' + r.label.toLowerCase(), () => preview(r));
          b.disabled = !published || !connected(email);
          b.title = !published
            ? 'Publish the selected year first.'
            : !connected(email)
              ? 'Connect your school account first.'
              : 'Review changes without sending them.';
          return actions(b);
        },
      ],
    );
    ctx.status(
      !published
        ? 'Publish this year before syncing.'
        : 'Review each destination separately. Only published events can sync.',
    );
  }
  board.render('Google calendars', data, fields);
  const target = data.find((r) => r.key === reviewTarget);
  if (admin && published && target) {
    if (connected(email)) preview(target);
    else connect(target.key);
  }
}
