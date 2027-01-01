import { deviceTypes, inventoryDevice } from '../public/lord-devices.js';
import { locksStock, periodMinutes } from '../public/lord-schedule.js';
import { validatedJpeg } from './lord-outbox.mjs';
import { publicLabel } from './lord-operations.mjs';
import { applyBooking } from './lord-booking.mjs';
import { applyCustody } from './lord-custody.mjs';
import { check, text } from './suite-calendar.mjs';
const count = (input, max = 200, min = 1) => {
  const n = Number(input);
  check(Number.isInteger(n) && n >= min && n <= max, 'Enter a whole number from ' + min + ' to ' + max + '.');
  return n;
};
const active = (b) => ['Booked', 'Collected'].includes(b.status);
const uid = () => crypto.randomUUID();
const thumbnailPrefix = 'data:image/jpeg;base64,';
const reserved = [...deviceTypes, 'Unspecified', 'Device', 'Add new'];
const key = name => name.toLowerCase().replace(/ +/g, ' ');

export function validateDevice(name, thumbnail) {
  check(typeof name === 'string' && name.length <= 40 && name === name.trim() &&
    /^[A-Za-z0-9][A-Za-z0-9 ()._+-]*$/.test(name) && publicLabel(name),
    'Enter a device type of up to 40 characters starting with a letter or number. Do not include contact details.');
  check(!reserved.some(type => key(type) === key(name)), 'Choose an existing device type from the list.');
  check(typeof thumbnail === 'string' && thumbnail.startsWith(thumbnailPrefix) && thumbnail.length <= 32768,
    'Upload a JPEG thumbnail of up to 32 KiB including its data URL.');
  try {
    validatedJpeg(thumbnail.slice(thumbnailPrefix.length));
  } catch {
    throw Error('Choose a valid JPEG thumbnail for this device type.');
  }
}
export function view(data, user, app) {
  const manager = user.role !== 'user' && app !== 'starlord';
  const items = app === 'starlord' ? [] : (data.items || []).filter(i => manager || i.enabled);
  const visible = app === 'lord' && !manager ? new Set(items.map(i => i.id)) : null;
  const bookings = (data.bookings || [])
    .filter((b) => manager || active(b) || (app === 'lord' && b.owner === user.email))
    .map((b) =>
      manager || (app === 'lord' && b.owner === user.email)
        ? b
        : {
          id: b.id, name: b.name, date: b.date, from: b.from, to: b.to, status: b.status,
          // A single visible tray identifies its whole cart. Never return
          // another borrower's custody snapshot or a disabled asset ID.
          ...(visible && { stockId: b.items?.find(i => visible.has(i.id))?.id ?? null }),
        },
    );
  return {
    bookings,
    ...(app === 'overlord' && ['admin','power'].includes(user.role) && { customDevices: data.customDevices || [] }),
    items,
    events: manager ? data.events || [] : [],
  };
}
export function apply(cmd, data, user, app) {
  const manager = user.role !== 'user';
  check(app === 'lord' || (manager && app === 'overlord'), 'Booking changes are unavailable.');
  const items = (data.items ??= []),
    bookings = (data.bookings ??= []),
    events = (data.events ??= []);
  const { action, id } = cmd;
  let detail;
  if (action === 'item') {
    check(manager && app === 'overlord', 'Inventory requires OVERLORD.');
    const original = items.find((i) => i.id === id);
    check(!id || original, 'Choose an existing item.');
    const value = {
      id: id || uid(),
      name: text(cmd.name, 70).trim(),
      cart: text(cmd.cart ?? '', 70, true).trim(),
      capacity: count(cmd.capacity),
      location: text(cmd.location ?? '', 100, true),
      enabled: cmd.enabled === true,
      deviceType: cmd.deviceType ?? original?.deviceType ?? inventoryDevice(cmd.cart, cmd.name),
      buffer: cmd.bufferPeriods === undefined ? count(cmd.buffer, 120, 0)
        : count(cmd.bufferPeriods, 4, 1) * periodMinutes,
    };
    const custom = data.customDevices || [];
    if (Object.hasOwn(cmd, 'thumbnail')) {
      check(typeof cmd.deviceType === 'string', 'Enter a device type for this thumbnail.');
      value.deviceType = cmd.deviceType.trim();
      validateDevice(value.deviceType, cmd.thumbnail);
      check(!custom.some(d => key(d.name) === key(value.deviceType)), 'Choose the existing device type from the list.');
    } else {
      check(value.deviceType === '' || deviceTypes.includes(value.deviceType) ||
        custom.some(d => d.name === value.deviceType), 'Choose a device type or upload a thumbnail for a new type.');
    }
    if (value.cart && value.deviceType && value.enabled)
      check(!items.some(i => i.id !== id && i.cart === value.cart && i.enabled && i.deviceType &&
        i.deviceType !== value.deviceType), 'Use the same device type throughout a cart.');
    const lower = (s) => s.trim().toLowerCase();
    check(!items.some((i) => i.id !== id && lower(i.name) === lower(value.name)), 'Use a unique asset name.');
    check(
      // A disabled sibling can belong to the reserved cart without appearing
      // in the loan snapshot. Check both ends of a move.
      !bookings.some(b => locksStock(b, value, items) || (original && locksStock(b, original, items))),
      'Resolve open reservations and outstanding returns before changing this cart.',
    );
    if (value.enabled && value.cart)
      check(items.filter(i=>i.id!==id && i.enabled && i.cart===value.cart).length<20,
        'Maximum 20 physical assets per cart. Choose another cart or disable an unused asset.');
    if (Object.hasOwn(cmd, 'thumbnail'))
      (data.customDevices ??= []).push({ name: value.deviceType, thumbnail: cmd.thumbnail });
    if (original) Object.assign(original, value);
    else items.push(value);
    detail = value.name;
  } else if (action === 'deleteItem') {
    check(app === 'overlord' && user.role === 'admin', 'Only OVERLORD admins can delete assets.');
    const index = items.findIndex(i => i.id === id);
    check(typeof id === 'string' && id && index >= 0, 'Choose an existing asset.');
    const item = items[index];
    check(!bookings.some(b => locksStock(b, item, items)),
      'Resolve open bookings and outstanding returns before deleting this asset.');
    // Loan snapshots retain their own names, quantities and identifiers.
    items.splice(index, 1);
    detail = item.name + ' · ' + id;
  } else if (action === 'book' || action === 'editBooking') {
    return applyBooking(cmd, data, user, app);
  } else {
    const b = bookings.find((r) => r.id === id);
    check(b && active(b) && (manager || b.owner === user.email), 'Choose an open booking.');
    detail = b.name + ' · ' + b.id;
    if (action === 'cancel') {
      check(b.status === 'Booked', 'Return collected assets first.');
      b.status = 'Cancelled';
      b.cancelledAt = new Date().toISOString();
    } else if (action === 'collect' || action === 'return') {
      detail += applyCustody(cmd, b, bookings, user);
    } else throw Error('Unknown operation.');
  }
  events.push({ id: uid(), action, at: new Date().toISOString(), actor: user.email, detail });
  return data;
}
