import { deviceTypes, deviceImage } from './lord-devices.js';
import { equipmentBufferPeriods, locksStock, periodRange, watchClock } from './lord-schedule.js';
import { custodyFields } from './lord-custody-ui.js';
import { bookingEmail, proofLabel } from './suite-lord-proof.js';
import { button, el, modal } from './ui.js';
import { today, form, panel, actions, confirmAction, dateControl } from './suite-calendar-ui.js';
import { cartDirectory, loanReference, landing, loanList, bookingForm, bookingWhatsApp, outstandingItems, loanStatus, awaitingCheck } from './suite-lord.js';
import { dashboard, records, movementState } from './suite-overlord.js';

function brand(ctx) {
  const lord = ctx.module === 'lord';
  const header = el('header', null, lord ? 'app-header' : 'topbar'),
    identity = el('div', null, 'header-identity');
  const home = el('a'),
    logo = el('img', null, 'school-wordmark'),
    lockup = el('div', null, 'product-lockup');
  home.href = '/';
  home.title = 'GSiS home';
  logo.src = new URL('./gsps-wordmark.webp', import.meta.url);
  logo.alt = 'Gongshang Primary School';
  home.append(logo);
  lockup.append(
    el('h1', ctx.module.toUpperCase()),
    el(
      'p',
      lord
        ? 'Loan Out & Return of Devices'
        : 'Operations View for Equipment Loans, Oversight, Returns and Device Tracking',
      'subtitle',
    ),
  );
  identity.append(home, lockup);
  const controls = el('div', null, 'header-actions');
  const refresh = button('↻', () => location.reload(), 'icon-button');
  refresh.title = lord ? 'Start over' : 'Refresh schedule';
  refresh.setAttribute('aria-label', refresh.title);
  if (!lord) {
    const signout = button('Sign out', () => document.getElementById('account')?.click());
    signout.title = ctx.user.email;
    controls.append(signout);
  }
  controls.append(refresh);
  header.append(identity, controls);
  return header;
}

function inventoryChecks(fields, row, ctx) {
  const editor = fields.name.form;
  const error = editor.querySelector(':scope > [role="alert"]');
  // Enter in an early field can leave the rejection below the phone viewport.
  new MutationObserver(() => {
    if (error.textContent) error.scrollIntoView({block:'center'});
  }).observe(error, {childList:true});
  const bookings = ctx.data.bookings || [];
  if (!bookings.length) return;
  const guidance = el('p', null, 'error');
  guidance.setAttribute('role','status');
  fields.cart.closest('label').after(guidance);
  const message = ctx.user.role === 'admin'
    ? 'Open Dashboard › Action required. Check all items in person, then choose Resolve issue.'
    : 'Contact an OVERLORD administrator to verify the return.';
  // A future reservation can coexist with an earlier unverified return.
  const checks = bookings.filter(awaitingCheck);
  const lock = item => checks.find(b => locksStock(b, item, ctx.data.items)) ||
    bookings.find(b => locksStock(b, item, ctx.data.items));
  const original = lock(row);
  const remove = editor.querySelector('button.danger');
  if (remove) remove.disabled = !!original;
  function checkCart() {
    const blocked = original || lock({cart: fields.cart.value.trim()});
    guidance.textContent = !blocked ? '' : awaitingCheck(blocked) ? 'Awaiting physical check. ' + message :
      blocked.status === 'Collected' ? 'This equipment has been collected. Record the return before editing.' :
      'This equipment has an open reservation. Check Bookings before editing.';
    editor.querySelector('button.primary').disabled = !!blocked;
  }
  fields.cart.addEventListener('input', checkCart);
  checkCart();
}

function when(b) {
  if (b.status === 'Collected') {
    const state = movementState(b, Date.now());
    if (state === 'overdue') return 'Overdue';
    if (state === 'grace') return 'Grace period';
  }
  return loanStatus(b);
}
const commonFields = (name) => [
  ['name', 'Equipment', null, name],
  ['date', 'Date'],
  ['periods', 'Periods', null, periodRange],
  ['status', 'Status', null, when],
];
function bookings(data, day, all) {
  return (data.bookings || [])
    .filter((b) => all || b.date === day)
    .sort((a, b) => (a.date + a.from).localeCompare(b.date + b.from));
}

// Keep the existing read-only display separate from both signed-in workspaces.
function signage(root, ctx) {
  const ui = panel(root, ctx.user.email);
  let day = today(),
    all = false;
  function draw() {
    ui.tools.replaceChildren(
      dateControl('Day', day, (v) => {
        day = v;
        all = false;
        draw();
      }),
      button(all ? 'Selected day' : 'All dates', () => {
        all = !all;
        draw();
      }),
      button('Full screen', () => root.requestFullscreen()),
    );
    ui.render('Equipment bookings', bookings(ctx.data, day, all), commonFields());
  }
  draw();
  const timer = setInterval(() => {
    if (!document.hidden) location.reload();
  }, 120000);
  return {
    destroy() {
      clearInterval(timer);
      ui.destroy();
    },
  };
}

export function mount(root, ctx) {
  if (ctx.module === 'starlord') return signage(root, ctx);
  const lord = ctx.module === 'lord',
    manager = ['admin', 'power'].includes(ctx.user.role);
  const canExport = !lord && ctx.user.role === 'admin';
  let link = document.querySelector('link[data-equipment]');
  if (!link) {
    link = el('link');
    link.rel = 'stylesheet';
    link.href = new URL('./suite-equipment.css', import.meta.url);
    link.dataset.equipment = '';
    document.head.append(link);
  }
  document.body.classList.add('equipment', ctx.module);
  const shell = el('div', null, 'equipment-shell'),
    main = el('div', null, 'equipment-content');
  const nav = el('nav', null, 'equipment-nav'),
    status = el('div', null, 'equipment-status');
  nav.setAttribute('aria-label', ctx.module.toUpperCase());
  status.setAttribute('role', 'status');
  const users = document.querySelector('#suite-actions button:last-child');
  const connection = document.getElementById('connection');
  const listener = new MutationObserver(() => (status.textContent = connection.textContent));
  if (connection) listener.observe(connection, { childList: true, subtree: true, characterData: true });
  // The wordmark and timeline bars need the module styles before the first paint.
  if (!link.sheet) {
    shell.hidden = true;
    link.addEventListener(
      'load',
      () => {
        shell.hidden = false;
      },
      { once: true },
    );
    link.addEventListener(
      'error',
      () => {
        link.remove();
        shell.replaceChildren(
          el('p', 'Equipment styles could not load.'),
          button('Reload', () => location.reload()),
        );
        shell.hidden = false;
      },
      { once: true },
    );
  }
  const header = brand(ctx);
  shell.append(header, status, main);
  function measureHeader() {
    shell.style.setProperty('--sheet-top', header.offsetHeight + 'px');
  }
  const headerSize = lord && new ResizeObserver(measureHeader);
  if (headerSize) headerSize.observe(header);
  root.replaceChildren(shell);
  const first = lord ? 'Home' : 'Dashboard';
  let tab = first,
    day = today(),
    followToday = true,
    all = !lord,
    current,
    closed = false;
  let editing;
  function go(next, booking) {
    editing = booking;
    tab = next === 'Home' ? first : next;
    status.textContent = '';
    draw();
    window.scrollTo(0, 0);
  }
  async function save(action, values) {
    await ctx.save({ ...values, action });
    if (closed) return;
    if (action === 'editBooking') {
      editing = undefined;
      tab = 'Bookings';
      all = true;
    }
    if (action === 'book') {
      day = values.date;
      followToday = day === today();
      const own = (values.bookings || [values]).every(row => row.owner === ctx.user.email);
      tab = own ? 'Manage Bookings' : 'Bookings';
      all = true;
    }
    draw();
    if (action === 'book') window.scrollTo(0, 0);
    status.textContent = {
      book: 'Booking confirmed.',
      editBooking: 'Booking updated.',
      declare: 'Declaration recorded.',
      collect: 'Collection recorded.',
      return: 'Return recorded.',
      cancel: 'Booking cancelled.',
      item: 'Inventory saved.',
      deleteItem: 'Asset deleted.',
    }[action];
    if (action === 'collect' || action === 'return') {
      const receipt = ctx.data.bookings.find((b) => b.id === values.id);
      if (action === 'return' && receipt?.status === 'Collected') status.textContent = 'Partial return recorded. Items remain outstanding.';
      if (values.issue) status.textContent += ' Issue recorded.';
      const state = proofLabel(receipt?.proofStatus);
      if (state) status.textContent += ' Photos · ' + state;
    }
  }
  function edit(row = {}) {
    const custom = ctx.data.customDevices || [];
    const types = [...deviceTypes, ...custom.map(d => d.name)];
    const fields = form(
      row.id ? 'Edit asset' : 'Add asset',
      [
        ['name', 'Asset name'],
        ['cart', 'Cart name (optional)'],
        ['deviceType', 'Device type', [['', 'Unspecified'], ...types, ['__new__', 'Add new…']]],
        ['location', 'Collection point'],
        ['capacity', 'Quantity', 'number', { min: 1, max: 200 }],
        ['bufferPeriods', 'Turnaround periods', 'number', { min: 1, max: 4, required: true }],
        ['enabled', 'Available', 'checkbox'],
      ],
      { capacity: 1, enabled: true, ...row, bufferPeriods: equipmentBufferPeriods(row) },
      async v => {
        if (v.deviceType === '__new__') {
          v.deviceType = name.value.trim();
          if (!v.deviceType) throw Error('Enter a device type.');
          if (types.some(t => t.toLowerCase() === v.deviceType.toLowerCase()))
            throw Error('Select this device type from the list instead.');
          const task = pending;
          const result = await task;
          if (task !== pending || fields.deviceType.value !== '__new__' || name.value.trim() !== v.deviceType)
            throw Error('The device type changed. Check the preview and save again.');
          if (!result?.image) throw Error(result?.error || 'Upload a thumbnail for the new device type.');
          v.thumbnail = result.image;
        }
        await save('item', { ...v, id: row.id });
      },
      'Save changes',
      row.id && ctx.user.role === 'admin' && (editor => button('Delete asset', () => {
        const prompt = modal('Delete asset?');
        prompt.add(el('p', [row.name, row.cart].filter(Boolean).join(' · ')),
          el('p', 'This permanently removes the asset from inventory. Booking history stays available. You cannot undo this.'));
        prompt.submit('Delete permanently', async () => {
          await save('deleteItem', { id: row.id });
          editor.close();
        }, 'Keep asset');
        prompt.actions.lastElementChild.className = 'danger';
        prompt.show();
      }, 'danger')),
    );
    inventoryChecks(fields, row, ctx);
    const preview = el('img', null, 'inventory-thumbnail');
    const nameLabel = el('label', 'New device type'), name = el('input');
    name.maxLength = 40;
    nameLabel.append(name);
    const upload = el('label', 'Upload thumbnail'), file = el('input');
    file.type = 'file';
    file.accept = 'image/jpeg,image/png,image/webp';
    upload.append(file);
    const hint = el('small', 'Choose a product photo for STARLORD. JPEG, PNG or WebP up to 5 MB. Avoid people and personal details.');
    const warning = el('p', null, 'error');
    warning.setAttribute('role', 'alert');
    const details = el('div', null, 'inventory-device');
    details.append(nameLabel, upload, hint, warning);
    fields.deviceType.closest('label').after(details, preview);
    let pending, previewImage;
    function refresh() {
      const type = fields.deviceType.value, adding = type === '__new__';
      details.hidden = !adding;
      name.required = file.required = adding;
      const picture = custom.find(d => d.name === type)?.thumbnail;
      preview.alt = adding ? name.value.trim() || 'New device' : type || 'Unspecified';
      const source = adding && previewImage ? previewImage : new URL(deviceImage(type, picture), import.meta.url).href;
      if (preview.src !== source) preview.src = source;
    }
    fields.deviceType.onchange = refresh;
    name.oninput = refresh;
    file.onchange = async () => {
      warning.textContent = '';
      previewImage = null;
      const task = pending = makeThumbnail(file.files[0]).catch(e => ({ error:e.message }));
      refresh();
      const result = await task;
      if (pending !== task) return;
      previewImage = result.image;
      warning.textContent = result.error || '';
      refresh();
    };
    refresh();
  }
  async function custody(b) {
    const collect = b.status === 'Booked';
    const label = collect ? 'Collect' : 'Return';
    const dialog = modal(label + ' · ' + cartDirectory(ctx.data.items).forBooking(b).name + ' · ' + loanReference(b));
    const fields = el('fieldset');
    dialog.add(el('p', b.date + ' · ' + periodRange(b) + ' · Requested ' + b.requested), fields);
    try {
      const form = await custodyFields(fields, b, ctx.user.email, ctx.proofEnabled === true);
      if (closed) return;
      dialog.submit(label, async () => {
        const { quantities, ...declaration } = form.read();
        fields.disabled = true;
        try {
          await save(collect ? 'collect' : 'return', { ...quantities, ...declaration, id: b.id });
          await form.clear();
        } finally { fields.disabled = false; }
      });
      dialog.show();
    } catch (error) { status.textContent = error.message; }
  }
  function editBooking(b) {
    if (lord) return go('Book Devices', b);
    if (ctx.user.role !== 'admin' || b.status !== 'Booked' || b.issue || b.notifyV2?.uat) return;
    const dialog = el('dialog', null, 'lord equipment-editor');
    dialog.setAttribute('aria-label', 'Edit booking');
    document.body.append(dialog);
    const form = bookingForm(dialog, ctx, {
      day, manager, edit: b, go: () => dialog.close(),
      save: async (action, values) => {
        await ctx.save({ ...values, action });
        dialog.close();
        if (closed) return;
        day = values.date;
        followToday = day === today();
        draw();
        status.textContent = 'Booking updated.';
      },
    });
    dialog.onclose = () => {
      form?.destroy();
      dialog.remove();
    };
    dialog.oncancel = event => {
      if (dialog.querySelector('form')?.inert) event.preventDefault();
    };
    dialog.showModal();
  }
  function controls(b) {
    if (!b.owner || !['Booked', 'Collected'].includes(b.status)) return '';
    return actions(
      button(b.status === 'Booked' ? 'Collect' : 'Return', () => custody(b)),
      ctx.user.role === 'admin' && b.status === 'Booked' && !b.issue && !b.notifyV2?.uat && button('Edit booking', () => editBooking(b)),
      b.status === 'Booked' &&
        button(
          'Cancel',
          () =>
            confirmAction(
              'Cancel booking',
              cartDirectory(ctx.data.items).forBooking(b).name + ' · ' + b.date + ' · ' + periodRange(b) + ' · ' + b.owner,
              'Cancel booking',
              () => save('cancel', { id: b.id }),
            ),
          'danger',
        ),
    );
  }
  function draw() {
    current?.destroy?.();
    current = undefined;
    if (followToday) day = today();
    const area = el('div', null, 'equipment-area');
    const options = [
      first,
      'Bookings',
      'Inventory',
      ...(manager ? ['Activity'] : []),
      ...(canExport && ctx.lordHistory ? ['Notifications'] : []),
      ...(canExport ? ['REIGN'] : []),
    ];
    nav.replaceChildren(
      ...options.map((name) => {
        const b = button(name, () => go(name), name === tab ? 'primary' : '');
        if (name === tab) b.setAttribute('aria-current', 'page');
        return b;
      }),
    );
    if (ctx.user.role === 'admin' && users?.textContent === 'Users') nav.append(users);
    const home = lord && tab === 'Home';
    main.replaceChildren(...(home ? [area, nav] : [nav, area]));
    shell.classList.toggle(
      'wide',
      !lord || ['Bookings', 'Inventory', 'Activity', 'Book Devices'].includes(tab),
    );
    const { items = [], events = [] } = ctx.data;
    if (home) return landing(area, ctx, go);
    if (tab === 'Book Devices' && lord) {
      current = bookingForm(area, ctx, { day, manager, save, go, edit: editing, measureHeader });
      return;
    }
    if (lord && !options.includes(tab)) {
      current = loanList(area, ctx, { tab, controls, go, save });
      return;
    }
    if (!lord && tab === 'Dashboard') {
      current = dashboard(area, ctx, {
        day, followToday,
        controls, editBooking,
        change: (v, follow = false) => {
          day = v;
          followToday = follow;
          draw();
        },
        inventory: () => go('Inventory'),
      });
      return;
    }
    if (canExport && tab === 'REIGN') {
      current = records(area, ctx);
      return;
    }
    area.classList.add('equipment-sheet');
    current = panel(area, ctx.user.email);
    const ui = current;
    if (tab === 'Inventory') {
      if (!lord && manager) ui.tools.append(button('Add asset', () => edit(), 'primary'));
      return ui.render('Equipment', items, [
        ['name', 'Asset'],
        ['cart', 'Cart'],
        ['location', 'Collection point'],
        ['capacity', 'Quantity'],
        ['deviceType', 'Device type', null, i => i.deviceType || 'Unspecified'],
        ['bufferPeriods', 'Buffer (periods)', null, equipmentBufferPeriods],
        ['enabled', 'Available', null, (r) => (r.enabled ? 'Yes' : 'No')],
        ...(!lord && manager ? [['actions', '', (r) => button('Edit', () => edit(r))]] : []),
      ]);
    }
    if (canExport && tab === 'Notifications') {
      if (ctx.lordReadiness) {
        const checks = el('details');
        checks.append(el('summary', 'Notification readiness'));
        for (const [label, value] of ctx.lordReadiness)
          checks.append(el('p', label + ' · ' + value));
        checks.append(el('p', 'Configured means settings are present. Check the mailbox or Drive to confirm receipt.'));
        ui.tools.append(checks);
      }
      ui.tools.append(el('p', 'Refresh for the latest 100 attempts. Accepted means the provider took the request. Check delivery before resending any entry marked Review.'));
      return ui.render('Notification history', ctx.lordHistory, [
        ['at', 'Time', null, (r) => new Date(r.at).toLocaleString('en-SG', { timeZone: 'Asia/Singapore' })],
        ['reference', 'Reference'],
        ['channel', 'Channel'],
        ['kind', 'Notice', null, (r) => r.kind.replace(/([A-Z])/g, ' $1').toLowerCase()],
        ['status', 'Outcome'],
      ]);
    }
    if (tab === 'Activity')
      return ui.render('Equipment activity', events.slice().reverse(), [
        ['at', 'Time', null, (r) => new Date(r.at).toLocaleString('en-SG', { timeZone: 'Asia/Singapore' })],
        ['actor', 'Operator'],
        ['action', 'Action'],
        ['detail', 'Details'],
      ]);
    ui.tools.append(
      dateControl('Day', day, (v) => {
        day = v;
        followToday = false;
        all = false;
        draw();
      }),
      button(all ? 'Selected day' : 'All dates', () => {
        all = !all;
        draw();
      }),
    );
    if (lord) ui.tools.append(button('Book equipment', () => go('Book Devices'), 'primary'));
    const rows = bookings(ctx.data, day, all);
    const stock = cartDirectory(items);
    const {records: byBooking, refresh} = ui.render('Equipment bookings', rows, [
      ...commonFields(b => stock.forBooking(b).name),
      ['reference', 'Reference', null, loanReference],
      ['className', 'Class / TG or activity'],
      ['subject', 'Subject'],
      ['owner', 'Borrower'],
      ['requested', 'Requested'],
      ['balance', 'Outstanding', null, (b) => outstandingItems(b).join('\n')],
      ['notes', 'Notes'],
      ...(ctx.proofEnabled || ctx.data.bookings.some((b) => b.proofStatus)
        ? [['proof', 'Photos', null, (b) => proofLabel(b.proofStatus)]]
        : []),
      ...(manager ? [
        ['receipt', 'Booking email', null, b => b.notice ? bookingEmail(b.notice) : 'No record'],
        ['waReceipt', 'Booking WhatsApp', null, b => bookingWhatsApp(b.notice)],
      ] : []),
      ['actions', '', controls],
    ]);
    const active = rows.filter(b => b.status === 'Collected');
    if (active.length) {
      const stop = watchClock(() => {
        let changed = false;
        for (const b of active) {
          const cell = byBooking.get(b).querySelector('[data-field="status"]');
          const status = when(b);
          if (cell.textContent === status) continue;
          cell.textContent = status;
          changed = true;
        }
        if (changed) {
          const control = document.activeElement;
          // The table keeps data rows but recreates header buttons after a status change.
          const field = area.contains(control) && control.closest('th')?.dataset.field;
          refresh();
          const target = field ? area.querySelector(`th[data-field="${field}"] button`) : control;
          if (target && area.contains(target)) target.focus({preventScroll: true});
        }
      });
      current = {destroy() { stop(); ui.destroy(); }};
    }
  }
  draw();
  return {
    destroy() {
      closed = true;
      listener.disconnect();
      if (headerSize) headerSize.disconnect();
      current?.destroy?.();
      document.body.classList.remove('equipment', ctx.module);
    },
  };
}

// Rasterise locally so the original file and its metadata never leave the browser.
async function makeThumbnail(file) {
  if (!file || !['image/jpeg','image/png','image/webp'].includes(file.type))
    throw Error('Choose a JPEG, PNG or WebP image.');
  if (file.size > 5 * 1024 * 1024) throw Error('Choose an image up to 5 MB.');
  const bitmap = await createImageBitmap(file).catch(() => { throw Error('Cannot read this image. Choose another photo.'); });
  try {
    const canvas = el('canvas');
    canvas.width = 240;
    canvas.height = 160;
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, 240, 160);
    const scale = Math.min(240 / bitmap.width, 160 / bitmap.height);
    const w = bitmap.width * scale, h = bitmap.height * scale;
    context.drawImage(bitmap, (240 - w) / 2, (160 - h) / 2, w, h);
    for (const quality of [0.85, 0.7, 0.5]) {
      const image = canvas.toDataURL('image/jpeg', quality);
      if (image.length <= 32768) return { image };
    }
    throw Error('Choose a simpler product image.');
  } finally { bitmap.close(); }
}
