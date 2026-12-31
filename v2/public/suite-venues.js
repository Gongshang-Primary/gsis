import { installTableScroll } from './table.js';
import { interval, linkedRooms, venueConflict } from './venue-time.js';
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

// A booking date is required. Clearing the picker must not leave the old
// day's grid and active booking controls under a blank label.
function bookingDate(label, read, change) {
  const field = dateControl(label, read(), change);
  field.addEventListener('change', () => {
    if (!field.value) field.value = read();
  });
  return field;
}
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
  field.onchange = () => change(field.value);
  return field;
};
const mins = (v) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3));
const clock = (n) => String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
const slots = Array.from({ length: 22 }, (_, i) => ({ from: clock(420 + i * 30), to: clock(450 + i * 30) }));
const tone = (label) =>
  ({ Booked: 'confirmed', Pending: 'pending', Timetable: 'tt', Buffer: 'buffer', Closed: 'closed' })[label];
const matchesRoom = (r, search) => {
  const text = [r.unit, r.name, r.notes].join(' ').toLowerCase();
  return search
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((part) => text.includes(part));
};
function field(label, control, cls = '') {
  const wrapper = el('label', null, 'field ' + cls);
  wrapper.append(el('span', label, 'field-label'), control);
  return wrapper;
}
export function mount(root, ctx) {
  if (!document.querySelector('#venue-styles')) {
    const style = el('link');
    style.id = 'venue-styles';
    style.rel = 'stylesheet';
    style.href = new URL('./suite-venues.css', import.meta.url);
    document.head.append(style);
  }
  root.classList.add('venue-board');
  const nav = el('nav', null, 'main-nav');
  nav.setAttribute('aria-label', 'Venues');
  const sheet = el('section', null, 'card');
  const board = panel(sheet, ctx.user.email),
    admin = ctx.user.role === 'admin',
    manager = admin || ctx.user.role === 'power';
  let cleanup = () => {},
    chosen = '',
    anchor = null,
    purpose = '',
    query = '',
    repeating = false,
    count = 2;
  const linked = (r, b) => linkedRooms(r, room(b.room));
  const overlaps = (r, b, start, end, when = date) =>
    venueConflict(
      interval(r, when, mins(start), mins(end)),
      interval(room(b.room), b.date, mins(b.from), mins(b.to)),
    );
  const nearby = (dates, when) => {
    const days = new Set([when, plusDays(when, -1), plusDays(when, 1)]);
    return dates.filter((b) => active(b) && days.has(b.date));
  };
  let tab = 'Book a venue',
    date = today(),
    clockDay = date,
    followToday = true,
    timeEdited = false,
    from = '08:00',
    to = '09:00';
  const dayNotice = el('p', '', 'error');
  dayNotice.setAttribute('role', 'status');
  function warnIfPast(notice, value) {
    const day = today();
    const message = value && value < day
      ? 'Today is ' + day + ' in Singapore. Check the earlier booking date before saving.' : '';
    notice.hidden = !message;
    if (notice.textContent !== message) notice.textContent = message;
  }
  let refreshGrid, refreshDialog;
  function checkDay() {
    const day = today();
    if (day === clockDay) return;
    if (refreshDialog) refreshDialog();
    const focus = document.activeElement;
    if (document.querySelector('dialog[open]') ||
        (root.contains(focus) && focus.matches('input[type=date],input[type=time]'))) return;
    clockDay = day;
    // Keep deliberate dates and work in progress. An untouched page follows Singapore today.
    const advance = followToday && !chosen && !purpose && !repeating && !timeEdited;
    if (advance) {
      date = day;
      refreshGrid?.(day, true);
    }
    warnIfPast(dayNotice, date);
    if ((tab === 'Room dashboard' && advance) ||
        (tab === 'My bookings' && ['Upcoming', 'Past'].includes(mine))) draw();
  }
  const rooms = () => [...(ctx.data.rooms || [])].sort(roomOrder);
  let register = new Map();
  const room = (id) => register.get(id);
  const roomOptions = () => rooms().map((r) => [r.id, roomLabel(r)]);
  async function save(edit, notice, onSaved) {
    const next = structuredClone(ctx.data);
    next.rooms ??= [];
    next.bookings ??= [];
    edit(next);
    await ctx.save(next);
    onSaved?.();
    draw();
    ctx.status(notice);
  }
  function editRoom(row) {
    const fields = [
      ['unit', 'Unit number'],
      ['name', 'Venue name'],
      ['enabled', 'Open for bookings', ['No', 'Yes']],
      ['capacity', 'Capacity (0 if unknown)', 'number', { min: 0 }],
      ['buffer', 'Buffer (minutes)', 'number', { min: 0, max: 180 }],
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
  const publishedRooms = (ctx.venues || []).filter((v) => v.unit?.trim() && v.name?.trim());
  function setupHint(visible) {
    if (!visible.length) {
      if (!admin) return 'No venues yet. Ask a Venues administrator to add rooms.';
      return publishedRooms.length
        ? 'Add a venue or copy rooms from the latest published Deploy plan. Copied rooms start closed.'
        : 'Choose Add venue to set up a room. No rooms are available to copy from a published Deploy plan.';
    }
    if (!visible.some((r) => r.enabled))
      return admin
        ? 'All rooms are closed. In Room settings, edit a room and set Open for bookings to Yes.'
        : 'All rooms are closed. Ask a Venues administrator about availability.';
    return '';
  }
  function setupButtons() {
    return [
      button('Add venue', () => editRoom(), 'primary'),
      ...(publishedRooms.length ? [button('Copy from Deploy', importRegister)] : []),
    ];
  }
  function importRegister() {
    const existing = new Set(rooms().map((r) => r.unit.toUpperCase().replace(/\s/g, '')));
    const additions = publishedRooms.filter((v) => !existing.has(v.unit.toUpperCase().replace(/\s/g, '')));
    confirmAction(
      'Copy venue register?',
      additions.length + ' new rooms. Bookings stay closed until enabled. Existing rooms stay unchanged.',
      'Copy rooms',
      () =>
        save((data) => {
          for (const { unit, name } of additions) data.rooms.push({ ...blankRoom(), unit, name });
        }, 'Register copied.'),
    );
  }
  function editBooking(r, b, kind = 'Booking', draft = null) {
    const regular = kind === 'Booking';
    const fields = [
      ['room', 'Venue', roomOptions().filter(([id]) => !regular || room(id).enabled || id === b?.room)],
      ['date', 'Date', 'date', { required: true }],
      ['from', 'Start', 'time', { required: true }],
      ['to', 'End', 'time', { required: true }],
      ['purpose', regular ? 'Purpose' : 'Reason', 'area', { required: true, maxLength: 300 }],
    ];
    if (regular) fields.push(['size', 'Group size', 'number', { min: 0 }]);
    if (manager && regular) fields.push(['owner', 'Booked for', 'email', { required: true }]);
    if (!b)
      fields.push(['repeat', 'Number of weekly occurrences', 'number', { min: 1, max: 52, required: true }]);
    const fresh = !draft && followToday && tab !== 'Room dashboard';
    const initial = b || { room: r?.id, date: fresh ? today() : date, from, to, repeat: 1, size: 0, owner: ctx.user.email, ...draft };
    const inputs = form(
      b ? 'Amend ' + kind.toLowerCase() : regular ? 'Book venue' : 'Add ' + kind.toLowerCase(),
      fields,
      initial,
      (v) => {
        const occurrences = Number(v.repeat || 1);
        if (!Number.isInteger(occurrences) || occurrences < 1 || occurrences > 52)
          throw Error('Use 1 to 52 weekly occurrences.');
        const series = b?.series || (occurrences > 1 ? crypto.randomUUID() : '');
        return save(
          (data) => {
            for (let n = 0; n < occurrences; n++) {
              const item = {
                id: b?.id || crypto.randomUUID(),
                kind,
                room: v.room,
                date: plusDays(v.date, n * 7),
                from: v.from,
                to: v.to,
                purpose: v.purpose,
                size: Number(v.size || 0),
                owner: v.owner?.toLowerCase() || b?.owner || ctx.user.email,
                status: manager ? 'Confirmed' : 'Pending',
                series,
              };
              if (b) data.bookings[data.bookings.findIndex((x) => x.id === b.id)] = item;
              else data.bookings.push(item);
            }
          },
          manager ? 'Booking saved.' : 'Submitted for approval.',
          () => {
            if (date !== v.date) followToday = v.date === today();
            date = v.date;
            timeEdited = false;
            anchor = null;
            chosen = '';
            if (draft) {
              purpose = '';
              repeating = false;
              count = 2;
            }
          },
        );
      },
      manager ? 'Save' : 'Request approval',
    );
    const notice = dayNotice.cloneNode(false);
    inputs.date.closest('label').after(notice);
    refreshDialog = () => warnIfPast(notice, inputs.date.value);
    inputs.date.addEventListener('input', refreshDialog);
    inputs.date.closest('dialog').addEventListener('close', () => {
      refreshDialog = null;
      checkDay();
    }, { once: true });
    refreshDialog();
  }
  function decide(b, status, series = false) {
    const verb = { Confirmed: 'Approve', Cancelled: 'Cancel', Declined: 'Decline' }[status];
    confirmAction(
      verb + (series ? ' remaining occurrences?' : ' reservation?'),
      room(b.room).unit + ' · ' + b.date + ' · ' + b.from + '–' + b.to + ' · ' + b.purpose,
      status === 'Cancelled' ? (series ? 'Cancel series' : 'Cancel booking') : verb,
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
  // These are time shortcuts. V2 stores and checks exact times, including off-grid bookings.
  function bookPage(visible, dates) {
    const card = el('section', null, 'card');
    const heading = el('div', null, 'section-heading'),
      intro = el('div');
    intro.append(
      el('h2', 'Book a venue'),
      el('p', setupHint(visible) || 'Select the first and last slots in one row.'),
    );
    // Preserve focus, filter and scroll position. Only replace the state of
    // affected slots when changing day, not thousands of controls.
    function changeDate(value, follow = false) {
      followToday = follow;
      date = picker.value = value;
      warnIfPast(dayNotice, date);
      anchor = null;
      chosen = venue.value = '';
      setDay();
      for (const r of visible) {
        const row = rows.get(r.id);
        for (const i of slots.keys()) updateCell(row.cells[i + 1].firstChild, r, i);
      }
      reflect();
      updateNow();
    }
    intro.append(dayNotice);
    heading.append(intro);
    card.append(heading);
    if (!visible.length) {
      if (admin) card.append(actions(...setupButtons()));
      return card;
    }
    const picker = bookingDate('Booking date', () => date, changeDate);
    refreshGrid = changeDate;
    heading.append(button('Today', () => changeDate(today(), true)));
    const tools = el('div', null, 'toolbar');
    const venue = pick('Venue', [['', 'All rooms'], ...roomOptions()], chosen, (id) => {
      checkDay();
      chosen = venue.value = id;
      anchor = null;
      if (id) {
        query = search.value = '';
        filter();
        const row = rows.get(id);
        row?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
      reflect();
    });
    const frequency = el('div', null, 'segmented');
    frequency.setAttribute('role', 'group');
    frequency.setAttribute('aria-label', 'Booking frequency');
    for (const name of ['Single', 'Repeating']) {
      const b = button(name, () => {
        repeating = name === 'Repeating';
        reflect();
      });
      frequency.append(b);
    }
    tools.append(field('Booking date', picker), field('Venue', venue, 'grow'), frequency);
    const layout = el('div', null, 'book-layout');
    const left = el('div'),
      scroll = el('div', null, 'grid-scroll');
    const grid = el('table', null, 'timetable');
    grid.style.minWidth = 174 + slots.length * 84 + 'px';
    const top = grid.createTHead().insertRow(),
      corner = el('th', null, 'venue-col');
    const search = el('input');
    search.type = 'search';
    search.placeholder = 'Unit or name';
    search.value = query;
    search.oninput = () => {
      query = search.value;
      filter();
    };
    corner.scope = 'col';
    corner.append(field('Find a room', search, 'grid-filter'));
    top.append(corner);
    for (const [i, slot] of slots.entries()) {
      const th = el('th', i <= 16 ? 'P' + i : slot.from);
      th.scope = 'col';
      th.append(el('small', slot.from + '–' + slot.to));
      top.append(th);
    }
    const body = grid.createTBody(),
      rows = new Map(),
      summary = el('div', null, 'selection-summary');
    const matches = el('p', 'No matching rooms.', 'empty');
    const links = new Map();
    function setDay() {
      grid.setAttribute('aria-label', 'Venue availability for ' + date);
      const day = nearby(dates, date);
      for (const r of visible)
        links.set(
          r.id,
          day.filter((b) => linked(r, b)),
        );
    }
    setDay();
    const reason = (r, start, end) => {
      if (!r.enabled) return 'Closed';
      const b = links.get(r.id).find((b) => overlaps(r, b, start, end));
      if (!b) return '';
      if (b.date !== date || b.from >= end || b.to <= start) return 'Buffer';
      if (b.kind === 'Closure') return 'Closed';
      if (b.kind === 'Timetable') return 'Timetable';
      return b.status === 'Pending' ? 'Pending' : 'Booked';
    };
    function filter() {
      for (const r of visible) rows.get(r.id).hidden = !matchesRoom(r, query);
      matches.hidden = visible.some((r) => !rows.get(r.id).hidden);
      if (chosen && rows.get(chosen)?.hidden) {
        chosen = venue.value = '';
        anchor = null;
        reflect();
      }
    }
    function choose(r, i) {
      checkDay();
      if (reason(r, slots[i].from, slots[i].to)) return;
      let first = i,
        last = i;
      if (chosen === r.id && anchor !== null) {
        first = Math.min(i, anchor);
        last = Math.max(i, anchor);
        if (reason(r, slots[first].from, slots[last].to)) {
          anchor = null;
          chosen = venue.value = '';
          reflect();
          warning.textContent = 'This range includes a busy slot. Choose another range.';
          return;
        }
        anchor = null;
      } else anchor = i;
      chosen = venue.value = r.id;
      from = start.value = slots[first].from;
      to = end.value = slots[last].to;
      reflect();
    }
    function updateCell(cell, r, i) {
      const slot = slots[i];
      const busy = reason(r, slot.from, slot.to);
      const state = busy || 'Available';
      if (cell.dataset.state === state) return;
      cell.textContent = cell.dataset.state = state;
      cell.disabled = !!busy;
      cell.className = busy ? 'grid-cell busy ' + tone(busy) : 'grid-cell';
      cell.setAttribute(
        'aria-label',
        r.unit + ' ' + (i <= 16 ? 'P' + i + ' ' : '') + slot.from + ' to ' + slot.to + ' ' + state,
      );
    }
    for (const r of visible) {
      const tr = body.insertRow(),
        label = el('th', r.unit, 'venue-col');
      rows.set(r.id, tr);
      label.scope = 'row';
      label.append(el('span', r.name, 'venue-name'));
      tr.append(label);
      for (const i of slots.keys()) {
        const cell = button('', () => choose(r, i));
        cell.dataset.venue = r.id;
        cell.dataset.periodIndex = i;
        cell.setAttribute('aria-pressed', 'false');
        updateCell(cell, r, i);
        tr.insertCell().append(cell);
      }
    }
    const now = el('div', null, 'now-line');
    now.append(el('span', 'Now'));
    now.hidden = true;
    now.setAttribute('aria-hidden', 'true');
    scroll.append(grid, now);
    const scrollbar = installTableScroll(scroll, grid);
    const legend = el('div', null, 'legend');
    for (const state of ['Available', 'Booked', 'Pending', 'Timetable', 'Buffer', 'Closed'])
      legend.append(el('span', state, state === 'Available' ? '' : 'busy ' + tone(state)));
    left.append(
      scroll,
      matches,
      legend,
      el('p', 'Singapore time. Availability includes saved bookings, blocks and buffers.', 'helper'),
    );
    const side = el('section', null, 'booking-panel booking-side');
    side.setAttribute('aria-label', 'Your booking');
    const warning = el('p', '', 'error');
    warning.setAttribute('role', 'alert');
    const note = el('textarea');
    note.rows = 3;
    note.maxLength = 300;
    note.value = purpose;
    note.oninput = () => {
      purpose = note.value;
    };
    const weeks = el('input');
    weeks.type = 'number';
    weeks.min = '2';
    weeks.max = '52';
    weeks.value = String(count);
    weeks.oninput = () => {
      count = weeks.valueAsNumber;
      reflect();
    };
    const repeatField = field('Weeks', weeks);
    const start = knob('Start time', from, (v) => {
      timeEdited = true;
      from = v;
      anchor = null;
      reflect();
    });
    const end = knob('End time', to, (v) => {
      timeEdited = true;
      to = v;
      anchor = null;
      reflect();
    });
    const review = button(
      'Review booking',
      () => editBooking(room(chosen), null, 'Booking', { purpose, repeat: repeating ? count : 1 }),
      'primary',
    );
    side.append(
      el('h3', 'Your booking'),
      summary,
      actions(field('Start time', start), field('End time', end)),
      repeatField,
      field('Purpose or preparation', note),
      warning,
      review,
    );
    let previous = '';
    function reflect() {
      frequency.firstChild.setAttribute('aria-pressed', String(!repeating));
      frequency.lastChild.setAttribute('aria-pressed', String(repeating));
      repeatField.hidden = !repeating;
      const r = room(chosen);
      const validTime = start.value && end.value && from < to;
      const validWeeks = !repeating || (Number.isInteger(count) && count >= 2 && count <= 52);
      const blocked = r && validTime && reason(r, from, to);
      warning.textContent = !validTime
        ? 'Check start and end times.'
        : !validWeeks
          ? 'Enter 2 to 52 weeks.'
          : blocked
            ? blocked + '. Choose another time.'
            : '';
      review.disabled = !r || !validTime || !validWeeks || !!blocked;
      summary.replaceChildren(el('strong', r ? roomLabel(r) : 'Choose a room'));
      if (r) {
        summary.append(el('div', date + ' · ' + from + '–' + to));
        if (r.capacity) summary.append(el('div', 'Capacity ' + r.capacity));
        if (r.notes) summary.append(el('p', r.notes));
        if (repeating && validWeeks) {
          const occurrences = Array.from({ length: count }, (_, i) => plusDays(date, i * 7));
          summary.append(el('div', count + ' dates to ' + occurrences.at(-1)));
          const clashes = occurrences.filter((when) =>
            nearby(dates, when).some((b) => linked(r, b) && overlaps(r, b, from, to, when)),
          );
          if (clashes.length) {
            warning.textContent = 'Busy on ' + clashes.join(', ') + '. Change the dates or time.';
            review.disabled = true;
          }
        }
      }
      for (const id of new Set([previous, chosen])) {
        const tr = rows.get(id);
        if (!tr) continue;
        for (const [i, slot] of slots.entries()) {
          const cell = tr.cells[i + 1].firstChild;
          const selected = id === chosen && validTime && !blocked && from < slot.to && to > slot.from;
          cell.classList.toggle('selected', !!selected);
          cell.setAttribute('aria-pressed', String(!!selected));
          cell.textContent = selected ? 'Selected' : cell.dataset.state;
        }
      }
      previous = chosen;
    }
    layout.append(left, side);
    card.append(tools, layout);
    filter();
    reflect();
    function updateNow() {
      const d = new Date(Date.now() + 8 * 3600000);
      const offset = (d.getUTCHours() * 60 + d.getUTCMinutes() - 420) / 30;
      now.hidden = date !== today() || offset < 0 || offset >= slots.length;
      if (now.hidden) return;
      const th = top.cells[1 + Math.floor(offset)];
      now.style.left = th.offsetLeft + th.offsetWidth * (offset % 1) + 'px';
      now.style.top = 'calc(' + top.offsetHeight + 'px + var(--sheet-scroll-height, 0px))';
      now.style.height = grid.offsetHeight - top.offsetHeight + 'px';
    }
    const resize = new ResizeObserver(updateNow);
    resize.observe(grid);
    const tick = setInterval(updateNow, 60000);
    cleanup = () => {
      clearInterval(tick);
      resize.disconnect();
      scrollbar.destroy();
    };
    return card;
  }
  const selectedRooms = new Set();
  let dashboardSearch = '',
    through = '',
    history = false;
  function agenda(visible, dates) {
    for (const id of selectedRooms) if (!room(id)) selectedRooms.delete(id);
    const wrap = el('div');
    const search = el('input');
    search.type = 'search';
    search.placeholder = 'Unit or name';
    search.value = dashboardSearch;
    const select = el('div', null, 'room-choices');
    const list = el('div', null, 'list');
    const toolbar = el('div', null, 'booking-tools');
    const include = el('input');
    include.type = 'checkbox';
    include.checked = history;
    const historyLabel = el('label', null, 'inline-check');
    historyLabel.append(include, 'Include cancelled and declined');
    const count = el('p', null, 'helper');
    count.setAttribute('role', 'status');
    const matches = () => visible.filter((r) => matchesRoom(r, dashboardSearch));
    function show() {
      list.replaceChildren();
      if (!selectedRooms.size) {
        count.textContent = 'Select rooms to see their bookings.';
        return;
      }
      const rows = dates
        .filter(
          (b) =>
            selectedRooms.has(b.room) &&
            b.date >= date &&
            b.date <= (through || date) &&
            (history || active(b)),
        )
        .sort(order);
      count.textContent = 'Rooms ' + selectedRooms.size + ' · Bookings ' + rows.length;
      let limit = 0;
      function more() {
        const end = Math.min(limit + 50, rows.length);
        for (; limit < end; limit++) {
          const b = rows[limit];
          const entry = el('article', null, 'booking-row');
          const venue = el('div');
          venue.append(el('strong', room(b.room).unit), el('div', room(b.room).name, 'row-meta'));
          const timing = el('div', null, 'period-list');
          timing.append(el('strong', b.date), el('span', b.from + '–' + b.to));
          const detail = el('div', null, 'booking-content');
          // Staff see only their own private details. Other records contain occupancy only.
          if (manager || b.owner === ctx.user.email)
            detail.append(el('strong', b.purpose), el('div', b.owner, 'row-meta'));
          else detail.textContent = 'Occupied';
          entry.append(venue, timing, detail, el('span', b.status, 'badge ' + b.status.toLowerCase()));
          list.append(entry);
        }
        if (limit < rows.length) {
          const next = button('Show more', () => {
            next.remove();
            more();
          });
          list.append(next);
        }
      }
      more();
    }
    function offer() {
      const found = matches();
      select.replaceChildren(
        ...found.map((r) => {
          const checkbox = el('input');
          checkbox.type = 'checkbox';
          checkbox.checked = selectedRooms.has(r.id);
          checkbox.onchange = () => {
            if (checkbox.checked) selectedRooms.add(r.id);
            else selectedRooms.delete(r.id);
            show();
          };
          const label = el('label');
          label.append(checkbox, roomLabel(r));
          return label;
        }),
      );
      if (!found.length) select.append(el('p', 'No matching rooms.'));
    }
    if (through < date) through = date;
    const end = bookingDate(
      'Through',
      () => through,
      (v) => {
        through = v < date ? date : v;
        end.value = through;
        show();
      },
    );
    end.min = date;
    toolbar.append(
      field('Through', end),
      field('Find rooms', search, 'grow'),
      button('Select filtered', () => {
        for (const r of matches()) selectedRooms.add(r.id);
        offer();
        show();
      }),
      button('Clear rooms', () => {
        selectedRooms.clear();
        offer();
        show();
      }),
    );
    search.oninput = () => {
      dashboardSearch = search.value;
      offer();
    };
    include.onchange = () => {
      history = include.checked;
      show();
    };
    offer();
    show();
    wrap.append(el('h3', 'Room bookings'), toolbar, select, historyLabel, count, list);
    return wrap;
  }
  let mine = 'All',
    mineFrom = '',
    mineTo = '';
  function draw() {
    cleanup();
    cleanup = () => {};
    refreshGrid = null;
    warnIfPast(dayNotice, date);
    const dates = ctx.data.bookings || [];
    const visible = rooms();
    register = new Map(visible.map((r) => [r.id, r]));
    const tabs = [
      'Book a venue',
      'My bookings',
      'Room dashboard',
      ...(manager ? ['All bookings', 'Approvals'] : []),
      ...(admin ? ['Room settings'] : []),
    ];
    if (!room(chosen)) chosen = '';
    nav.replaceChildren(
      ...tabs.map((name) => {
        const item = button(name, () => {
          if (tab === name) return;
          anchor = null;
          tab = name;
          draw();
          nav.querySelector('[aria-current]').focus({ preventScroll: true });
        });
        if (tab === name) item.setAttribute('aria-current', 'page');
        return item;
      }),
    );
    if (tab === 'Book a venue') {
      board.destroy();
      root.replaceChildren(nav, bookPage(visible, dates));
      return;
    }
    root.replaceChildren(nav, sheet);
    sheet.querySelector('[data-agenda]')?.remove();
    board.tabs.className = 'section-heading';
    board.tabs.replaceChildren(el('h2', tab));
    const tools = board.tools;
    tools.replaceChildren();
    if (tab === 'Room settings' || tab === 'Room dashboard') {
      const hint = setupHint(visible);
      if (hint) board.tabs.append(el('p', hint));
    }
    if (tab === 'Room settings') {
      tools.append(...setupButtons());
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
      board.tabs.append(dayNotice);
      tools.append(
        button('‹', () => {
          followToday = false;
          date = plusDays(date, -1);
          draw();
        }),
        bookingDate(
          'Date',
          () => date,
          (v) => {
            followToday = false;
            date = v;
            draw();
          },
        ),
        button('›', () => {
          followToday = false;
          date = plusDays(date, 1);
          draw();
        }),
        button('Today', () => {
          followToday = true;
          date = today();
          draw();
        }),
        el('span', 'From'),
        knob('From', from, (v) => {
          timeEdited = true;
          from = v;
          draw();
        }),
        el('span', 'to'),
        knob('To', to, (v) => {
          timeEdited = true;
          to = v;
          draw();
        }),
      );
      if (!visible.length && admin) tools.append(...setupButtons());
      if (admin && visible.length)
        tools.append(
          button('Add closure', () => editBooking(null, null, 'Closure')),
          button('Block timetable', () => editBooking(null, null, 'Timetable')),
        );
      if (visible.length) {
        const section = agenda(visible, dates);
        section.dataset.agenda = '';
        tools.after(section);
      }
      const daySlots = nearby(dates, date);
      const entries = visible.map((r) => {
        const slots = daySlots
          .filter((b) => linked(r, b) && (b.date === date || overlaps(r, b, from, to)))
          .sort(order);
        const busy = slots.some((b) => overlaps(r, b, from, to));
        return {
          ...r,
          state: !r.enabled
            ? 'Closed'
            : !from || !to || to <= from
              ? 'Check times'
              : busy
                ? 'Busy'
                : 'Available',
          schedule: slots
            .map(
              (b) =>
                (b.date === date ? '' : b.date + ' · ') +
                b.from +
                '–' +
                b.to +
                (b.room !== r.id ? ' · ' + room(b.room).unit : ''),
            )
            .join(', '),
        };
      });
      board.render('Rooms ' + date, entries, [
        ['unit', 'Unit'],
        ['name', 'Venue'],
        ['state', 'Availability', (r) => el('strong', r.state)],
        ['capacity', 'Capacity', null, (r) => r.capacity || ''],
        ['schedule', 'Occupied times'],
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
    if (tab === 'My bookings') {
      const start = dateControl('From date', mineFrom, () => {});
      const end = dateControl('To date', mineTo, () => {});
      start.onchange = () => {
        mineFrom = start.value;
        draw();
      };
      end.onchange = () => {
        mineTo = end.value;
        draw();
      };
      if (mineFrom) end.min = mineFrom;
      if (mineTo) start.max = mineTo;
      tools.append(
        field(
          'Show',
          pick(
            'Show',
            [
              'All',
              'Upcoming',
              'Pending',
              'Past',
              ['Cancelled', 'Cancelled bookings'],
              ['Declined', 'Declined bookings'],
            ],
            mine,
            (value) => {
              mine = value;
              draw();
            },
          ),
        ),
        field('From date', start),
        field('To date', end),
        button('Clear filters', () => {
          mine = 'All';
          mineFrom = mineTo = '';
          draw();
        }),
      );
    }
    const current = today();
    const entries = dates
      .filter((b) =>
        tab === 'My bookings'
          ? b.owner === ctx.user.email &&
            (!mineFrom || b.date >= mineFrom) &&
            (!mineTo || b.date <= mineTo) &&
            (mine === 'All' ||
              mine === b.status ||
              (mine === 'Past' && b.date < current) ||
              (mine === 'Upcoming' && b.date >= current && active(b)))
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
  const dayTimer = setInterval(checkDay, 15000);
  document.addEventListener('visibilitychange', checkDay);
  return {
    destroy() {
      clearInterval(dayTimer);
      document.removeEventListener('visibilitychange', checkDay);
      cleanup();
      board.destroy();
      root.classList.remove('venue-board');
    },
  };
}
