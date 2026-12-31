const timezone = 'Asia/Singapore';

export function feed(publication, target, year) {
  if (!publication || !['parent', 'school'].includes(target))
    throw Error('Select a published year and calendar.');
  const parent = target === 'parent';
  return publication.events
    .filter((e) => !e.hidden && (!parent || e.audience === 'Staff and parents'))
    .map((e) => {
      const title = parent ? e.parentText : e.title;
      if (!title?.trim()) throw Error('A published event is missing its display title.');
      const date = (d, time) => ({ dateTime: d + 'T' + time + ':00+08:00', timeZone: timezone });
      return {
        id: 'gsis2' + target[0] + year + e.id.replaceAll('-', '').toLowerCase(),
        summary: !parent && e.tag ? '[' + e.tag + '] ' + title : title,
        ...(parent ? { description: e.parentDetails || '' }
          : e.description !== undefined ? { description: e.description } : {}),
        location: parent && e.staffVenueOnly ? '' : e.venue || '',
        start: e.from ? date(e.start, e.from) : { date: e.start },
        end: e.to
          ? date(e.end, e.to)
          : { date: new Date(Date.parse(e.end) + 86400000).toISOString().slice(0, 10) },
        extendedProperties: { private: { gsisSource: 'gsis-v2-' + target + '-' + year, gsisKey: e.id } },
      };
    });
}

const stamp = (t) => t?.date || Date.parse(t?.dateTime);
const sameTime = (x, y) => stamp(x.start) === stamp(y.start) && stamp(x.end) === stamp(y.end);
const norm = (s) => s?.trim().toLowerCase();
// Legacy school calendars omitted category prefixes and older birthday
// entries used different timetable qualifiers. Never claim those Google IDs.
function legacyTitle(title) {
  const plain = norm(title)?.replace(/^\[[^\]]+\]\s*/, '');
  return plain?.startsWith('happy bday ') ? plain.replace(/(?:\s+\([^()]+\))+$/, '') : plain;
}
const managed = (item, source) => item.extendedProperties?.private?.gsisSource === source;
const unsafe = (item) =>
  item.attendees?.length ||
  item.attendeesOmitted ||
  item.recurringEventId ||
  item.recurrence?.length ||
  item.locked ||
  !item.etag;
export function reviewChanges(wanted, remote, target, year) {
  const actual = new Map(remote.map((e) => [e.id, e])),
    planned = new Set(wanted.map((e) => e.id));
  const source = 'gsis-v2-' + target + '-' + year;
  // Index external events once. Match exact titles at the same start, or
  // unowned school entries at the same start AND end under the old naming rule.
  // Tuple keys preserve all-day strings, timed instants and punctuation in titles.
  const directKey = r => JSON.stringify([norm(r.summary),stamp(r.start)]);
  const legacyKey = r => JSON.stringify([legacyTitle(r.summary),stamp(r.start),stamp(r.end)]);
  const direct = new Set(), legacy = new Set();
  // Recreating an event changes its ID. A managed title/start match must not
  // suppress creation while simultaneously authorising deletion of that copy.
  const managedBySlot = new Map(), held = new Set();
  for (const r of remote) {
    if (!r.summary || !r.start) continue;
    const slot = directKey(r);
    if (managed(r, source)) {
      // Prefer showing the copy at risk of removal over a still-published ID.
      if (!managedBySlot.has(slot) || !planned.has(r.id)) managedBySlot.set(slot, r);
    } else direct.add(slot);
    if (target === 'school' && r.end && !r.extendedProperties?.private?.gsisSource)
      legacy.add(legacyKey(r));
  }
  const output = [];
  for (const desired of wanted) {
    const current = actual.get(desired.id);
    let action;
    if (current) {
      if (
        !managed(current, source) ||
        current.extendedProperties.private.gsisKey !== desired.extendedProperties.private.gsisKey ||
        unsafe(current)
      )
        action = 'Protected';
      else
        action =
          sameTime(current, desired) &&
          current.summary === desired.summary &&
          (desired.description === undefined || (current.description || '') === desired.description) &&
          (current.location || '') === desired.location
            ? 'Unchanged'
            : 'Update';
    } else {
      const slot = directKey(desired);
      const match = managedBySlot.get(slot);
      if (match) {
        held.add(slot);
        output.push({ action: 'Review managed match', event: desired, before: match });
        continue;
      }
      action = direct.has(slot) ? 'Existing external event'
        : target === 'school' && legacy.has(legacyKey(desired)) ? 'Legacy title match' : 'Create';
    }
    output.push({ action, event: desired, before: current });
  }
  for (const r of remote) {
    const key = r.extendedProperties?.private?.gsisKey;
    if (
      !planned.has(r.id) &&
      managed(r, source) &&
      typeof key === 'string' &&
      r.id === 'gsis2' + target[0] + year + key.replaceAll('-', '').toLowerCase()
    ) {
      const slot = directKey(r);
      if (held.has(slot) && managedBySlot.get(slot) === r) continue;
      output.push({ action: held.has(slot) || unsafe(r) ? 'Protected' : 'Remove', event: r, before: r });
    }
  }
  return output;
}

// Preview and apply must agree on the exact batch and order.
export function plannedChanges(rows, remove = false) {
  return rows.filter(({ action }) =>
    action === 'Create' || action === 'Update' || (remove === true && action === 'Remove'),
  ).slice(0, 50);
}
