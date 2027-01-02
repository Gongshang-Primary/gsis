import {
  clock,
  firstMinute,
  minute as mins,
  periodCount,
  periodMinutes,
  periodRange,
} from './lord-schedule.js';
import { installTableScroll } from './table.js';
import { unitKey } from './venue-fields.js';
import { bookingEnded, firstOccurrences, interval, spaceMatcher, requiresApproval, roomPolicy, sameBookingDetails, occurrenceOrder, timetableRows, venueConflict } from './venue-time.js';
import { button, el, modal } from './ui.js';
import {
  today,
  plusDays,
  pick,
  dateControl,
  requiredDate,
  form,
  actions,
  confirmAction,
  panel,
} from './suite-calendar-ui.js';

const active = (b) => b.status === 'Pending' || b.status === 'Confirmed';
const timetableLabel = (b) => b.timetableSource === 'suspended' ? 'Suspended timetable' :
  b.timetableSource === 'baseline' ? 'Baseline timetable' : 'Timetable';
function statusLabel(b) {
  if (b.status === 'Cancelled' && b.timetableConflict) {
    const type = b.timetableConflict === 'suspended' ? 'Suspended' : 'Baseline';
    return 'Cancelled · ' + type + ' timetable conflict';
  }
  return b.status;
}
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
  restricted: false,
  special: false,
  owners: [],
  notes: '',
});

// A retired room can keep its bookings after Deploy gives its unit to
// another room. Resolve the entire sheet before previewing or saving it.
export function roomSettingsImport(current, deployedIds, matrix) {
  const rooms = structuredClone(current);
  const live = deployedIds && new Set(deployedIds);
  const byId = new Map(current.map(r => [r.id, r]));
  const units = new Map(), matches = new Map(), links = new Map();
  function index(room) {
    const key = unitKey(room.unit);
    if (!units.has(key)) units.set(key, []);
    units.get(key).push(room);
  }
  rooms.forEach(index);
  const seen = new Set();
  for (const [i, row] of matrix.entries()) {
    const [unit, name, enabled, capacity, buffer, linked, notes] = row;
    const label = 'Row ' + (i + 1) + ' · ';
    if (![unit, name, enabled, capacity, buffer, linked, notes].every(value => typeof value === 'string'))
      throw Error(label + 'Keep all room settings columns, including Shared space and Booking conditions.');
    if (!unit.trim() || !name.trim() || !['Yes', 'No'].includes(enabled))
      throw Error(label + 'Enter a unit and venue name. Use Yes or No for Open.');
    if (!/^\d+$/.test(capacity) || Number(capacity) > 10000)
      throw Error(label + 'Enter a whole capacity from 0 to 10000. Use 0 if unknown.');
    if (!/^\d+$/.test(buffer) || Number(buffer) > 180)
      throw Error(label + 'Enter a whole buffer from 0 to 180 minutes.');
    const candidates = units.get(unitKey(unit)) || [];
    if (!row.rowId && candidates.length > 1)
      throw Error(label + 'More than one room uses unit ' + unit + '. Use Export All or Edit venue.');
    let found = row.rowId ? candidates.find(r => r.id === row.rowId) : candidates[0];
    if (row.rowId && !found) throw Error('Room ID does not match unit ' + unit + '. Use a fresh Export All.');
    if (!found) {
      if (live) throw Error('Add new venues in Deploy.');
      found = { ...blankRoom(), unit };
      rooms.push(found);
      index(found);
    }
    if (seen.has(found.id)) throw Error('Duplicate unit ' + unit + '. Keep one row per room.');
    seen.add(found.id);
    matches.set(row, byId.get(found.id));
    if (live && !live.has(found.id)) continue;
    if (live && found.name !== name) throw Error('Change published venue names in Deploy.');
    Object.assign(found, { name, enabled: enabled === 'Yes', capacity: Number(capacity), buffer: Number(buffer), notes });
    links.set(found, linked);
  }
  // Resolve after indexing new local rooms, including forward references.
  for (const [room, linked] of links) {
    if (!linked) {
      room.link = '';
      continue;
    }
    const key = unitKey(linked), prior = byId.get(room.link);
    if (prior && unitKey(prior.unit) === key) continue;
    const targets = units.get(key);
    if (!targets) throw Error('Unknown shared space ' + linked);
    if (targets.length !== 1)
      throw Error('Shared space ' + linked + ' matches more than one room. Choose the room in Edit venue.');
    const [target] = targets;
    if (target === room) throw Error('A room cannot share space with itself.');
    if (live && !live.has(target.id)) throw Error('Shared space ' + linked + ' is closed in Deploy.');
    room.link = target.id;
  }
  return { rooms, previewRow: row => matches.get(row) };
}
const slots = Array.from({ length: periodCount }, (_, i) => ({ from: clock(i), to: clock(i + 1) }));
const options = (key) => slots.map((slot, i) => [slot[key], 'P' + i + ' · ' + slot[key]]);
const display = (key, time) => options(key).find(([value]) => value === time)?.[1] || time;
const policies = [
  ['approval', 'Require owner approval'],
  ['notify', 'Confirm and notify owners'],
];
const policyLabel = (r) => policies.find(([id]) => id === roomPolicy(r))?.[1] || 'No owner';
const policyHelp = {
  free: 'Every available date confirms immediately, including repeats.',
  notify: 'The first date confirms immediately and appears in Owner notices. Later dates require approval.',
  approval: 'An owner or administrator must approve each date, including the first.',
};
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
    deployed = (id) => ctx.deployedIds?.includes(id),
    published = () => Array.isArray(ctx.deployedIds),
    canApprove = (r) => admin || (ctx.user.role === 'power' && r?.owners?.includes(ctx.user.email));
  let cleanup = () => {},
    showClosed = false,
    chosen = '',
    anchor = null,
    purpose = '',
    query = '',
    repeating = false,
    count = 2;
  const linked = (r, b) => sameSpace(r, room(b.room));
  const overlaps = (r, b, start, end, when = date) =>
    venueConflict(
      interval(r, when, mins(start), mins(end)),
      interval(room(b.room), b.date, mins(b.from), mins(b.to)),
      sameSpace,
    );
  const timetable = (start, end = start) =>
    timetableRows(ctx.occupancy || [], start, end).filter((b) => room(b.room));
  const nearby = (dates, when) => {
    const days = new Set([when, plusDays(when, -1), plusDays(when, 1)]);
    return dates.filter((b) => active(b) && days.has(b.date)).concat(timetable(when));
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
    const message =
      value && value < day
        ? 'Today is ' + day + ' in Singapore. Check the earlier booking date before saving.'
        : '';
    notice.hidden = !message;
    if (notice.textContent !== message) notice.textContent = message;
  }
  let refreshGrid, refreshDialog, refreshNotices;
  function checkDay() {
    refreshNotices?.();
    if (reviewing && pendingReviewLink && bookingEnded(pendingReviewLink)) draw();
    const day = today();
    if (day === clockDay) return;
    if (refreshDialog) refreshDialog();
    const focus = document.activeElement;
    if (
      document.querySelector('dialog[open]') ||
      (root.contains(focus) && focus.matches('input[type=date],select[aria-label*=time]'))
    )
      return;
    clockDay = day;
    // Keep deliberate dates and work in progress. An untouched page follows Singapore today.
    const advance = followToday && !chosen && !purpose && !repeating && !timeEdited;
    if (advance) {
      date = day;
      refreshGrid?.(day, true);
    }
    warnIfPast(dayNotice, date);
    if (
      (tab === 'Room dashboard' && advance) ||
      (tab === 'My bookings' && ['Upcoming', 'Past'].includes(mine))
    )
      draw();
  }
  const rooms = () => [...(ctx.data.rooms || [])].sort(roomOrder);
  let register = new Map(), sameSpace;
  const room = (id) => register.get(id);
  const roomOptions = () =>
    rooms()
      .filter((r) => !published() || deployed(r.id))
      .map((r) => [r.id, roomLabel(r)]);
  async function save(edit, notice, onSaved) {
    const next = structuredClone(ctx.data);
    delete next.approvalOnAmend;
    next.rooms ??= [];
    next.bookings ??= [];
    edit(next);
    await ctx.save(next);
    leaveReview();
    onSaved?.();
    draw();
    ctx.status(notice);
  }
  function deleteRoom(r, close) {
    if (
      !admin ||
      deployed(r.id) ||
      ctx.data.rooms.some((x) => x.link === r.id) ||
      ctx.data.bookings?.some((b) => b.room === r.id && active(b))
    )
      return null;
    return button(
      close ? 'Delete venue' : 'Delete',
      () =>
        confirmAction(
          'Delete venue?',
          roomLabel(r) + '. This removes the local room permanently. Cancelled and declined bookings keep this room name.',
          'Delete permanently',
          () =>
            save(
              (data) => {
                data.rooms = data.rooms.filter((x) => x.id !== r.id);
              },
              'Venue deleted.',
              close,
            ),
        ),
      'danger',
    );
  }
  function removeRetiredLink(row,close) {
    const prior=room(row.link);
    if (!admin || !published() || deployed(row.id) || deployed(row.link) || !prior ||
      row.enabled || prior.enabled || prior.link!==row.id ||
      ctx.data.bookings?.some(b=>active(b) && [row.id,prior.id].includes(b.room))) return null;
    return button('Remove shared space',()=>confirmAction(
      'Remove shared space?',
      'Remove the link from '+roomLabel(row)+' to '+roomLabel(prior)+
        '. Both rooms stay closed. The other link and reservation history remain until you review them separately.',
      'Remove link',()=>save(data=>{
        data.rooms.find(r=>r.id===row.id).link='';
      },'Shared space link removed.',close)));
  }
  function editRoom(row) {
    const fixed = !!row && deployed(row.id);
    const spaces = roomOptions().filter(([id]) => id !== row?.id);
    // A retired space can still have reservations. Retain this link until
    // the manager deliberately selects None or a different shared space.
    if (row?.link && !spaces.some(([id]) => id === row.link)) {
      const prior = room(row.link);
      spaces.push([row.link, prior ? roomLabel(prior) + ' (closed)' : 'Unavailable shared space']);
    }
    const fields = [
      ['unit', 'Unit number', 'text', { readOnly: fixed, required: true }],
      ['name', 'Venue name', 'text', { readOnly: fixed, required: true }],
      ['ownership', 'Room ownership', [['none','No owner'],['assigned','Assigned owners']]],
      ['policy', 'Booking policy', policies],
      ['enabled', 'Open for bookings', ['No', 'Yes']],
      ['capacity', 'Capacity (0 if unknown)', 'number', { min: 0 }],
      ['buffer', 'Buffer (minutes)', 'number', { min: 0, max: 180 }],
      ['link', 'Shared space', [['', 'None'], ...spaces]],
      ['notes', 'Booking conditions', 'area'],
    ];
    const owners = el('fieldset', null, 'venue-owners');
    owners.append(el('legend', 'Room owners'));
    const choices = (ctx.state?.access?.members || ctx.access?.members || [])
      .filter((m) => m.role === 'power')
      .map(({ email }) => {
        const box = el('input');
        box.type = 'checkbox';
        box.value = email;
        box.checked = !!row?.owners?.includes(email);
        const label = el('label');
        label.append(box, email);
        owners.append(label);
        return box;
      });
    if (!choices.length) owners.append(el('p', 'Add Power Users in Users to assign room owners.'));
    const inputs = form(
      row ? 'Edit venue' : 'Add venue',
      fields,
      {
        ...(row || blankRoom()),
        ownership: roomPolicy(row) === 'free' ? 'none' : 'assigned',
        policy: roomPolicy(row) === 'notify' ? 'notify' : 'approval',
        enabled: row?.enabled ? 'Yes' : 'No',
      },
      (v) =>
        save((data) => {
          const target = row ? data.rooms.find((r) => r.id === row.id) : blankRoom();
          const {ownership, policy, ...settings} = v;
          const assigned = ownership === 'assigned';
          const selected = assigned ? choices.filter(box => box.checked).map(box => box.value) : [];
          if (assigned && !selected.length) throw Error('Select at least one Venues Power User or choose No owner.');
          Object.assign(target, settings, {
            restricted: assigned && policy === 'approval',
            special: false,
            owners: selected,
            enabled: v.enabled === 'Yes',
            capacity: Number(v.capacity),
            buffer: Number(v.buffer),
          });
          if (!row) data.rooms.push(target);
        }, 'Venue settings saved.'),
      'Save changes',
      row ? (dialog) => deleteRoom(row,dialog.close) || removeRetiredLink(row,dialog.close) ||
        document.createDocumentFragment() : undefined,
    );
    if (row && published() && !fixed) {
      for (const input of Object.values(inputs)) input.disabled = true;
      inputs.unit.closest('label').before(el('p', 'This local room is closed because it is not in Deploy.'));
      inputs.unit.form.querySelector('button.primary').remove();
      inputs.unit.form.onsubmit = (event) => event.preventDefault();
      return;
    }
    const guidance = el('p', '', 'helper');
    guidance.setAttribute('aria-live', 'polite');
    const policyField = inputs.policy.closest('label');
    policyField.after(guidance, owners);
    const update = () => {
      const assigned = inputs.ownership.value === 'assigned';
      inputs.policy.disabled = !assigned;
      policyField.hidden = owners.hidden = owners.disabled = !assigned;
      guidance.textContent = policyHelp[assigned ? inputs.policy.value : 'free'];
      if (!assigned && row?.owners?.length)
        guidance.textContent += ' Saving removes the current owners. Existing bookings keep their status.';
    };
    inputs.ownership.addEventListener('change', update);
    inputs.policy.addEventListener('change', update);
    update();
    if (fixed) inputs.unit.closest('label').before(el('p', 'Deploy sets the unit number and venue name.'));
  }
  function editPolicy(r) {
    const {policy} = form(
      'Booking policy',
      [['policy', 'Booking policy', policies]],
      { policy: roomPolicy(r) },
      (v) =>
        save((data) => {
          const target = data.rooms.find((x) => x.id === r.id);
          target.restricted = v.policy === 'approval';
          if (target.special) target.special = false;
        }, 'Booking policy saved.'),
    );
    const help = el('p', policyHelp[policy.value], 'helper');
    policy.closest('label').before(el('p', roomLabel(r)), help);
    policy.onchange = () => { help.textContent = policyHelp[policy.value]; };
  }
  function setupHint(visible) {
    if (!visible.length && published()) return 'No rooms are listed in the published Deploy plan.';
    if (!visible.length)
      return admin
        ? 'Choose Add venue to set up a room. No rooms are published in Deploy.'
        : 'No venues yet. Ask a Venues administrator to add rooms.';
    if (!visible.some((r) => r.enabled))
      return admin
        ? 'All rooms are closed. In Room settings, edit a room and set Open for bookings to Yes.'
        : 'All rooms are closed. Ask a Venues administrator about availability.';
    return '';
  }
  function setupButtons() {
    return published()
      ? [el('p', 'Deploy supplies the published rooms. Edit their booking settings here.', 'helper')]
      : [button('Add venue', () => editRoom(), 'primary')];
  }
  function reviewSeries(host, inputs, count, pending) {
    host.replaceChildren();
    host.hidden = true;
    if (!inputs.repeat || !Number.isInteger(count) || count < 2 || count > 52) return;
    const start = inputs.from.value, end = inputs.to.value, first = inputs.date.value;
    const target = room(inputs.room.value);
    if (!target || !start || !end || start >= end || !/^20\d\d-/.test(first)) return;
    const bookings = (ctx.data.bookings || []).filter(item => !item.roomLabel && room(item.room));
    const list = el('ol');
    list.setAttribute('aria-label', 'Booking dates');
    let clashes = 0;
    for (let i = 0; i < count; i++) {
      const when = plusDays(first, i * 7);
      const busy = nearby(bookings, when).filter(item => overlaps(target, item, start, end, when));
      const issue = !when.startsWith('20') ? 'Outside booking years' :
        busy.some(item => item.kind === 'Timetable') ? 'Timetable conflict' : busy.length ? 'Busy' : '';
      const status = issue || (pending(target.id, i) ? 'Needs approval' : 'Confirms if available');
      if (issue) clashes++;
      const row = el('li');
      row.append(el('time', when), el('span', status, issue ? 'clash' : ''));
      list.append(row);
    }
    host.hidden = false;
    host.append(el('strong', count + ' dates · ' + periodRange({from:start, to:end})), list);
    return clashes;
  }
  function editBooking(r, b, kind = 'Booking', draft = null) {
    const regular = kind === 'Booking';
    const times = (key) => {
      if (!regular) return 'time';
      const choices = options(key);
      if (b && !choices.some(([value]) => value === b[key])) choices.unshift(['', 'Choose a period']);
      return choices;
    };
    const optionsForBooking=roomOptions().filter(([id])=>!regular || room(id).enabled || id===b?.room);
    if (!regular && b && room(b.room) && !optionsForBooking.some(([id])=>id===b.room))
      optionsForBooking.push([b.room,roomLabel(room(b.room))+' (closed)']);
    const fields = [
      ['room', 'Venue', [['','Choose a venue'],...optionsForBooking]],
      ['date', 'Date', 'date', { required: true }],
      ['from', 'Start', times('from'), { required: true }],
      ['to', 'End', times('to'), { required: true }],
      ['purpose', regular ? 'Purpose' : 'Reason', 'area', { required: !regular, maxLength: 300 }],
    ];
    if (regular) fields.push(['size', 'Group size', 'number', { min: 0 }]);
    if (admin && regular) fields.push(['owner', 'Booked for', 'email', { required: true }]);
    if (!b)
      fields.push(['repeat', 'Number of weekly occurrences', 'number', { min: 1, max: 52, required: true }]);
    const fresh = !draft && followToday && tab !== 'Room dashboard';
    const initial = b || {
      room: r?.id,
      date: fresh ? today() : date,
      from,
      to,
      repeat: 1,
      size: 0,
      owner: ctx.user.email,
      ...draft,
    };
    const later = regular && b?.series && (ctx.data.approvalOnAmend?.includes(b.id) ||
      firstOccurrences(ctx.data.bookings).get(b.series)?.id !== b.id);
    const pending = (id, n = 0) => regular && requiresApproval(room(id), later || n > 0, b);
    const action = (id) => (pending(id) ? 'Request approval' : 'Save');
    const inputs = form(
      b ? 'Amend ' + kind.toLowerCase() : regular ? 'Book venue' : 'Add ' + kind.toLowerCase(),
      fields,
      initial,
      (v) => {
        const occurrences = Number(v.repeat || 1);
        if (!Number.isInteger(occurrences) || occurrences < 1 || occurrences > 52)
          throw Error('Use 1 to 52 weekly occurrences.');
        if (v.from >= v.to) throw Error('Choose an end period at or after the start period.');
        const target = room(v.room);
        if (!target) throw Error('Choose a venue.');
        if (regular && b && sameBookingDetails(b,v)) throw Error('No changes to this booking.');
        for (let i = 0; i < occurrences; i++) {
          const when = plusDays(v.date, i * 7);
          if (regular && timetable(when).some((item) => overlaps(target, item, v.from, v.to, when)))
            throw Error('Timetable conflict on ' + when + '. Choose another period.');
        }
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
                status: pending(v.room, n) ? 'Pending' : 'Confirmed',
                series,
              };
              if (b) data.bookings[data.bookings.findIndex((x) => x.id === b.id)] = item;
              else data.bookings.push(item);
            }
          },
          pending(v.room)
            ? 'Submitted for approval.'
            : occurrences > 1 && pending(v.room, 1)
              ? 'First date confirmed. Later dates submitted for approval.'
              : 'Booking saved.',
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
      action(initial.room),
    );
    if (regular) {
      if (b && (!inputs.from.value || !inputs.to.value)) {
        inputs.from
          .closest('label')
          .before(
            el(
              'p',
              'Saved times are ' +
                b.from +
                ' to ' +
                b.to +
                '. Choose whole periods to amend this booking. Cancel to keep the original times.',
            ),
          );
      }
      const result = el('p', '', 'helper');
      result.setAttribute('aria-live', 'polite');
      inputs.room.closest('label').after(result);
      const seriesReview = el('section', null, 'venue-series-review');
      inputs.repeat?.closest('label').after(seriesReview);
      const submit=inputs.room.form.querySelector('button.primary');
      const cancel=submit.parentElement.querySelector('button[type=button]');
      const update = () => {
        // The form locks both actions while saving. Edits during that
        // request must not allow a second submission.
        if (cancel.disabled) return;
        const count = Number(inputs.repeat?.value || 1);
        submit.textContent=action(inputs.room.value);
        const unchanged=b && sameBookingDetails(b,Object.fromEntries(
          Object.entries(inputs).map(([key,field])=>[key,field.value])));
        if (b) submit.disabled=unchanged;
        result.textContent = b && pending(inputs.room.value)
          ? 'Changes to this occurrence need approval.'
          : pending(inputs.room.value)
            ? 'Approval required for each date.'
            : count > 1
              ? policyHelp[roomPolicy(room(inputs.room.value))]
              : roomPolicy(room(inputs.room.value)) === 'notify'
                ? 'Confirms immediately if available. The booking appears in Owner notices.'
                : 'Confirms immediately if available.';
        if (b?.series) result.textContent += ' Keep the first occurrence ahead of all later dates.';
        if (unchanged) result.textContent='This booking stays '+b.status.toLowerCase()+'. '+result.textContent;
        const clashes = reviewSeries(seriesReview, inputs, count, pending);
        if (inputs.repeat) inputs.repeat.setCustomValidity(clashes ? 'Resolve the marked dates before booking.' : '');
        if (clashes) result.textContent = 'Check ' + clashes + (clashes === 1 ? ' date' : ' dates') +
          ' before booking. Change the room, date or time.';
      };
      for (const field of b ? Object.values(inputs) : [inputs.room,inputs.date,inputs.from,inputs.to,inputs.repeat])
        field?.addEventListener('input', update);
      update();
    }
    const notice = dayNotice.cloneNode(false);
    inputs.date.closest('label').after(notice);
    refreshDialog = () => warnIfPast(notice, inputs.date.value);
    inputs.date.addEventListener('input', refreshDialog);
    inputs.date.closest('dialog').addEventListener(
      'close',
      () => {
        refreshDialog = null;
        checkDay();
      },
      { once: true },
    );
    refreshDialog();
  }
  function bookingRoomLabel(b) {
    const r = room(b.room);
    return b.roomLabel || (r ? roomLabel(r) : 'Deleted venue');
  }
  function bookingSummary(b) {
    const details = el('div', null, 'booking-content');
    details.style.overflowWrap = 'anywhere';
    details.append(
      el('strong', bookingRoomLabel(b)),
      el('p', b.date + ' · ' + periodRange(b) + ' · ' + statusLabel(b)),
    );
    if (b.owner) details.append(el('p', 'Booked for ' + b.owner));
    if (b.size) details.append(el('p', 'Group size ' + b.size));
    if (b.purpose) details.append(el('p', b.purpose));
    return details;
  }
  function decide(b, status, series = false) {
    const verb = { Confirmed: 'Approve', Cancelled: 'Cancel', Declined: 'Decline' }[status];
    const dialog = modal(verb + (series ? ' remaining occurrences?' : ' reservation?'));
    const revision = ctx.revision;
    // A series may span rooms, filters and owners. Confirm exactly the rows
    // this account can cancel, even when only the first row is on screen.
    const targets = series
      ? ctx.data.bookings
          .filter(item => item.series === b.series && item.owner === b.owner && active(item) && occurrenceOrder(item, b) >= 0)
          .sort(occurrenceOrder)
      : [b];
    const ids = new Set(targets.map(item => item.id));
    if (series) {
      const list = el('ol', null, 'venue-occurrences');
      for (const item of targets) {
        const entry = el('li');
        entry.append(
          el('strong', item.date + ' · ' + bookingRoomLabel(item)),
          el('div', periodRange(item) + ' · ' + statusLabel(item)),
        );
        if (item.size) entry.append(el('div', 'Group size ' + item.size));
        if (item.purpose) entry.append(el('div', item.purpose));
        list.append(entry);
      }
      dialog.add(
        el('div', 'Booked for ' + b.owner, 'venue-series-owner'),
        el('strong', targets.length === 1 ? '1 booking will be cancelled.' : targets.length + ' bookings will be cancelled.'),
        list,
      );
    } else dialog.add(bookingSummary(b));
    let stale = false;
    function requireReview() {
      stale = true;
      const refresh = button('Refresh', () => location.reload(), 'primary');
      dialog.actions.lastElementChild.replaceWith(refresh);
      refresh.focus();
      throw Error('Bookings changed. Refresh and review the current bookings before deciding.');
    }
    dialog.submit(
      status === 'Cancelled' ? (series ? 'Cancel series' : 'Cancel booking') : verb,
      async () => {
        if (stale || ctx.revision !== revision) requireReview();
        if (status === 'Confirmed' && bookingEnded(b)) throw Error('This booking has ended. You can only decline it.');
        try {
          await save(data => {
            for (const item of data.bookings) if (ids.has(item.id)) item.status = status;
          }, series ? 'Series cancellation saved.' : 'Reservation ' + status.toLowerCase() + '.');
        } catch (error) {
          if (error.status === 409) requireReview();
          throw error;
        }
      },
      series ? 'Keep bookings' : 'Cancel',
    );
    if (series) dialog.actions.lastElementChild.className = 'danger';
    dialog.show();
  }
  function bookPage(listed, dates) {
    const open=listed.filter(r=>r.enabled);
    const closed=listed.length-open.length;
    const visible=showClosed ? listed : open;
    if (chosen && !visible.some(r=>r.id===chosen)) {
      chosen='';
      anchor=null;
    }
    const card = el('section', null, 'card');
    const heading = el('div', null, 'section-heading'),
      intro = el('div');
    intro.append(
      el('h2', 'Book a venue'),
      el('p', setupHint(listed) || 'Select the first and last slots in one row.'),
    );
    // Preserve focus, filter and scroll position. Only replace the state of
    // affected slots when changing day, not thousands of controls.
    function changeDate(value, follow = false) {
      followToday = follow;
      date = picker.value = value;
      warnIfPast(dayNotice, date);
      if (!visible.length) return;
      anchor = null;
      chosen = venue.value = '';
      setDay();
      for (const r of open) {
        const row = rows.get(r.id);
        for (const i of slots.keys()) updateCell(row.cells[i + 1].firstChild, r, i);
      }
      reflect();
      updateNow();
    }
    intro.append(dayNotice);
    heading.append(intro);
    card.append(heading);
    if (!listed.length) {
      if (admin) card.append(actions(...setupButtons()));
      return card;
    }
    const picker = requiredDate('Booking date', () => date, changeDate);
    refreshGrid = changeDate;
    heading.append(button('Today', () => changeDate(today(), true)));
    const tools = el('div', null, 'toolbar');
    tools.append(field('Booking date', picker));
    if (closed) {
      const toggle=button((showClosed?'Hide':'Show')+' closed rooms ('+closed+')',()=>{
        showClosed=!showClosed;
        draw();
        root.querySelector('[data-closed-rooms]')?.focus({preventScroll:true});
      });
      toggle.dataset.closedRooms='';
      toggle.setAttribute('aria-expanded',String(showClosed));
      tools.append(toggle);
    }
    if (!open.length) {
      tools.append(button('View room schedules',()=>switchTab('Room dashboard')));
      if (admin) tools.append(button('Manage rooms',()=>switchTab('Room settings'),'primary'));
      card.append(tools,el('p','The Room dashboard shows timetable use and existing reservations for this date.','helper'));
      if (!visible.length) return card;
    }
    const optionsForDay=visible.map(r=>[r.id,roomLabel(r)]);
    const venue = pick('Venue', [['', closed && !showClosed ? 'Open rooms' : 'All rooms'], ...optionsForDay], chosen, (id) => {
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
    if (open.length) tools.append(field('Venue', venue, 'grow'), frequency);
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
      const th = el('th', 'P' + i);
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
      if (!open.length) return;
      const day = nearby(dates, date);
      for (const r of open)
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
        r.unit + ' ' + 'P' + i + ' ' + slot.from + ' to ' + slot.to + ' ' + state,
      );
    }
    for (const r of visible) {
      const tr = body.insertRow(),
        label = el('th', r.unit, 'venue-col');
      rows.set(r.id, tr);
      label.scope = 'row';
      label.append(el('span', r.name, 'venue-name'));
      if (requiresApproval(r)) label.append(el('span', 'Approval required', 'venue-name'));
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
    const start = pick('Start time', options('from'), from, (v) => {
      timeEdited = true;
      from = v;
      anchor = null;
      reflect();
    });
    const end = pick('End time', options('to'), to, (v) => {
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
        summary.append(el('div', date + ' · ' + periodRange({ from, to })));
        if (requiresApproval(r)) summary.append(el('strong', 'Approval required'));
        else if (repeating && requiresApproval(r, true)) summary.append(el('strong', 'Approval required after the first date'));
        else if (roomPolicy(r) === 'notify') summary.append(el('strong', 'Confirm and notify owners'));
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
    if (open.length) {
      layout.append(left, side);
      card.append(tools, layout);
    } else card.append(left);
    filter();
    reflect();
    function updateNow() {
      const d = new Date(Date.now() + 8 * 3600000);
      const offset = (d.getUTCHours() * 60 + d.getUTCMinutes() - firstMinute) / periodMinutes;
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
  // A timetable can change after a request. Report clashes on the loaded
  // snapshot without mutating the booking or annotating anonymous occupancy.
  const clashLabel = 'Timetable conflict';
  const clashBadge = () => el('span',clashLabel,'badge timetable-conflict');
  const approvalBlocked = 'A lesson overlaps this room, a linked space or the turnaround time. Arrange another time before approval.';
  function conflictCheck() {
    let cachedDate, slots;
    return b => {
      if (b.kind !== 'Booking' || !active(b)) return false;
      const r = room(b.room);
      if (!r || !(b.owner === ctx.user.email || canApprove(r))) return false;
      if (cachedDate !== b.date) {
        cachedDate = b.date;
        slots = timetable(b.date);
      }
      return slots.some(slot => overlaps(r,slot,b.from,b.to,b.date));
    };
  }
  function agenda(visible, dates, conflict) {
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
        .concat(timetable(date, through || date))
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
          timing.append(el('strong', b.date), el('span', periodRange(b)));
          const detail = el('div', null, 'booking-content');
          // Staff see only their own private details. Other records contain occupancy only.
          if (b.source === 'Roster') detail.textContent = timetableLabel(b);
          else if (admin || b.owner === ctx.user.email)
            detail.append(el('strong', b.purpose), el('div', b.owner, 'row-meta'));
          else detail.textContent = 'Occupied';
          if (conflict(b)) detail.append(clashBadge());
          entry.append(venue, timing, detail, el('span', statusLabel(b), 'badge ' + b.status.toLowerCase()));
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
    const end = requiredDate(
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
  // A notice identifies a record. Only the signed in user's current projection
  // and room assignment determine whether this view can offer a decision.
  const links = new URLSearchParams(location.search).getAll('booking');
  let reviewing = links.length > 0;
  let pendingReviewLink;
  function leaveReview() {
    if (!reviewing) return;
    reviewing = false;
    const url = new URL(location.href);
    url.searchParams.delete('booking');
    window.history.replaceState(window.history.state, '', url);
  }
  function approvalButtons(b, conflict) {
    const r = room(b.room);
    if (b.status !== 'Pending' || !canApprove(r)) return [];
    const approve = r?.enabled && !bookingEnded(b) && button('Approve', () => decide(b, 'Confirmed'), 'primary');
    if (approve && conflict(b)) {
      approve.disabled = true;
      approve.title = approvalBlocked;
      approve.setAttribute('aria-description', approvalBlocked);
    }
    return [approve, button('Decline', () => decide(b, 'Declined'))];
  }
  const notifyRoom = r => ctx.user.role === 'power' && canApprove(r) && roomPolicy(r) === 'notify';
  const ownerNotice = b => b.kind === 'Booking' && b.status === 'Confirmed' &&
    notifyRoom(room(b.room)) && !bookingEnded(b);
  function review(dates, conflict) {
    const id = links[0];
    const valid = links.length === 1 && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id);
    const b = valid && dates.find((entry) => entry.id === id && entry.kind === 'Booking');
    const r = b && room(b.room);
    const pending =
      r &&
      b.status === 'Pending' &&
      canApprove(r) &&
      !bookingEnded(b);
    pendingReviewLink = pending ? b : null;
    const own = b && b.owner === ctx.user.email;
    const card = el('section', null, 'card');
    const ownerView = b && ownerNotice(b);
    if (!pending && !own && !ownerView) {
      tab = 'Book a venue';
      card.append(
        el('h2', 'Booking unavailable'),
        el(
          'p',
          'This link may be out of date or unavailable to your account. Check the account you signed in with.',
        ),
      );
      return card;
    }
    tab = pending ? 'Approvals' : own ? 'My bookings' : 'Owner notices';
    const heading = el('h2', pending ? 'Review booking' : own ? 'Your booking' : 'Confirmed booking');
    card.append(heading, bookingSummary(b));
    if (b.status === 'Pending' && conflict(b)) card.append(clashBadge(), el('p', approvalBlocked));
    if (pending && !r.enabled) card.append(el('p', 'This room is closed. You can only decline this request.'));
    if (pending) card.append(actions(...approvalButtons(b, conflict)));
    return card;
  }
  function switchTab(name) {
    if (tab === name && !reviewing) return;
    leaveReview();
    anchor = null;
    tab = name;
    draw();
    nav.querySelector('[aria-current]').focus({ preventScroll: true });
  }
  function draw() {
    cleanup();
    cleanup = () => {};
    refreshGrid = null;
    warnIfPast(dayNotice, date);
    const dates = ctx.data.bookings || [];
    const allRooms = rooms();
    const visible = allRooms.filter((r) => tab === 'Room settings' || !published() || deployed(r.id));
    sameSpace = spaceMatcher(allRooms);
    register = new Map(allRooms.map((r) => [r.id, r]));
    const schedule = dates.filter((b) => !b.roomLabel && room(b.room));
    const conflict = conflictCheck();
    const linkedView = reviewing ? review(dates, conflict) : null;
    // Deploy can retire the last visible room assigned to a Power User.
    // They can still decline a pending request in the authorised projection.
    const pendingReview = dates.some(b => b.kind === 'Booking' && b.status === 'Pending' && canApprove(room(b.room)));
    const notices = dates.filter(ownerNotice);
    let badge;
    refreshNotices = notices.length ? () => {
      const remaining = notices.filter(ownerNotice);
      if (remaining.length === notices.length) return;
      if (tab === 'Owner notices') return draw();
      notices.splice(0, notices.length, ...remaining);
      badge.textContent = String(notices.length);
      badge.hidden = !notices.length;
      badge.parentElement.setAttribute('aria-description', notices.length + ' current or upcoming confirmed bookings');
    } : null;
    const tabs = [
      'Book a venue',
      'My bookings',
      'Room dashboard',
      ...(admin ? ['All bookings'] : []),
      ...(admin || visible.some(canApprove) || pendingReview ? ['Approvals'] : []),
      ...(visible.some(notifyRoom) || notices.length ? ['Owner notices'] : []),
      ...(admin ? ['Room settings'] : []),
    ];
    if (!tabs.includes(tab)) tab = 'Book a venue';
    if (!room(chosen)) chosen = '';
    nav.replaceChildren(
      ...tabs.map((name) => {
        const item = button(name,()=>switchTab(name));
        if (name === 'Owner notices' && notices.length) {
          badge = el('span', String(notices.length), 'badge confirmed');
          badge.setAttribute('aria-hidden', 'true');
          item.setAttribute('aria-description', notices.length + ' current or upcoming confirmed bookings');
          item.append(' ',badge);
        }
        if (tab === name) item.setAttribute('aria-current', 'page');
        return item;
      }),
    );
    if (linkedView) {
      root.replaceChildren(nav, linkedView);
      return;
    }
    if (tab === 'Book a venue') {
      board.destroy();
      root.replaceChildren(nav, bookPage(visible, schedule));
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
        ['source', 'Source', null, (r) => (deployed(r.id) ? 'Deploy' : 'Local')],
        ['policy', 'Booking policy', null, policyLabel],
        ['owners', 'Room owners', null, (r) => (r.owners || []).join(', ')],
        [
          'actions',
          'Actions',
          (r) =>
            actions(
              button('Edit', () => editRoom(r)),
              deleteRoom(r),
            ),
        ],
      ];
      let plan;
      const revision = ctx.revision;
      board.render('Room settings', visible, fields, {
        rowIds: true,
        hint: 'Match rooms by unit number. Keep the hidden IDs from Export All for reused units. Use Yes or No for Open.',
        applyLabel: 'Save rooms',
        previewText: 'Omitted and retired rooms stay unchanged. Use Edit venue for room owners and approval rules. An unchanged shared unit keeps its current link.',
        validate: (matrix) => {
          plan = roomSettingsImport(ctx.data.rooms || [], ctx.deployedIds, matrix);
          return matrix;
        },
        previewRow: (row) => plan.previewRow(row),
        onImport: () =>
          save((data) => {
            if (ctx.revision !== revision) throw Error('Rooms changed. Review the workbook again.');
            data.rooms = plan.rooms;
          }, 'Room settings saved.'),
      });
      return;
    }
    if (tab === 'Room dashboard') {
      board.tabs.append(dayNotice);
      const choose = value => {
        followToday = false;
        date = value;
        draw();
      };
      const day = requiredDate('Date', () => date, choose);
      const previous = button('‹', () => choose(plusDays(date, -1)));
      const next = button('›', () => choose(plusDays(date, 1)));
      previous.disabled = date <= day.min;
      next.disabled = date >= day.max;
      tools.append(
        previous, day, next,
        button('Today', () => {
          followToday = true;
          date = today();
          draw();
        }),
        el('span', 'From'),
        pick('From', options('from'), from, (v) => {
          timeEdited = true;
          from = v;
          draw();
        }),
        el('span', 'to'),
        pick('To', options('to'), to, (v) => {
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
        const section = agenda(visible, schedule, conflict);
        section.dataset.agenda = '';
        tools.after(section);
      }
      const daySlots = nearby(schedule, date);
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
                (b.kind === 'Timetable' ? timetableLabel(b) + ' · ' : conflict(b) ? clashLabel + ' · ' : '') +
                periodRange(b) +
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
        ['policy', 'Booking policy', null, policyLabel],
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
              !admin && canApprove(r) && button('Booking policy', () => editPolicy(r)),
            ),
        ],
      ]);
      return;
    }
    if (tab === 'My bookings') {
      function filterDate(label,value,min,max,commit) {
        const field=dateControl(label,value,()=>{});
        field.min=min || '2000-01-01';
        field.max=max || '2099-12-31';
        // Native date fields fire change for individual digits. Replace
        // only the results so the active segment and caret stay intact.
        let original=value;
        field.onfocus=()=>{original=value;};
        field.onchange=()=>{
          if (!field.validity.valid || field.value===value) return;
          value=field.value;
          commit(value);
          if (field === end) start.max=mineTo || '2099-12-31';
          if (field === start) end.min=mineFrom || '2000-01-01';
          renderBookings();
        };
        field.onblur=()=>{
          if (field.validity.valid) return;
          // An earlier digit may itself have been valid. Roll the whole
          // edit back, including the results and the opposite bound.
          field.value=original;
          field.onchange();
        };
        return field;
      }
      const start=filterDate('From date',mineFrom,'',mineTo,v=>{mineFrom=v;});
      const end=filterDate('To date',mineTo,mineFrom,'',v=>{mineTo=v;});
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
    if (tab === 'Owner notices') {
      board.tabs.append(el('p', 'Current and upcoming confirmations for rooms you manage. No decision is needed. Check Approvals for requests.'));
    } else if (visible.some((r) => r.enabled))
      tools.append(button('Book venue', () => editBooking(visible.find((r) => r.enabled)), 'primary'));
    const notice = el('p');
    notice.setAttribute('role', 'status');
    board.tabs.append(notice);
    renderBookings();
    function renderBookings() {
      const current = today();
      const entries = (tab === 'Owner notices' ? notices : dates)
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
              ? b.status === 'Pending' && canApprove(room(b.room))
              : true,
        )
        .sort(order);
      function emptyMessage() {
        if (entries.length) return 'No bookings match the column filters. Clear the filters in the column headings.';
        if (tab === 'Approvals') return 'No bookings await your approval.';
        if (tab === 'Owner notices') return 'No current or upcoming confirmations for these rooms.';
        if (tab === 'All bookings') return 'There are no bookings.';
        return dates.some((b) => b.owner === ctx.user.email)
          ? 'No bookings match these filters. Select Clear filters to see all your bookings.'
          : 'You have no bookings.';
      }
      board.render(tab, entries, [
        ['date', 'Date', b => {
          if (!conflict(b)) return b.date;
          const cell = el('div',b.date);
          cell.append(clashBadge());
          return cell;
        }],
        ['room', 'Venue', null, bookingRoomLabel],
        ['from', 'From', null, (b) => display('from', b.from)],
        ['to', 'To', null, (b) => display('to', b.to)],
        ['status', 'Status', null, statusLabel],
        ['kind', 'Type'],
        ['purpose', 'Purpose'],
        ['size', 'Group size'],
        ['owner', 'Booked for'],
        [
          'actions',
          'Actions',
          (b) => {
            if (tab === 'Owner notices' || !active(b) || (b.kind !== 'Booking' && !admin)) return '';
            const editable = admin || b.owner === ctx.user.email;
            return actions(
              ...approvalButtons(b, conflict),
              editable && button('Amend', () => editBooking(null, b, b.kind)),
              editable && button('Cancel', () => decide(b, 'Cancelled'), 'danger'),
              editable && b.series && button('Cancel remaining', () => decide(b, 'Cancelled', true), 'danger'),
            );
          },
        ],
      ], {
        onVisibleCount(count) {
          notice.hidden = count > 0;
          notice.textContent = count ? '' : emptyMessage();
        },
      });
    }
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
