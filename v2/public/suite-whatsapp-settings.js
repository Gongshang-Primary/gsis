import { summaryReadout } from './duty-summary-editor.js';
import { button, el, modal } from './ui.js';
import { actions } from './suite-calendar-ui.js';

const venueTemplates = [
  ['venue_approval', 'Approval requests'],
  ['venue_cancellation', 'Timetable cancellations'],
  ['venue_owner', 'Owner confirmations'],
  ['venue_booking', 'Teacher updates'],
];

export function readiness(state) {
  const panel = el('div', null, 'wa-readiness');
  const available = state.templates.filter((t) => t.status === 'APPROVED' && !t.unsupported).length;
  const link = state.connection;
  for (const [text, ok] of [
    [
      !state.ready
        ? 'Sender unavailable'
        : link?.checkedAt && !link.problem
          ? 'Sender checked'
          : 'Sender unchecked',
      state.ready && link?.checkedAt && !link.problem,
    ],
    [
      !state.webhookReady
        ? 'Incoming messages unavailable'
        : link?.eventAt
          ? 'Signed event received'
          : 'Awaiting signed event',
      state.webhookReady && link?.eventAt,
    ],
    [
      available +
        ' of ' +
        state.templates.length +
        (state.updatedAt ? ' templates usable' : ' saved previews'),
      available > 0,
    ],
  ]) {
    panel.append(el('span', text, ok ? 'wa-ok' : 'wa-warn'));
  }
  return panel;
}

export function connectionPanel(state, admin, load, stamp) {
  const panel = el('section', null, 'wa-connection');
  const info = state.connection;
  if (!info) return panel;
  panel.append(el('strong', 'Gongshang Primary · ' + info.displayNumber));
  if (info.problem) panel.append(el('p', info.problem, 'error'));
  const times = el('dl');
  for (const [label, at] of [
    ['Last sender check', info.checkedAt],
    ['Callback verified', info.challengeAt],
    ['Last signed event', info.eventAt],
  ])
    times.append(el('dt', label), el('dd', stamp(at) || 'Pending'));
  panel.append(times);
  const venue = state.categories?.find(c => c.key === 'venue_booking');
  if (venue) {
    const list = el('dl');
    for (const [key, label] of venueTemplates) {
      const matches = state.templates.filter(t => t.key === key);
      const approved = state.updatedAt && matches.some(t => t.preferred && !t.unsupported && t.status === 'APPROVED');
      const status = !state.updatedAt ? 'Refresh from Meta' : approved ? 'Approved'
        : matches.some(t => t.status === 'APPROVED') ? 'Check wording or link'
        : matches.some(t => t.status === 'PENDING') ? 'Pending in catalogue' : 'No approved template';
      list.append(el('dt', label), el('dd', status, approved ? 'wa-ok' : 'wa-warn'));
    }
    panel.append(
      el('strong', 'Venues WhatsApp'),
      el('p', 'Automatic dispatch ' + (state.enabled ? 'on' : 'off') +
        ' · Venue bookings ' + (venue.enabled ? 'on' : 'off')),
      list,
      el('p', 'Both switches and a working sender are required. Check dispatch history for individual results.'),
    );
    const mail=state.venueMail;
    if (mail) {
      const summary=el('dl');
      const counts=mail.counts || {};
      for (const [label,value] of [
        ['Last relay check',mail.lastPoll ? stamp(mail.lastPoll)+' SGT' : 'No verified check'],
        ['Waiting',counts.queued || 0],
        ...(mail.oldest ? [['Oldest waiting',stamp(mail.oldest)+' SGT']] : []),
        ['Sending',counts.claimed || 0],
        ['Accepted by mail service',counts.accepted || 0],
        ['Blocked',counts.blocked || 0],
        ['Uncertain',counts.uncertain || 0],
        ['Superseded or withdrawn',counts.cancelled || 0],
        ['Expired',counts.expired || 0],
      ]) summary.append(el('dt',label),el('dd',String(value)));
      panel.append(el('strong','Venues email'),
        el('p',!mail.enabled ? 'Email off' : mail.receipts ? 'Approvals, confirmations and cancellations on' :
          'Approvals and timetable cancellations only'),
        el('p','All pending notices and results from the last 24 hours. Mail service acceptance does not confirm inbox delivery.'),
        summary);
      if (counts.uncertain) panel.append(el('p','Check uncertain messages with the school sender before taking action.','wa-warn'));
    }
    const review = state.venueReview;
    if (review && review.at === state.updatedAt)
      panel.append(el('p', 'Venues approvals refreshed from Meta at ' + stamp(review.at) + ' SGT.'));
    else if (review && review.revision === state.updatedAt)
      panel.append(el('p', 'Venues check started at ' + stamp(review.at) + ' SGT. The saved catalogue is unchanged. Refresh from Meta in WhatsApp testing replaces the full catalogue for all categories.'));
  }
  const unavailable = (state.categories || []).filter(
    (c) =>
      c.enabled && c !== venue &&
      !state.templates.some(
        (t) => t.key === c.templateKey && t.preferred && !t.unsupported && t.status === 'APPROVED',
      ),
  );
  if (unavailable.length)
    panel.append(
      el(
        'p',
        'Missing approved templates for ' + unavailable.map((c) => c.label).join(', ') + '.',
        'wa-warn',
      ),
    );
  if (!admin) return panel;
  const controls = actions();
  const check = button('Check connection', () => load('checkConnection'));
  check.disabled = !state.ready;
  check.title = 'Check the number and refresh Meta templates without sending a message.';
  controls.append(check);
  if (!state.enabled || !state.menu?.enabled) {
    const connect = button(
      'Connect and enable',
      () => {
        const dialog = modal('Enable school WhatsApp?');
        dialog.add(
          el(
            'p',
            'Check the school number and templates, then enable automatic dispatch and the school menu. Saved notice categories stay as configured. Eligible events can send real messages.',
          ),
          el('p', 'Incoming messages and receipts require Meta to send events to the V2 callback.'),
        );
        dialog.submit('Connect and enable', () => load('connect', { revision: state.revision }));
        dialog.show();
      },
      'primary',
    );
    connect.disabled = !!info.missing.length;
    controls.append(connect);
  }
  panel.append(controls);
  const details = el('details');
  details.append(
    el(
      'summary',
      info.missing.length
        ? 'Setup · ' + info.missing.length + ' secrets missing'
        : 'Callback setup',
    ),
  );
  if (info.missing.length) {
    const link = el('a', 'Worker settings');
    link.href =
      'https://dash.cloudflare.com/803fa9573f2829233f03e0c0290803d9/workers/services/view/gsis-v2-deploy/production/settings';
    link.target = '_blank';
    link.rel = 'noreferrer';
    details.append(el('p', 'Add these encrypted secrets in Cloudflare.'), link);
    for (const name of info.missing) details.append(el('code', name));
  }
  details.append(
    el('p', 'Meta callback for messages and delivery receipts'),
    el('code', 'https://gsis.gsps.edu.sg/v2/roster/api/whatsapp/webhook'),
  );
  panel.append(details);
  return panel;
}

export function previewNotices({ ctx, date, state, previewMessage }) {
  const area = el('div', null, 'wa-notices');
  const when = el('input');
  when.type = 'date';
  when.value = date;
  when.setAttribute('aria-label', 'Preview date');
  const preview = button('Preview notices', load);
  const list = el('div', null, 'wa-notice-list');
  const notice = el('span');
  notice.setAttribute('role', 'status');
  area.append(actions(when, preview, notice), list);
  let request = 0;
  when.onchange = () => {
    request++;
    preview.disabled = false;
    list.replaceChildren();
    notice.textContent = '';
  };
  async function load() {
    const ticket = ++request;
    preview.disabled = true;
    list.replaceChildren();
    notice.textContent = 'Loading…';
    try {
      if (!when.value) throw Error('Choose a date.');
      const result = await ctx.whatsapp('preview', { date: when.value });
      if (!area.isConnected || request !== ticket) return;
      notice.textContent = result.messages.length + ' notices · Preview only';
      for (const item of result.messages) {
        const details = el('details');
        const rule = state.categories?.find((c) => c.key === item.templateKey);
        const template = state.templates.find((t) => t.key === item.templateKey && t.preferred);
        const text =
          item.preview ||
          (template && item.fields
            ? previewMessage(template, { ...item.fields, linkToken: '[private]' })
            : '');
        details.append(
          el(
            'summary',
            [rule?.label || item.category || item.templateKey, item.recipient, item.status]
              .filter(Boolean)
              .join(' · '),
          ),
        );
        if (item.detail) details.append(el('p', item.detail));
        if (text) details.append(el('div', text, 'wa-preview'));
        list.append(details);
      }
    } catch (error) {
      if (request === ticket) notice.textContent = error.message;
    } finally {
      if (ticket === request) preview.disabled = false;
    }
  }
  return area;
}

function toggle(label, checked, admin) {
  const box = el('input');
  box.type = 'checkbox';
  box.setAttribute('role', 'switch');
  box.setAttribute('aria-label', label);
  box.checked = checked;
  box.disabled = !admin;
  box.className = 'wa-toggle';
  return box;
}

function notificationTiming(current, admin, content, changed) {
  const settings = el('div', null, 'wa-timing');
  function field(title, input, container = settings) {
    const label = el('label', title);
    label.append(input);
    input.disabled = !admin;
    input.oninput = changed;
    container.append(label);
    return input;
  }
  const number = (title, value, min, max) =>
    field(
      title,
      Object.assign(el('input'), { type: 'number', value, min, max, step: 1, required: true }),
    );
  const reminder = number('Teacher reminder (minutes before)', current.reminderMinutes, 2, 90);
  const escalation = number('SMC escalation (minutes before)', current.escalationMinutes, 1, 89);
  const details = el('details', null, 'wa-times');
  const starts = el('div');
  details.append(el('summary', 'Period start times · SGT'), starts);
  const times = Object.entries(current.periodStarts).map(([p, value]) => [
    p,
    field('P' + p, Object.assign(el('input'), { type: 'time', value, required: true }), starts),
  ]);
  content.append(settings, details);
  return {
    changed: () =>
      +reminder.value !== current.reminderMinutes ||
      +escalation.value !== current.escalationMinutes ||
      times.some(([p, input]) => input.value !== current.periodStarts[p]),
    read() {
      if (!reminder.reportValidity() || !escalation.reportValidity())
        throw Error('Check the reminder and escalation times.');
      if (+escalation.value >= +reminder.value) {
        escalation.focus();
        throw Error('Set fewer minutes for escalation than for the reminder.');
      }
      let previous = '';
      for (const [period, input] of times) {
        if (!input.validity.valid || input.value <= previous) {
          details.open = true;
          input.focus();
          throw Error('Check P' + period + '. Each period must start after the previous one.');
        }
        previous = input.value;
      }
      return {
        reminderMinutes: +reminder.value,
        escalationMinutes: +escalation.value,
        periodStarts: Object.fromEntries(times.map(([p, input]) => [p, input.value])),
      };
    },
  };
}

export function dispatchSettings({ state, ui, admin, content, save }) {
  const categories = state.categories || [];
  const enabled = new Set(categories.filter((c) => c.enabled).map((c) => c.key));
  const menu = state.menu;
  const menuToggle = toggle('Automatic menu', !!menu?.enabled, admin);
  const fields = [];
  const submit = button('Save settings', review, 'primary');
  const switches = new Map();
  const dirty = () => {
    submit.disabled =
      !timing?.changed() &&
      categories.every((c) => c.enabled === enabled.has(c.key)) &&
      (!menu ||
        (menuToggle.checked === menu.enabled &&
          fields.every(([item, input]) => input.value.trim() === item.url)));
  };
  submit.disabled = true;
  const timing = state.timing ? notificationTiming(state.timing, admin, content, dirty) : null;
  if (menu) {
    const block = el('div', null, 'wa-menu');
    const label = el('label');
    label.append(menuToggle, 'Automatic menu');
    block.append(label);
    menuToggle.onchange = dirty;
    for (const item of menu.links) {
      const label = el('label', item.label);
      const input = el('input');
      input.maxLength = 500;
      input.type = item.key === 'office' ? 'tel' : 'url';
      input.value = item.url || '';
      input.placeholder = input.type === 'tel' ? '+65…' : 'https://';
      input.oninput = dirty;
      input.disabled = !admin;
      fields.push([item, input]);
      label.append(input);
      block.append(label);
    }
    content.append(block);
  }
  const indicator = el('span');
  indicator.className = 'wa-feedback';
  indicator.setAttribute('role', 'alert');
  function review() {
    indicator.textContent = '';
    const body = { enabled: categories.filter((c) => enabled.has(c.key)).map((c) => c.key) };
    if (state.revision != null) body.revision = state.revision;
    if (timing)
      try {
        body.timing = timing.read();
      } catch (error) {
        indicator.textContent = error.message;
        return;
      }
    if (menu) {
      const links = [];
      for (const [item, input] of fields) {
        const url = input.value.trim();
        if (url || menuToggle.checked) {
          let valid = false;
          if (item.key === 'office') valid = /^\+[1-9]\d{7,14}$/.test(url);
          else
            try {
              const target = new URL(url);
              valid =
                target.protocol === 'https:' &&
                /(^|\.)gsps\.edu\.sg$/.test(target.hostname) &&
                !target.port &&
                !target.username &&
                !target.password &&
                !target.hash;
            } catch {}
          if (!valid) {
            indicator.textContent =
              item.key === 'office'
                ? 'Enter an office phone with country code.'
                : 'Use an HTTPS school link without a fragment or sign in details.';
            input.focus();
            return;
          }
        }
        links.push({ ...item, url });
      }
      body.menu = { enabled: menuToggle.checked, links };
    }
    const dialog = modal('Save WhatsApp settings?');
    dialog.add(
      el(
        'p',
        body.enabled.length +
          ' categories enabled. ' +
          (state.enabled ? 'Automatic dispatch is on.' : 'Automatic dispatch stays off.'),
      ),
    );
    for (const c of categories)
      if (c.enabled !== enabled.has(c.key))
        dialog.add(el('strong', c.label + ' · ' + (enabled.has(c.key) ? 'On' : 'Off')));
    if (timing?.changed())
      dialog.add(
        el(
          'p',
          'Reminder ' +
            body.timing.reminderMinutes +
            ' min · Escalation ' +
            body.timing.escalationMinutes +
            ' min',
        ),
      );
    if (menu) dialog.add(el('p', 'Automatic menu · ' + (menuToggle.checked ? 'On' : 'Off')));
    dialog.submit('Save settings', () => {
      if (!content.isConnected) throw Error('Settings expired.');
      return save(body);
    });
    dialog.show();
  }
  if (state.smcSummaryTimes) content.append(el('h3','Duty SMC checks · Singapore time'),
    summaryReadout(state.smcSummaryTimes),el('p','Administrators can change these times in System config › System rules.'));
  content.append(el('h3', 'Notice categories'));
  function selectAll(value) {
    enabled.clear();
    if (value) for (const category of categories) enabled.add(category.key);
    for (const input of switches.values()) input.checked = value;
    dirty();
  }
  if (admin)
    content.append(
      actions(
        button('Select all', () => selectAll(true)),
        button('Clear all', () => selectAll(false)),
        submit,
        indicator,
      ),
    );
  else content.append(el('p', 'An administrator can change these settings.'));
  ui.render(
    'WhatsApp notice categories',
    categories.map((c) => ({ ...c, id: c.key })),
    [
      [
        'enabled',
        'Enabled',
        (c) => {
          const input = toggle(c.label, enabled.has(c.key), admin);
          input.onchange = () => {
            if (input.checked) enabled.add(c.key);
            else enabled.delete(c.key);
            dirty();
          };
          switches.set(c.key, input);
          return input;
        },
        (c) => (enabled.has(c.key) ? 'Yes' : 'No'),
      ],
      ['label', 'Notice'],
      ['description', 'When sent'],
      ['templateKey', 'Template', null, (c) => c.key === 'venue_booking' ? 'See Venues WhatsApp' : c.templateKey || c.key],
    ],
  );
}
