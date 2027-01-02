import { button, el, modal } from './ui.js';
import { whatsappInbox } from './suite-whatsapp-inbox.js';
import { dispatchSettings, previewNotices, readiness, connectionPanel } from './suite-whatsapp-settings.js';
import { actions, pick, today } from './suite-calendar-ui.js';

const columns = [
  ['name', 'Template'],
  ['language', 'Language'],
  ['status', 'Meta status'],
  ['variables', 'Fields'],
  ['note', 'Availability'],
];
const historyColumns = [
  ['time', 'When (SGT)'],
  ['dutyDate', 'Duty date'],
  ['scheduled', 'Due (SGT)'],
  ['status', 'Status'],
  ['name', 'Template'],
  ['recipient', 'Recipient'],
  ['actor', 'By'],
  ['detail', 'Details'],
];
const stamp = (value) =>
  value ? new Date(value).toLocaleString('en-SG', { timeZone: 'Asia/Singapore' }) : '';
const identity = (t) => t.name + ':' + t.language;
const blocked = (t) => t.unsupported || (t.status !== 'APPROVED' ? 'Approval required' : '');

function phone(text) {
  const n = text.trim().replace(/[\s()-]/g, '');
  if (/^(?:\+?65)?[89]\d{7}$/.test(n)) return '+65' + n.slice(-8);
  if (/^\+[1-9]\d{7,14}$/.test(n) && !n.startsWith('+65')) return n;
  return '';
}

// Render text only. Previewing an attachment or a private link must not request it.
export function previewMessage(t, values) {
  const parts = [];
  const binding = (type, index) =>
    t.bindings?.find(
      (b) => b.type === type && (index === undefined || String(b.index) === String(index)),
    )?.fields ?? [];
  const fill = (type, text = '') => {
    const slots = binding(type);
    return text.replace(/\{\{([^{}]+)\}\}/g, (marker, n) => {
      const field =
        slots.find((s) => s.parameter_name === n)?.field ||
        slots[Number(n) - 1]?.field ||
        (type === 'body' ? t.parameters[Number(n) - 1] || n : 'header_' + n);
      return (Object.hasOwn(values, field) && values[field]) || marker;
    });
  };
  const components = t.components ?? [];
  const header = components.find((c) => c.type === 'HEADER');
  if (header)
    parts.push(
      header.text
        ? fill('header', header.text)
        : [header.format, values.header_media_url].filter(Boolean).join(' · '),
    );
  parts.push(fill('body', t.body));
  const footer = components.find((c) => c.type === 'FOOTER');
  if (footer) parts.push(footer.text);
  components
    .flatMap((c) => c.buttons ?? [])
    .forEach((b, i) => {
      const field = binding('button', i)[0]?.field ?? 'linkToken';
      const value = Object.hasOwn(values, field) && values[field];
      const url = b.url?.replace('{{1}}', () => value || '{{1}}');
      parts.push([b.text, url || (b.type === 'COPY_CODE' && value)].filter(Boolean).join(' · '));
    });
  return parts.filter(Boolean).join('\n\n');
}

function invalidMediaUrl(fields) {
  if (!Object.hasOwn(fields, 'header_media_url')) return false;
  try {
    const url = new URL(fields.header_media_url);
    return url.protocol !== 'https:' || !!url.username || !!url.password;
  } catch {
    return true;
  }
}

function editor(state, onSubmit, recipient = '', draft, openDialog = modal) {
  const box = el('div', null, 'wa-editor'),
    form = el('div'),
    output = el('div');
  const templates = state.templates;
  const saved = templates.find((t) => identity(t) === draft?.key);
  const signature = (t) => JSON.stringify([t.parameters, t.components, t.bindings, t.body]);
  // A new template definition must never inherit private fields from a
  // template that changed or disappeared while the thread was refreshed.
  if (draft?.key && (!saved || signature(saved) !== draft.signature)) {
    box.append(el('p', 'The saved template changed or is no longer approved. Review a new template before replying.'),
      button('Discard saved template', () => {
        delete draft.key;
        delete draft.values;
        box.replaceWith(editor(state, onSubmit, recipient, draft, openDialog));
      }));
    return box;
  }
  const chosen = saved ||
    templates.find((t) => !blocked(t) && t.preferred) ||
    templates.find((t) => !blocked(t)) ||
    templates[0];
  const selector = pick(
    'Template',
    templates.map((t) => [identity(t), t.name + ' · ' + t.language + ' · ' + t.status]),
    identity(chosen),
    draw,
  );
  const input = (name, type = 'text') => {
    const label = el('label', name),
      field = el('input');
    field.type = type;
    field.autocomplete = 'off';
    field.maxLength = name === 'linkToken' ? 256 : 1000;
    field.spellcheck = false;
    label.append(field);
    return { field, label };
  };
  const mobile = input('Recipient mobile', 'tel');
  mobile.field.placeholder = '8 digits in Singapore or +country code';
  const header = el('label', 'Template'),
    params = el('div', null, 'wa-params');
  header.append(selector);
  const link = el('a', 'Check number in Contacts');
  link.href = '/contacts/';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  mobile.field.value = recipient ? '+' + recipient : '';
  form.append(header, ...(recipient ? [] : [mobile.label, link]), params);
  const preview = el('div', null, 'wa-preview'),
    warning = el('p');
  const review = button(recipient ? 'Review reply' : 'Review test', confirm, 'primary');
  output.append(el('strong', 'Message preview'), preview, warning, review);
  box.append(form, output);
  let template, inputs, fields;
  function draw() {
    template = templates.find((t) => identity(t) === selector.value);
    inputs = template.parameters.map((name) => [name, input(name)]);
    if (draft?.key === identity(template)) {
      for (const [key, { field }] of inputs)
        if (Object.hasOwn(draft.values, key)) field.value = draft.values[key];
    }
    params.replaceChildren(...inputs.map(([, entry]) => entry.label));
    update();
  }
  function update() {
    if (draft) {
      draft.key = identity(template);
      draft.signature = signature(template);
      draft.values = Object.fromEntries(inputs.map(([key, { field }]) => [key, field.value]));
    }
    fields = Object.fromEntries(
      inputs.map(([key, { field }]) => [key, field.value.trim().replace(/\s+/gu, ' ')]),
    );
    preview.textContent = previewMessage(template, fields) || 'No template text available.';
    const reason =
      blocked(template) ||
      (!state.ready && 'Preview only. The WhatsApp connection is unavailable.') ||
      (!recipient && !phone(mobile.field.value) && 'Enter a valid mobile number.') ||
      (Object.values(fields).some((v) => !v) && 'Complete all message fields.') ||
      (invalidMediaUrl(fields) && 'Use an HTTPS media URL without credentials.') ||
      (Object.hasOwn(fields, 'linkToken') &&
        !/^[A-Za-z0-9._~-]{1,256}$/.test(fields.linkToken) &&
        'Enter only the private link token.');
    warning.textContent =
      reason || (recipient ? 'Reply to +' + recipient : 'This test sends one real WhatsApp message.');
    review.disabled = !!reason;
  }
  function confirm() {
    update();
    if (review.disabled) return;
    const payload = {
      updatedAt: state.updatedAt,
      name: template.name,
      language: template.language,
      fields,
      ...(recipient ? { phone: recipient } : { mobile: phone(mobile.field.value) }),
    };
    const dialog = openDialog(recipient ? 'Confirm template reply' : 'Confirm WhatsApp test');
    if (!dialog) return;
    dialog.add(
      el('strong', 'Send one real message to ' + (payload.mobile || '+' + recipient) + '?'),
      el('p', payload.name + ' · ' + payload.language),
      el('div', preview.textContent, 'wa-preview'),
      el(
        'p',
        recipient ? 'Confirm the recipient and any private links.' : 'Use an authorised test recipient.',
      ),
    );
    dialog.submit(recipient ? 'Send reply' : 'Send test', async () => {
      if (!box.isConnected) throw Error('Preview expired. Review the message again.');
      if (recipient) await onSubmit(payload, preview.textContent);
      else await onSubmit({ ...payload, requestId: crypto.randomUUID() });
    });
    dialog.show();
  }
  box.oninput = update;
  draw();
  return box;
}

export function whatsappView({ ctx, ui, tab, date = today() }) {
  const admin = ctx.user.role === 'admin';
  const inbox = tab === 'WhatsApp Inbox';
  const settings = tab === 'WhatsApp settings';
  if (!admin && ctx.user.role !== 'power' && !(inbox && ctx.rosterInbox === true)) return;
  const testing = tab === 'WhatsApp testing';
  if (!document.querySelector('link[data-whatsapp]')) {
    const link = el('link');
    link.dataset.whatsapp = '';
    link.rel = 'stylesheet';
    link.href = new URL('./suite-whatsapp.css', import.meta.url);
    document.head.append(link);
  }
  const host = el('div', null, 'wa-panel'),
    notice = el('p'),
    content = el('div');
  notice.setAttribute('role', 'status');
  host.append(notice, content);
  ui.tools.append(host);
  if (inbox) return whatsappInbox({ ctx, host, notice, content, editor });
  const tableName = testing ? 'WhatsApp templates' : 'WhatsApp dispatch history';
  const table = (rows) => {
    if (settings) {
      if (!rows.length) ui.render('WhatsApp notice categories', [], [['label', 'Notice']]);
      return;
    }
    const fields = testing
      ? [
          ...columns,
          [
            'actions',
            'Preview',
            (t) =>
              button('Select', () => {
                const picker = content.querySelector('.wa-editor select');
                if (!picker) return;
                picker.value = identity(t);
                picker.onchange();
                picker.focus();
              }),
          ],
        ]
      : [...historyColumns];
    if (!testing && admin)
      fields.push(['actions', 'Action', (r) => (r.retryable ? button('Retry', () => retry(r)) : '')]);
    ui.render(tableName, rows, fields);
  };
  table([]);
  let busy = false;
  async function load(action = 'state', params, message = '') {
    if (busy || !host.isConnected) return;
    busy = true;
    content.inert = true;
    notice.textContent = message || 'Loading WhatsApp…';
    try {
      const state = await ctx.whatsapp(action, params);
      if (!host.isConnected) return;
      if (
        typeof state?.ready !== 'boolean' ||
        typeof state.enabled !== 'boolean' ||
        !Array.isArray(state.templates) ||
        state.templates.some((t) => !t?.name || !t.language || !Array.isArray(t.parameters)) ||
        !Array.isArray(state.history)
      )
        throw Error('Incomplete WhatsApp response.');
      draw(state);
      notice.textContent = message;
    } catch (error) {
      if (!host.isConnected) return;
      if (
        action === 'categories' &&
        error.status >= 400 &&
        error.status < 500 &&
        ![401, 403].includes(error.status)
      )
        throw error;
      notice.textContent = [message, error.message].filter(Boolean).join(' ');
      // A failed reload can mean the account has lost access. Discard private previews.
      content.replaceChildren(button('Reload WhatsApp', () => load()));
      table([]);
    } finally {
      busy = false;
      content.inert = false;
    }
  }
  async function send(payload) {
    if (busy || !host.isConnected) throw Error('Reload WhatsApp testing and review the message again.');
    busy = true;
    content.inert = true;
    let result;
    try {
      result = await ctx.whatsapp('test', payload);
    } catch (error) {
      // A network interruption after acceptance is ambiguous. Never retry a send automatically.
      result = { status: 'uncertain', detail: error.message };
    } finally {
      busy = false;
    }
    if (!host.isConnected) return;
    const labels = {
      accepted: 'Test accepted by WhatsApp. Delivery is pending confirmation.',
      rejected: 'WhatsApp rejected the test.',
      uncertain: 'Test outcome uncertain. Check dispatch history before sending again.',
      sending: 'Test in progress. Check dispatch history before sending again.',
    };
    const summary = Object.hasOwn(labels, result?.status) ? labels[result.status] : labels.uncertain;
    content.replaceChildren();
    await load('state', undefined, [summary, result?.detail].filter(Boolean).join(' '));
  }
  function retry(row) {
    const dialog = modal('Retry notification?');
    dialog.add(
      el('p', row.name + ' · ' + row.recipient),
      el('p', row.detail || ''),
      el('strong', 'This can send a real WhatsApp message.'),
    );
    dialog.submit('Retry message', () => load('retry', { id: row.id, requestId: crypto.randomUUID() }));
    dialog.show();
  }
  function configure(enabled) {
    const dialog = modal(enabled ? 'Enable WhatsApp dispatch?' : 'Disable WhatsApp dispatch?');
    dialog.add(
      el(
        'p',
        enabled
          ? 'Live notifications can reach staff through WhatsApp. Check recipient numbers in Contacts before enabling dispatch.'
          : 'Cancel queued messages and stop new live notifications. Messages already sent cannot be recalled. Tests remain available.',
      ),
    );
    dialog.submit(enabled ? 'Enable dispatch' : 'Disable dispatch', () =>
      load('configure', { enabled }),
    );
    dialog.show();
  }
  function draw(state) {
    const { templates, enabled, ready, updatedAt, history } = state;
    const refresh = button('Refresh from Meta', () => load('refresh'));
    refresh.disabled = !ready;
    const tools = actions(
      button('Reload', () => load()),
      refresh,
    );
    const status = el('strong', 'WhatsApp dispatch is ' + (enabled ? 'on' : 'off'));
    if (!testing && !settings && admin) {
      const toggle = button(
        enabled ? 'Disable dispatch' : 'Enable dispatch',
        () => configure(!enabled),
        'primary',
      );
      toggle.disabled = !ready && !enabled;
      tools.append(toggle);
    }
    content.replaceChildren(
      status,
      tools,
      el(
        'p',
        updatedAt
          ? 'Templates refreshed ' + stamp(updatedAt) + ' SGT'
          : 'Saved template snapshot. Approval status may have changed.',
      ),
    );
    if (!ready && !settings)
      content.append(
        el(
          'p',
          'Preview only. An administrator must configure the WHATSAPP_ACCESS_TOKEN worker secret and check the connection.',
        ),
      );
    if (!testing) content.append(readiness(state));
    if (settings) content.append(connectionPanel(state,admin,load,stamp));
    if (settings)
      return dispatchSettings({ state, ui, admin, content, save: (body) => load('categories', body) });
    if (testing) {
      content.append(el('p', 'Manual tests are independent of dispatch. Use test data only.'));
      if (templates.length) content.append(editor(state, send));
      else content.append(el('p', 'No templates available.'));
      content.append(el('h3', 'Templates · ' + templates.length));
      table(
        templates.map((t) => ({
          ...t,
          id: identity(t),
          variables: t.parameters.join(', '),
          note: blocked(t) || (ready ? 'Available for testing' : 'Preview only'),
        })),
      );
    } else {
      content.append(previewNotices({ ctx, date, state, previewMessage }));
      content.append(
        el('h3', 'Dispatch history · ' + history.length),
        el('p', 'Up to 100 recent entries. Duty date identifies the school day for a duty team summary. A blank date means no verified link. Acceptance does not confirm delivery.'),
      );
      if (!history.length) content.append(el('p', 'No messages recorded.'));
      table(
        history.map((r, i) => ({
          ...r,
          id: r.id || String(i),
          time: stamp(r.at),
          scheduled: stamp(r.due),
        })),
      );
    }
  }
  return load();
}
