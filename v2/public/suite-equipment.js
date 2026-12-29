import { button, el } from './ui.js';
import { today, pick, form, panel, actions, confirmAction, dateControl } from './suite-calendar-ui.js';
export function mount(root, ctx) {
  const app = ctx.module,
    manager = ctx.user.role !== 'user',
    sign = app === 'starlord',
    admin = app === 'overlord' && manager;
  let tab = admin ? 'Inventory' : 'Bookings',
    day = today(),
    all = admin;
  const ui = panel(root, ctx.user.email);
  async function save(action, values) {
    await ctx.save({ ...values, action });
    draw();
  }
  function edit(row = {}) {
    form(
      row.id ? 'Edit asset' : 'Add asset',
      [
        ['name', 'Asset name'],
        ['cart', 'Cart name (optional)'],
        ['location', 'Collection point'],
        ['capacity', 'Quantity', 'number', { min: 1, max: 200 }],
        ['buffer', 'Turnaround minutes', 'number', { min: 0, max: 120 }],
        ['enabled', 'Available', 'checkbox'],
      ],
      { capacity: 1, buffer: 0, enabled: true, ...row },
      (v) => save('item', { ...v, id: row.id }),
    );
  }
  function book() {
    const groups = new Map();
    for (const i of ctx.data.items.filter((i) => i.enabled)) {
      const key = i.cart ? 'cart:' + i.cart : i.id;
      if (!groups.has(key))
        groups.set(key, { id: i.id, name: i.cart || i.name, capacity: 0, location: i.location });
      groups.get(key).capacity += i.capacity;
    }
    const choices = Array.from(groups.values(), (g) => [
      g.id,
      g.name + ' · ' + g.capacity + ' · ' + g.location,
    ]);
    if (!choices.length) return ctx.status('No available equipment. Add inventory in OVERLORD.');
    form(
      'Book equipment',
      [
        ['item', 'Equipment', choices],
        ['requested', 'Quantity requested', 'number', { min: 1, max: 200 }],
        ['date', 'Date', 'date'],
        ['from', 'Start', 'time'],
        ['to', 'End', 'time'],
        ...(manager ? [['owner', 'Borrower', 'email']] : []),
        ['notes', 'Notes', 'area'],
      ],
      { item: choices[0][0], requested: 1, date: day, from: '08:00', to: '09:00', owner: ctx.user.email },
      async (v) => {
        await save('book', v);
        day = v.date;
        draw();
      },
      'Book',
    );
  }
  function custody(b) {
    const collect = b.status === 'Booked',
      label = collect ? 'Collect' : 'Return';
    let remaining = b.requested;
    const defaults = {},
      fields = b.items.map((i) => {
        const max = collect ? i.capacity : i.out - i.returned;
        defaults[i.id] = collect ? Math.min(max, remaining) : max;
        remaining -= defaults[i.id];
        return [i.id, i.name + ' · up to ' + max, 'number', { min: 0, max }];
      });
    form(
      label + ' · ' + b.name,
      fields,
      defaults,
      (v) => save(collect ? 'collect' : 'return', { ...v, id: b.id }),
      label,
    );
  }
  function draw() {
    const { items = [], bookings = [], events = [] } = ctx.data;
    ui.tabs.replaceChildren(
      ...(sign ? [] : ['Bookings', 'Inventory', ...(manager ? ['Activity'] : [])]).map((t) =>
        button(
          t,
          () => {
            tab = t;
            draw();
          },
          t === tab ? 'primary' : '',
        ),
      ),
    );
    ui.tools.replaceChildren();
    if (tab === 'Inventory') {
      if (admin) ui.tools.append(button('Add asset', () => edit(), 'primary'));
      return ui.render('Equipment', items, [
        ['name', 'Asset'],
        ['cart', 'Cart'],
        ['location', 'Collection point'],
        ['capacity', 'Quantity'],
        ['buffer', 'Buffer (min)'],
        ['enabled', 'Available', null, (r) => (r.enabled ? 'Yes' : 'No')],
        ...(admin ? [['actions', '', (r) => button('Edit', () => edit(r))]] : []),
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
        all = false;
        draw();
      }),
      button(all ? 'Selected day' : 'All dates', () => {
        all = !all;
        draw();
      }),
    );
    if (app === 'lord') ui.tools.append(button('Book equipment', book, 'primary'));
    if (sign) ui.tools.append(button('Full screen', () => root.requestFullscreen()));
    const rows = bookings
      .filter((b) => all || b.date === day)
      .sort((a, b) => (a.date + a.from).localeCompare(b.date + b.from));
    ui.render('Equipment bookings', rows, [
      ['name', 'Equipment'],
      ['date', 'Date'],
      ['from', 'From'],
      ['to', 'To'],
      [
        'status',
        'Status',
        null,
        (b) =>
          b.status === 'Collected' && Date.parse(b.date + 'T' + b.to + ':00+08:00') < Date.now()
            ? 'Overdue'
            : b.status,
      ],
      ...(sign
        ? []
        : [
            ['owner', 'Borrower'],
            ['requested', 'Requested'],
            [
              'balance',
              'Outstanding',
              null,
              (b) => b.items?.map((i) => i.name + ' × ' + (i.out - i.returned)).join('\n') || '',
            ],
            ['notes', 'Notes'],
            [
              'actions',
              '',
              (b) =>
                !b.owner || !['Booked', 'Collected'].includes(b.status)
                  ? ''
                  : actions(
                      button(b.status === 'Booked' ? 'Collect' : 'Return', () => custody(b)),
                      b.status === 'Booked' &&
                        button(
                          'Cancel',
                          () =>
                            confirmAction('Cancel booking', b.name + ' · ' + b.date, 'Cancel booking', () =>
                              save('cancel', { id: b.id }),
                            ),
                          'danger',
                        ),
                    ),
            ],
          ]),
    ]);
  }
  draw();
  const timer = sign
    ? setInterval(() => {
        if (!document.hidden) location.reload();
      }, 120000)
    : null;
  return {
    destroy() {
      clearInterval(timer);
      ui.destroy();
    },
  };
}
