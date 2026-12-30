// Legacy system styles are immutable. Administrators can change their priority.
export function systemRules() {
  const rule = (id, type, value = '', fill = '', text = '', border = '') => ({
    id,
    type,
    value,
    fill,
    text,
    border,
    active: true,
    notes: '',
  });
  return [
    rule('SYS_TODAY', 'today', '', '', '', '#F28C28'),
    rule('SYS_RAMADAN', 'ramadan', '', '#E9DDF5', '#5B347D'),
    rule('SYS_PSLE', 'tag', 'PSLE', '#D9EAD3', '#245B35'),
    rule('SYS_WEEKEND', 'weekend', '', '#DEDEDE'),
  ];
}

// School staff see published day notes. Rule and event notes stay in the draft.
// Google Calendar feeds have their own field allowlist.
export function snapshot(entry) {
  const { terms, lanes, events, shifts, glossary, formatting, ramadan, dayNotes } = entry;
  return {
    terms,
    lanes,
    ...(dayNotes && { dayNotes: { ...dayNotes } }),
    ...(shifts && { shifts: structuredClone(shifts) }),
    ...(ramadan && { ramadan: { start: ramadan.start, end: ramadan.end } }),
    ...(glossary && {
      glossary: glossary
        .filter((row) => row.active)
        .map(({ id, tag, meaning, active }) => ({ id, tag, meaning, active })),
    }),
    ...(formatting && {
      formatting: formatting
        .filter((row) => row.active)
        .map(({ id, type, value, fill, text, border, active }) => ({
          id,
          type,
          value,
          fill,
          text,
          border,
          active,
        })),
    }),
    events: events.filter(e => !e.hidden).map(
      ({
        id,
        title,
        start,
        end,
        from,
        to,
        lane,
        venue,
        staffVenueOnly,
        parentText,
        parentDetails,
        audience,
        tag,
        shift,
      }) => ({
        id,
        title,
        start,
        end,
        from,
        to,
        lane,
        ...(shift && { shift }),
        ...(tag && { tag }),
        venue,
        ...(staffVenueOnly && { staffVenueOnly: true }),
        parentText: audience === 'Staff' ? '' : parentText,
        ...(audience === 'Staff and parents' && parentDetails ? { parentDetails } : {}),
        audience,
      }),
    ),
  };
}
