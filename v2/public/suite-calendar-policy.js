export function snapshot(entry) {
  const { terms, lanes, events } = entry;
  return {
    terms,
    lanes,
    events: events.map(
      ({ id, title, start, end, from, to, lane, venue, parentText, parentDetails, audience }) => ({
        id,
        title,
        start,
        end,
        from,
        to,
        lane,
        venue,
        parentText: audience === 'Staff' ? '' : parentText,
        ...(audience === 'Staff and parents' && parentDetails ? { parentDetails } : {}),
        audience,
      }),
    ),
  };
}
