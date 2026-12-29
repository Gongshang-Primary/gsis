import { button, el } from './ui.js';
import {
  today,
  plusDays,
  pick,
  dateControl,
  form,
  actions,
  confirmAction,
  panel,
} from './suite-calendar-ui.js';

const active = (b) => b.status === 'Pending' || b.status === 'Confirmed';
const order = (a, b) => a.date.localeCompare(b.date) || a.from.localeCompare(b.from);
const roomLabel = (r) => r.unit + ' · ' + r.name;
const roomOrder = (a, b) => a.unit.localeCompare(b.unit, 'en', { numeric: true });
const blankRoom = () => ({
  id: crypto.randomUUID(),
  unit: '',
  name: '',
  capacity: 0,
  buffer: 0,
  link: '',
  enabled: false,
  notes: '',
});
const knob = (label, time, change) => {
  const field = el('input');
  field.type = 'time';
  field.setAttribute('aria-label', label);
  field.value = time;
  field.onchange = () => {
    if (field.value) change(field.value);
  };
  return field;
};
const mins = (v) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3));
export function mount(root, ctx) {
  const board = panel(root, ctx.user.email),
    admin = ctx.user.role === 'admin',
    manager = admin || ctx.user.role === 'power';
  let tab = 'Room dashboard',
    date = today(),
    from = '08:00',
    to = '09:00';
  const rooms = () => [...(ctx.data.rooms || [])].sort(roomOrder);
  let register = new Map();
  const room = (id) => register.get(id);
  const roomOptions = () => rooms().map((r) => [r.id, roomLabel(r)]);
  async function save(edit, notice) {
    const next = structuredClone(ctx.data);
    next.rooms ??= [];
    next.bookings ??= [];
    edit(next);
    await ctx.save(next);
    draw();
    ctx.status(notice);
  }
  function editRoom(row) {
    const fields = [
      ['unit', 'Unit number'],
      ['name', 'Venue name'],
      ['enabled', 'Open for bookings', ['No', 'Yes']],
      ['capacity', 'Capacity (0 if unspecified)', 'number', { min: 0 }],
      ['buffer', 'Buffer between bookings in minutes', 'number', { min: 0, max: 180 }],
      ['link', 'Shared space', [['', 'None'], ...roomOptions().filter(([id]) => id !== row?.id)]],
      ['notes', 'Booking conditions', 'area'],
    ];
    form(
      row ? 'Edit venue' : 'Add venue',
      fields,
      { ...(row || blankRoom()), enabled: row?.enabled ? 'Yes' : 'No' },
      (v) =>
        save((data) => {
          const target = row ? data.rooms.find((r) => r.id === row.id) : blankRoom();
          Object.assign(target, v, {
            enabled: v.enabled === 'Yes',
            capacity: Number(v.capacity),
            buffer: Number(v.buffer),
          });
          if (!row) data.rooms.push(target);
        }, 'Venue settings saved.'),
    );
  }
  function importRegister() {
    const existing = new Set(rooms().map((r) => r.unit.toUpperCase().replace(/\s/g, '')));
    const additions = (ctx.venues || []).filter(
      (v) => v.unit && v.name && !existing.has(v.unit.toUpperCase().replace(/\s/g, '')),
    );
    confirmAction(
      'Copy venue register?',
      additions.length +
        ' new venues will be closed to bookings until enabled. Existing room settings are preserved.',
      'Copy rooms',
      () =>
        save((data) => {
          for (const { unit, name } of additions) data.rooms.push({ ...blankRoom(), unit, name });
        }, 'Register copied.'),
    );
  }
  function editBooking(r, b, kind = 'Booking') {
    const regular = kind === 'Booking';
    const fields = [
      ['room', 'Venue', roomOptions().filter(([id]) => !regular || room(id).enabled || id === b?.room)],
      ['date', 'Date', 'date'],
      ['from', 'Start', 'time'],
      ['to', 'End', 'time'],
      ['purpose', regular ? 'Purpose' : 'Reason'],
    ];
    if (regular) fields.push(['size', 'Group size', 'number', { min: 0 }]);
    if (manager && regular) fields.push(['owner', 'Booked for', 'email', { required: true }]);
    if (!b)
      fields.push(['repeat', 'Number of weekly occurrences', 'number', { min: 1, max: 52, required: true }]);
    const initial = b || { room: r?.id, date, from, to, repeat: 1, size: 0, owner: ctx.user.email };
    form(
      b ? 'Amend ' + kind.toLowerCase() : regular ? 'Book venue' : 'Add ' + kind.toLowerCase(),
      fields,
      initial,
      (v) => {
        const count = Number(v.repeat || 1);
        if (!Number.isInteger(count) || count < 1 || count > 52)
          throw Error('Use 1 to 52 weekly occurrences.');
        const series = b?.series || (count > 1 ? crypto.randomUUID() : '');
        return save(
          (data) => {
            for (let n = 0; n < count; n++) {
              const item = {
                id: b?.id || crypto.randomUUID(),
                kind,
                room: v.room,
                date: plusDays(v.date, n * 7),
                from: v.from,
                to: v.to,
                purpose: v.purpose,
                size: Number(v.size || 0),
                owner: v.owner?.toLowerCase() || ctx.user.email,
                status: manager ? 'Confirmed' : 'Pending',
                series,
              };
              if (b) data.bookings[data.bookings.findIndex((x) => x.id === b.id)] = item;
              else data.bookings.push(item);
            }
            date = v.date;
          },
          manager ? 'Saved in V2 Venues.' : 'Submitted for approval.',
        );
      },
      manager ? 'Save' : 'Request approval',
    );
  }
  function decide(b, status, series = false) {
    const verb = { Confirmed: 'Approve', Cancelled: 'Cancel', Declined: 'Decline' }[status];
    confirmAction(
      verb + (series ? ' remaining occurrences?' : ' reservation?'),
      room(b.room).unit + ' · ' + b.date + ' · ' + b.from + '–' + b.to + ' · ' + b.purpose,
      verb,
      () =>
        save(
          (data) => {
            for (const item of data.bookings)
              if (
                item.id === b.id ||
                (series &&
                  item.series === b.series &&
                  item.owner === b.owner &&
                  active(item) &&
                  item.date >= b.date)
              )
                item.status = status;
          },
          'Reservation ' + status.toLowerCase() + '.',
        ),
    );
  }
  function draw() {
    const dates = ctx.data.bookings || [];
    const visible = rooms();
    register = new Map(visible.map((r) => [r.id, r]));
    const tabs = [
      'Room dashboard',
      'My bookings',
      ...(manager ? ['All bookings', 'Approvals'] : []),
      ...(admin ? ['Room settings'] : []),
    ];
    board.tabs.replaceChildren(
      ...tabs.map((name) =>
        button(
          name,
          () => {
            tab = name;
            draw();
          },
          tab === name ? 'primary' : '',
        ),
      ),
    );
    const tools = board.tools;
    tools.replaceChildren();
    if (tab === 'Room settings') {
      tools.append(button('Add venue', () => editRoom(), 'primary'));
      if (ctx.venues?.length) tools.append(button('Copy from Deploy', importRegister));
      const fields = [
        ['unit', 'Unit'],
        ['name', 'Venue'],
        ['enabled', 'Open', null, (r) => (r.enabled ? 'Yes' : 'No')],
        ['capacity', 'Capacity'],
        ['buffer', 'Buffer (min)'],
        ['link', 'Shared space', null, (r) => room(r.link)?.unit || ''],
        ['notes', 'Booking conditions'],
        [
          'actions',
          'Actions',
          (r) =>
            actions(
              button('Edit', () => editRoom(r)),
              button(
                'Delete',
                () =>
                  confirmAction('Delete venue?', roomLabel(r), 'Delete', () =>
                    save((data) => {
                      data.rooms = data.rooms.filter((x) => x.id !== r.id);
                    }, 'Venue deleted.'),
                  ),
                'danger',
              ),
            ),
        ],
      ];
      board.render('Room settings', visible, fields, {
        hint: 'Match rooms by unit number. Use Yes or No for Open. Omitted rooms remain.',
        applyLabel: 'Save rooms',
        previewText: 'Apply these room settings. Omitted rooms remain.',
        validate: (matrix) => matrix,
        onImport: (matrix) =>
          save((data) => {
            const seen = new Set();
            for (const [unit, name, enabled, capacity, buffer, , notes] of matrix) {
              if (seen.has(unit) || !['Yes', 'No'].includes(enabled))
                throw Error('Check duplicate units and use Yes or No for Open.');
              seen.add(unit);
              let found = data.rooms.find((r) => r.unit === unit);
              if (!found) {
                found = blankRoom();
                data.rooms.push(found);
              }
              Object.assign(found, {
                unit,
                name,
                enabled: enabled === 'Yes',
                capacity: Number(capacity),
                buffer: Number(buffer),
                notes,
              });
            }
            for (const [unit, , , , , linked] of matrix) {
              const target = data.rooms.find((r) => r.unit === linked);
              if (linked && !target) throw Error('Unknown shared space ' + linked);
              data.rooms.find((r) => r.unit === unit).link = target?.id || '';
            }
          }, 'Room settings saved.'),
      });
      return;
    }
    if (tab === 'Room dashboard') {
      tools.append(
        button('‹', () => {
          date = plusDays(date, -1);
          draw();
        }),
        dateControl('Date', date, (v) => {
          date = v;
          draw();
        }),
        button('›', () => {
          date = plusDays(date, 1);
          draw();
        }),
        button('Today', () => {
          date = today();
          draw();
        }),
        el('span', 'From'),
        knob('From', from, (v) => {
          from = v;
          draw();
        }),
        el('span', 'to'),
        knob('To', to, (v) => {
          to = v;
          draw();
        }),
      );
      if (!visible.length && admin) tools.append(button('Add venue', () => editRoom(), 'primary'));
      if (admin && visible.length)
        tools.append(
          button('Add closure', () => editBooking(null, null, 'Closure')),
          button('Block timetable', () => editBooking(null, null, 'Timetable')),
        );
      const daySlots = dates.filter((b) => active(b) && b.date === date);
      const entries = visible.map((r) => {
        const slots = daySlots
          .filter((b) => b.room === r.id || r.link === b.room || room(b.room)?.link === r.id)
          .sort(order);
        const busy = slots.some((b) => {
          const buffer = Math.max(r.buffer, room(b.room).buffer);
          return mins(from) < mins(b.to) + buffer && mins(to) + buffer > mins(b.from);
        });
        return {
          ...r,
          state: !r.enabled ? 'Closed' : to <= from ? 'Check times' : busy ? 'Busy' : 'Available',
          schedule: slots
            .map((b) => b.from + '–' + b.to + (b.room !== r.id ? ' · ' + room(b.room).unit : ''))
            .join(', '),
        };
      });
      board.render('Rooms ' + date, entries, [
        ['unit', 'Unit'],
        ['name', 'Venue'],
        ['state', 'Availability', (r) => el('strong', r.state)],
        ['capacity', 'Capacity', null, (r) => r.capacity || ''],
        ['schedule', 'Occupied today'],
        ['buffer', 'Buffer (min)'],
        ['notes', 'Booking conditions'],
        [
          'actions',
          'Actions',
          (r) =>
            actions(
              r.state === 'Available' && button('Book', () => editBooking(r)),
              admin && button('Settings', () => editRoom(r)),
            ),
        ],
      ]);
      return;
    }
    const entries = dates
      .filter((b) =>
        tab === 'My bookings'
          ? b.owner === ctx.user.email
          : tab === 'Approvals'
            ? b.status === 'Pending'
            : true,
      )
      .sort(order);
    if (visible.some((r) => r.enabled))
      tools.append(button('Book venue', () => editBooking(visible.find((r) => r.enabled)), 'primary'));
    board.render(tab, entries, [
      ['date', 'Date'],
      ['room', 'Venue', null, (b) => roomLabel(room(b.room))],
      ['from', 'From'],
      ['to', 'To'],
      ['status', 'Status'],
      ['kind', 'Type'],
      ['purpose', 'Purpose'],
      ['size', 'Group size'],
      ['owner', 'Booked for'],
      [
        'actions',
        'Actions',
        (b) => {
          if (!active(b) || (b.kind !== 'Booking' && !admin)) return '';
          const pending = manager && b.status === 'Pending';
          return actions(
            pending && button('Approve', () => decide(b, 'Confirmed'), 'primary'),
            pending && button('Decline', () => decide(b, 'Declined')),
            button('Amend', () => editBooking(null, b, b.kind)),
            button('Cancel', () => decide(b, 'Cancelled'), 'danger'),
            b.series && button('Cancel remaining', () => decide(b, 'Cancelled', true), 'danger'),
          );
        },
      ],
    ]);
  }
  draw();
  return board;
}
