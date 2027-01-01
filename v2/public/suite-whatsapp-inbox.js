import { enhanceStaffSelect } from './staff-picker.js';
import { button, el, modal } from './ui.js';
import { actions, pick } from './suite-calendar-ui.js';

const stamp = (at) =>
  at
    ? new Date(at).toLocaleString('en-SG', {
        timeZone: 'Asia/Singapore',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';
const contact = (t) => t.name || '+' + t.phone;
const replyOpen = (t) => t.replyUntil > Date.now();

async function media(ctx, phone, message) {
  const blob = await ctx.whatsapp('inboxMedia', { phone, id: message.id });
  if (blob.size > 4 * 1024 * 1024 || !blob.type.startsWith(message.type + '/'))
    throw Error('Unsupported attachment.');
  return blob;
}

export function whatsappInbox({ ctx, host, notice, content, editor }) {
  const layout = el('div', null, 'inbox-layout');
  const left = el('section', null, 'inbox-list-panel');
  const right = el('section', null, 'inbox-thread-panel');
  const tools = el('div', null, 'inbox-list-tools');
  const search = el('input');
  search.type = 'search';
  search.placeholder = 'Name, number or message';
  search.setAttribute('aria-label', 'Search conversations');
  search.maxLength = 100;
  const filter = pick(
    'Conversations',
    [
      ['open', 'Open'],
      ['unread', 'Unread'],
      ['resolved', 'Resolved'],
      ['archived', 'Archived'],
      ['all', 'All'],
    ],
    'open',
    () => list(),
  );
  const listBody = el('div', null, 'inbox-threads');
  const more = button('Load more conversations', () => list(true), 'inbox-more');
  const status = el('p', null, 'wa-connection');
  const back = button('Back to conversations', close, 'inbox-back');
  const pane = el('div');
  const drafts = new Map();
  const urls = new Set();
  let rows = [],
    people = [],
    config = {},
    thread,
    messages = [],
    audit = [],
    hasOlder = false;
  let selection = '',
    listTicket = 0,
    threadTicket = 0,
    busy = false,
    delay,
    windowTimer;
  const active = () => layout.isConnected;
  let replyId, receiptTimer, checks = 0, checking = false;
  const labels = new Map();
  const pending = new Set(['sending', 'accepted', 'sent', 'uncertain']);
  const outcome = {
    accepted: 'WhatsApp accepted your reply. Delivery pending.',
    sending: 'Sending reply.',
    uncertain: 'Delivery uncertain. Check delivery before sending again.',
    sent: 'Reply sent. Delivery pending.',
    delivered: 'Reply delivered.',
    read: 'Reply read.',
    rejected: 'Reply rejected.',
    failed: 'Delivery failed.',
  };
  function tell(text) {
    replyId = undefined;
    delete notice.dataset.delivery;
    notice.textContent = text;
  }
  function showOutcome(message) {
    notice.dataset.delivery = message.status;
    notice.textContent = [
      outcome[message.status] || 'Check delivery before sending again.', message.detail,
    ].filter(Boolean).join(' ');
  }
  const deliveryLabel = (m) => [m.status, m.detail].filter(Boolean).join(' · ');

  // One bounded check after delivery can also pick up a read receipt.
  const followUp = new Set();
  function scheduleReceipts() {
    clearTimeout(receiptTimer);
    if (!active() || document.hidden || checking || checks >= 8 || !selection) return;
    if (!followUp.size && !messages.some(m => m.direction === 'out' && pending.has(m.status))) return;
    receiptTimer = setTimeout(checkReceipts, Math.min(30000, 2000 * 2 ** checks));
  }
  async function checkReceipts() {
    if (!active() || document.hidden || busy || checking) return;
    const phone = selection, ticket = threadTicket;
    const ids = messages.filter(m => m.direction === 'out' &&
      (pending.has(m.status) || followUp.has(m.id))).slice(-50).map(m => m.id);
    if (!ids.length) return;
    checking = true;
    checks++;
    try {
      const result = await ctx.whatsapp('inboxReceipts', { phone, ids });
      if (!active() || ticket !== threadTicket || document.hidden) return;
      followUp.clear();
      const updates = new Map(result.messages.map(m => [m.id, m]));
      const history = pane.querySelector('.inbox-history');
      const top = history.scrollTop;
      for (const message of messages) {
        const next = updates.get(message.id);
        if (!next || !ids.includes(message.id) || message.status === next.status) continue;
        if (next.status === 'delivered') followUp.add(message.id);
        message.status = next.status;
        message.detail = next.detail;
        labels.get(message.id).textContent = deliveryLabel(message);
        if (message.id === replyId) showOutcome(message);
      }
      history.scrollTop = top;
    } catch (error) {
      // A failed read says nothing about delivery. Never repeat a send.
      if (ticket === threadTicket && ([401, 403].includes(error.status) || /Sign in again/i.test(error.message)))
        failed(error);
    } finally {
      if (ticket === threadTicket) {
        checking = false;
        scheduleReceipts();
      }
    }
  }
  function stopReceipts() {
    clearTimeout(receiptTimer);
    checking = false;
    followUp.clear();
  }
  function release() {
    stopReceipts();
    labels.clear();
    clearTimeout(windowTimer);
    right.querySelectorAll('audio').forEach((a) => a.pause());
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear();
  }
  function failed(error) {
    if (!active()) return;
    tell(error.message);
    if ([401, 403].includes(error.status) || /Sign in again/i.test(error.message)) {
      drafts.clear();
      release();
      content.replaceChildren();
    }
  }
  function close() {
    selection = '';
    tell('');
    threadTicket++;
    release();
    layout.classList.remove('inbox-show-thread');
    pane.replaceChildren(el('p', 'Select a conversation.', 'inbox-empty'));
    drawList();
  }
  function drawList() {
    listBody.replaceChildren();
    for (const row of rows) {
      const b = button('', () => open(row.phone), 'inbox-conversation');
      if (selection === row.phone) b.setAttribute('aria-current', 'true');
      const title = el('span', null, 'inbox-conversation-top');
      title.append(el('strong', contact(row)), el('time', stamp(row.lastAt)));
      const info = el('span', null, 'inbox-conversation-state');
      if (row.name) info.append('Unverified profile · ');
      if (row.unread) info.append(el('strong', row.unread + ' unread', 'inbox-alert'));
      info.append(
        [
          row.archived ? 'Archived' : row.resolved ? 'Resolved' : 'Open',
          row.assignedTo || 'Unassigned',
          drafts.get(row.phone) ? 'Draft' : '',
        ]
          .filter(Boolean)
          .join(' · '),
      );
      b.append(title, el('span', row.lastText, 'inbox-preview'), info);
      listBody.append(b);
    }
    if (!rows.length) listBody.append(el('p', 'No conversations.', 'inbox-empty'));
  }
  async function list(append = false) {
    clearTimeout(delay);
    const ticket = ++listTicket;
    more.disabled = true;
    if (!append) more.hidden = true;
    try {
      const result = await ctx.whatsapp('inboxList', {
        q: search.value.trim(),
        filter: filter.value,
        offset: append ? rows.length : 0,
      });
      if (!active() || ticket !== listTicket) return;
      config = result;
      people = result.people || [];
      rows = [...new Map([...(append ? rows : []), ...result.threads].map((t) => [t.phone, t])).values()];
      status.textContent = [
        !result.configured && 'Incoming messages unavailable.',
        !result.ready && 'Replies unavailable.',
      ]
        .filter(Boolean)
        .join(' ');
      status.hidden = !status.textContent;
      more.hidden = !result.more;
      drawList();
      const latest = rows.find((t) => t.phone === selection);
      if (
        !busy && latest &&
        thread?.phone === selection &&
        (latest.lastId > thread.lastId || latest.lastAt > thread.lastAt)
      )
        tell('New messages. Refresh this conversation.');
    } catch (error) {
      if (ticket === listTicket) failed(error);
    } finally {
      if (ticket === listTicket) more.disabled = false;
    }
  }
  async function open(phone, older = false) {
    stopReceipts();
    checks = 0;
    const ticket = ++threadTicket;
    const changed = phone !== selection;
    if (changed) {
      release();
      tell('');
      selection = phone;
      thread = null;
      messages = [];
      layout.classList.add('inbox-show-thread');
      pane.replaceChildren(el('p', 'Loading conversation…', 'inbox-empty'));
      drawList();
    }
    const scroller = pane.querySelector('.inbox-history');
    const offset = scroller && scroller.scrollHeight - scroller.scrollTop;
    try {
      const result = await ctx.whatsapp('inboxThread', {
        phone,
        ...(older ? { before: messages[0].id } : {}),
      });
      if (!active() || ticket !== threadTicket) return;
      if (result.thread.phone !== phone) throw Error('Refresh this conversation.');
      thread = result.thread;
      audit = result.audit || [];
      hasOlder = result.more;
      messages = older ? [...result.messages, ...messages] : result.messages;
      const reply = messages.find(m => m.id === replyId && m.direction === 'out');
      if (reply) showOutcome(reply);
      drawThread(older ? offset : 0);
      if (changed) pane.querySelector('h3').focus({ preventScroll: true });
    } catch (error) {
      if (ticket !== threadTicket) return;
      failed(error);
      if (active() && changed) pane.replaceChildren(button('Retry conversation', () => open(phone)));
    }
  }
  async function change(operation, values) {
    if (!active() || busy || thread?.phone !== selection) throw Error('Refresh this conversation first.');
    const phone = selection;
    stopReceipts();
    busy = layout.inert = true;
    threadTicket++;
    tell('');
    try {
      const result = await ctx.whatsapp(operation, { phone, ...values });
      if (!active()) return;
      if (operation === 'inboxRemove') {
        drafts.delete(phone);
        rows = rows.filter((row) => row.phone !== phone);
        messages = [];
        audit = [];
        thread = null;
        close();
        tell('Conversation removed.');
        await list();
        return;
      }
      if (operation === 'inboxArchive' || operation === 'inboxUnarchive') {
        tell(operation === 'inboxArchive' ? 'Conversation archived.' : 'Conversation unarchived.');
      }
      if (operation === 'inboxReply') {
        if (!['failed', 'rejected'].includes(result.status)) drafts.delete(phone);
        replyId = result.id;
        showOutcome(result);
      }
      await Promise.all([list(), open(phone)]);
    } catch (error) {
      failed(error);
      if (!active()) return;
      if (error.status === 404) {
        drafts.delete(phone);
        close();
        await list();
        return;
      }
      if (operation === 'inboxReply') {
        // A lost response can follow provider acceptance. Never retry automatically.
        tell(
          error.status >= 400 && error.status < 500
            ? error.message
            : 'Delivery uncertain. Refresh this conversation before sending again.',
        );
      } else drawThread();
    } finally {
      busy = layout.inert = false;
      scheduleReceipts();
    }
  }
  function messageNode(m) {
    const outbound = m.direction === 'out';
    const bubble = el('article', null, 'inbox-message ' + (outbound ? 'inbox-outbound' : 'inbox-inbound'));
    const meta = el('div', null, 'inbox-message-meta');
    meta.append(el('strong', outbound ? m.actor || 'School' : contact(thread)), el('time', stamp(m.at)));
    bubble.append(meta, el('p', m.text || m.type, 'inbox-message-text'));
    if (outbound) {
      const label = el('div', deliveryLabel(m), 'inbox-delivery');
      labels.set(m.id, label);
      bubble.append(label);
    }
    if (m.media && ['audio', 'image'].includes(m.type)) {
      const phone = selection;
      const load = button(m.type === 'image' ? 'View image' : 'Load audio', async () => {
        load.disabled = true;
        try {
          const data = await media(ctx, phone, m);
          if (!load.isConnected) return;
          const url = URL.createObjectURL(data);
          urls.add(url);
          const item = el(m.type === 'image' ? 'img' : 'audio');
          if (m.type === 'image') item.alt = 'WhatsApp image';
          else item.controls = true;
          item.src = url;
          load.replaceWith(item);
        } catch (error) {
          if (load.isConnected) failed(error);
        } finally {
          load.disabled = false;
        }
      });
      bubble.append(load);
    }
    return bubble;
  }
  function drawThread(offset = 0) {
    release();
    const phone = thread.phone;
    const heading = el('div', null, 'inbox-thread-heading');
    const identity = el('div');
    const name = el('h3', contact(thread));
    name.tabIndex = -1;
    identity.append(
      name,
      el(
        'small',
        [
          thread.name ? '+' + phone + ' · Unverified WhatsApp profile' : 'School WhatsApp',
          thread.archived ? 'Archived' : '',
        ]
          .filter(Boolean)
          .join(' · '),
      ),
    );
    heading.append(
      identity,
      button('Refresh conversation', () => {
        if (!replyId) tell('');
        open(phone);
      }),
    );
    const routing = el('div', null, 'inbox-routing');
    const through = messages.at(-1)?.id;
    if (through) {
      const who = el('label', 'Assigned to');
      who.append(
        enhanceStaffSelect(pick(
          'Assigned to',
          [['', 'Unassigned'], ...new Set([...people, thread.assignedTo].filter(Boolean))],
          thread.assignedTo || '',
          (assignedTo) => change('inboxAssign', { through, assignedTo }),
        )),
      );
      routing.append(who);
      if (thread.unread) routing.append(button('Mark read', () => change('inboxRead', { through })));
      routing.append(
        button(thread.resolved ? 'Reopen' : 'Resolve', () =>
          change('inboxResolve', { through, resolved: !thread.resolved }),
        ),
      );
    }
    if (through && ctx.user.role === 'admin') {
      const archived = !!thread.archived;
      function confirm(action) {
        const dialog = modal(action + ' conversation?');
        dialog.add(
          el('strong', '+' + phone),
          el(
            'p',
            {
              Archive: 'Keep all messages in Archived. New messages also appear in Unread.',
              Unarchive: 'Return this conversation to ' + (thread.resolved ? 'Resolved' : 'Open') + '.',
              Remove:
                'Permanently remove all messages, attachments and conversation history from this Inbox. This cannot be undone.',
            }[action],
          ),
        );
        dialog.submit(action === 'Remove' ? 'Remove permanently' : action + ' conversation', () => {
          if (selection !== phone || !routing.isConnected) throw Error('Refresh this conversation first.');
          return change('inbox' + action, { through, archived, confirmed: true });
        });
        dialog.show();
      }
      const choice = archived ? 'Unarchive' : 'Archive';
      routing.append(
        button(choice, () => confirm(choice)),
        button('Remove', () => confirm('Remove'), 'danger'),
      );
    }
    const history = el('div', null, 'inbox-history');
    if (hasOlder && messages.length) history.append(button('Load older messages', () => open(phone, true)));
    if (!messages.length) history.append(el('p', 'No messages.'));
    else history.append(...messages.map(messageNode));
    pane.replaceChildren(heading, routing, history, composer(phone));
    history.scrollTop = history.scrollHeight - offset;
    scheduleReceipts();
    if (audit.length) {
      const details = el('details', null, 'inbox-audit');
      details.append(el('summary', 'Conversation history'));
      for (const log of audit) details.append(el('p', [stamp(log.at), log.actor, log.action].join(' · ')));
      pane.append(details);
    }
  }
  function composer(phone) {
    const box = el('div', null, 'inbox-compose');
    const text = el('textarea');
    text.maxLength = 4096;
    text.value = drafts.get(phone) || '';
    text.setAttribute('aria-label', 'Reply');
    text.placeholder = 'Reply from the school number';
    const info = el('small');
    const review = button(
      'Review reply',
      () => {
        if (!replyOpen(thread)) return update();
        const body = text.value.trim();
        const dialog = modal('Confirm WhatsApp reply');
        dialog.add(
          el('strong', '+' + phone),
          el('small', thread.name ? thread.name + ' · Unverified profile' : ''),
          el('div', body, 'wa-preview'),
        );
        dialog.submit('Send reply', () => {
          if (!box.isConnected || !replyOpen(thread))
            throw Error('Reply window closed. Refresh and choose a template.');
          return change('inboxReply', { text: body, requestId: crypto.randomUUID() });
        });
        dialog.show();
      },
      'primary',
    );
    const template = button('Use approved template', async () => {
      template.disabled = true;
      try {
        const result = await ctx.whatsapp('inboxTemplates', {});
        if (!box.isConnected) return;
        const templates = result.templates.filter((t) => t.status === 'APPROVED' && !t.unsupported);
        if (!templates.length) throw Error('No approved templates available.');
        const cancel = button('Back to text reply', () => box.replaceWith(composer(phone)));
        box.replaceChildren(
          cancel,
          editor(
            { ...result, templates, ready: config.ready },
            (payload) => change('inboxReply', payload),
            phone,
          ),
        );
      } catch (error) {
        if (box.isConnected) failed(error);
      } finally {
        template.disabled = false;
      }
    });
    function update() {
      const open = replyOpen(thread);
      text.hidden = review.hidden = !open;
      review.disabled = !config.ready || !text.value.trim();
      template.disabled = !config.ready;
      info.textContent = open
        ? 'Reply by ' + stamp(thread.replyUntil) + ' SGT · ' + text.value.length + '/4096'
        : 'Reply window closed. Use an approved template.';
    }
    text.oninput = () => {
      if (text.value) drafts.set(phone, text.value);
      else drafts.delete(phone);
      update();
    };
    box.append(info, text, actions(review, template));
    update();
    if (replyOpen(thread))
      windowTimer = setTimeout(
        () => {
          if (box.isConnected) update();
        },
        thread.replyUntil - Date.now() + 50,
      );
    return box;
  }
  function refresh() {
    tell('');
    list();
    if (selection) open(selection);
  }
  search.oninput = () => {
    ++listTicket;
    clearTimeout(delay);
    delay = setTimeout(() => list(), 250);
  };
  tools.append(search, actions(filter, button('Refresh inbox', refresh)));
  left.append(tools, listBody, more);
  right.append(back, pane);
  layout.append(left, right);
  content.append(status, layout);
  close();
  const poll = setInterval(() => {
    if (
      !document.hidden &&
      !busy &&
      !document.querySelector('dialog[open]') &&
      !search.value &&
      rows.length <= 50
    )
      list();
  }, 45000);
  document.addEventListener('visibilitychange', scheduleReceipts);
  const observer = new MutationObserver(() => {
    if (active()) return;
    observer.disconnect();
    document.removeEventListener('visibilitychange', scheduleReceipts);
    clearInterval(poll);
    clearTimeout(delay);
    release();
    drafts.clear();
  });
  observer.observe(host.closest('main') || document.body, { childList: true, subtree: true });
  return list();
}
