// Keep REIGN's four transaction sheets and its original three file names.
// V2 is the source. No account directory, OAuth state or unrelated school data is included.
export function singaporeDay(value) {
  if (!value) return '';
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? new Date(ms + 28800000).toISOString().slice(0, 10) : '';
}
const sum = (rows, field) => rows.reduce((n, row) => n + row[field], 0);
function frequent(rows, key) {
  const counts = new Map();
  for (const row of rows) if (row[key]) counts.set(row[key], (counts.get(row[key]) || 0) + 1);
  const [name = '', count = 0] = [...counts].sort((a, b) => b[1] - a[1])[0] || [];
  return { name, count };
}
const escaped = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
function wrapped(p) {
  const s = p.statistics;
  const cards = [
    ['Your LORD period', p.periodStart + ' → ' + p.periodEnd, 'Device movements across the school'],
    ['Devices on the move', s.totalDevicesCollected, s.movementSessions + ' movement sessions'],
    ['Most frequent borrower', s.topBorrower.name || 'No data', s.topBorrower.count + ' bookings'],
    [
      'The workhorse',
      s.mostHardworkingCart.name || 'No data',
      s.mostHardworkingCart.count + ' cart bookings',
    ],
    [
      'Trolley mileage',
      s.mostHardworkingTrolley.name || 'No data',
      s.mostHardworkingTrolley.count + ' recorded movements',
    ],
    ['Peak day', s.busiestDay.name || 'No data', s.busiestDay.count + ' bookings'],
    ['Average collection', s.averageDevicesPerCollection, 'Devices per collection'],
    ['Devices returned', s.totalDevicesReturned, 'Recorded in this snapshot'],
  ];
  return (
    '<!doctype html><html lang="en-SG"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>LORD Wrapped</title>' +
    '<style>html{scroll-snap-type:y mandatory}body{margin:0;font-family:Arial,sans-serif;background:#0d1830;color:#fff}section{box-sizing:border-box;min-height:100vh;scroll-snap-align:start;display:flex;flex-direction:column;justify-content:center;padding:9vw;background:linear-gradient(135deg,#0d1830,#173b79)}section:nth-child(3n+2){background:linear-gradient(135deg,#381125,#7a3946)}section:nth-child(3n){background:linear-gradient(135deg,#3f2206,#935a21)}strong{font-size:clamp(28px,6vw,96px);overflow-wrap:anywhere}p{font-size:clamp(16px,2vw,32px)}</style><body>' +
    cards
      .map(
        ([title, value, detail], i) =>
          '<section><small>LORD · ' +
          (i + 1) +
          ' / ' +
          cards.length +
          '</small><h1>' +
          escaped(title) +
          '</h1><strong>' +
          escaped(value) +
          '</strong><p>' +
          escaped(detail) +
          '</p></section>',
      )
      .join('') +
    '</body></html>'
  );
}
function statistics(p) {
  const s = p.statistics;
  const lines = [
    '# LORD Statistics · ' + p.periodStart + ' to ' + p.periodEnd,
    '',
    'Generated · ' + p.archivedAt,
    'Source · GSiS V2 revision ' + p.revision,
    'Archived by · ' + p.archivedByEmail,
    '',
    '## Volume',
    '',
  ];
  for (const [name, value] of Object.entries(s)) {
    const label = name.replace(/([A-Z])/g, ' $1').toLowerCase();
    const text =
      typeof value === 'object' ? (value.name ? value.name + ' (' + value.count + ')' : 'No data') : value;
    lines.push(
      '* ' + label[0].toUpperCase() + label.slice(1) + ' · ' + escaped(text).replace(/[\r\n]/g, ' '),
    );
  }
  lines.push('', '## Rows archived', '');
  for (const [name, n] of Object.entries(p.rowCounts)) lines.push('* ' + name + ' · ' + n);
  lines.push('', 'Records remain in GSiS. This report ends on ' + p.cutoffDate + ' Singapore time.');
  return lines.join('\n');
}

export function archiveFiles({
  bookings,
  events,
  revision,
  email,
  now = new Date(),
  start = '',
  end = singaporeDay(now),
}) {
  if (start > end || end > singaporeDay(now))
    throw Error('Choose a valid date range ending no later than today.');
  const inRange = (d) => !!d && d >= start && d <= end;
  const rows = bookings.filter((b) => inRange(b.date));
  const kept = new Set(rows.map((b) => b.id));
  const byId = new Map(bookings.map((b) => [b.id, b]));
  const eventBooking = e => e.bookingIds?.[0] || e.detail.split(/ · |\n/).find(part=>byId.has(part));
  const log = [];
  for (const event of events) {
    const day = singaporeDay(event.at);
    if (event.bookingIds?.length) {
      const bookingIds = event.bookingIds.filter(id=>kept.has(id));
      if (!bookingIds.length || day>end) continue;
      // A batch can span multiple dates. Its free text includes every
      // booking, so project only in-range IDs for a partial export.
      log.push(bookingIds.length === event.bookingIds.length ? event :
        {...event, bookingIds, detail:'Batch booking · '+bookingIds.join(' · ')});
    } else {
      const ref = eventBooking(event);
      if (ref ? kept.has(ref) && day<=end : inRange(day)) log.push(event);
    }
  }
  const collectors = new Map(
    log.filter((e) => e.action === 'collect').map((e) => [eventBooking(e), e.actor]),
  );
  const sessions = rows.filter((b) => b.collectedAt || b.items.some((i) => i.out > 0));
  const trolleys = sessions.flatMap((b) =>
    b.items.filter((i) => i.out > 0).map((item) => ({ ...item, session: b.id })),
  );
  const dates = [...rows.map((b) => b.date), ...log.map((e) => singaporeDay(e.at)).filter(inRange)].sort();
  const periodStart = start || dates[0] || end;
  const sheets = {
    Bookings: {
      headers: [
        'Booking ID',
        'Booking Date',
        'Start',
        'End',
        'Resource',
        'Class or Student Group',
        'Subject',
        'Borrower Email',
        'Requested Quantity',
        'Status',
        'Notes',
        'Created At',
        'Cancelled At',
        'Items',
        'Device type', 'Headphones', 'Styluses', 'Booked by', 'Edited at',
        'Period start', 'Period end', 'Back timed', 'Buffer exception',
        'Original reference', 'Declarations', 'Issue', 'Issue notes',
      ],
      rows: rows.map((b) => [
        b.id,
        b.date,
        b.from,
        b.to,
        b.name,
        b.className || '',
        b.subject || '',
        b.owner,
        b.requested,
        b.status,
        b.notes,
        b.createdAt || '',
        b.cancelledAt || '',
        b.items,
        b.deviceType || '', !!b.headphones, !!b.styluses, b.createdBy || '', b.updatedAt || '',
        b.startPeriod ?? '', b.endPeriod ?? '', !!b.backTimed, b.overrideReason || '',
        b.sourceBookingId || '', b.declarations || [], !!b.issue, b.issueNotes || '',
      ]),
    },
    Sessions: {
      headers: [
        'Session ID',
        'Booking ID',
        'Loan Timestamp',
        'Return Timestamp',
        'Collector Email',
        'Loan Device Total',
        'Return Device Total',
        'Status', 'Accessories', 'Custody', 'Closure', 'Physical check outstanding', 'Verified at',
      ],
      rows: sessions.map((b) => [
        b.id,
        b.id,
        b.collectedAt || '',
        b.returnedAt || '',
        b.collectedBy || collectors.get(b.id) || '',
        sum(b.items, 'out'),
        sum(b.items, 'returned'),
        b.status, b.accessories || {}, b.custody || [], b.closure || '',
        !!(b.unverifiedClosure || b.unverifiedReturn), b.verifiedAt || '',
      ]),
    },
    'Session Trolleys': {
      headers: ['Session ID', 'Trolley ID', 'Trolley Name', 'Capacity', 'Loan Quantity', 'Return Quantity'],
      rows: trolleys.map((i) => [i.session, i.id, i.name, i.capacity, i.out, i.returned]),
    },
    'Event Log': {
      headers: ['Event ID', 'Timestamp', 'Event Type', 'Actor', 'Session ID', 'Details'],
      rows: log.map((e) => [e.id, e.at, e.action, e.actor, eventBooking(e) || '', e.detail]),
    },
  };
  const totalDevicesCollected = sum(trolleys, 'out');
  const provenance = {
    source: 'GSiS V2 LORD',
    revision,
    periodStart,
    periodEnd: end,
    cutoffDate: end,
    archivedAt: now.toISOString(),
    archivedBy: email,
    archivedByEmail: email,
    rowCounts: Object.fromEntries(Object.entries(sheets).map(([key, sheet]) => [key, sheet.rows.length])),
    statistics: {
      bookings: rows.length,
      movementSessions: sessions.length,
      trolleyRecords: trolleys.length,
      events: log.length,
      uniqueCollectors: new Set(sessions.map(b=>b.collectedBy || collectors.get(b.id)).filter(Boolean)).size,
      totalRequestedDevices: sum(rows, 'requested'),
      totalDevicesCollected,
      totalDevicesReturned: sum(trolleys, 'returned'),
      averageDevicesPerCollection: sessions.length
        ? Number((totalDevicesCollected / sessions.length).toFixed(2))
        : 0,
      topBorrower: frequent(rows, 'owner'),
      mostHardworkingCart: frequent(rows, 'name'),
      mostHardworkingTrolley: frequent(trolleys, 'name'),
      busiestDay: frequent(rows, 'date'),
      busiestStartTime: frequent(rows, 'from'),
    },
  };
  const suffix = '_' + periodStart + '_to_' + end;
  const files = [
    { name: 'LORD_Statistics' + suffix + '.md', mimeType: 'text/plain', text: statistics(provenance) },
    { name: 'LORD_Wrapped' + suffix + '.html', mimeType: 'text/html', text: wrapped(provenance) },
    {
      name: 'LORD_Archive' + suffix + '.json',
      mimeType: 'application/json',
      text: JSON.stringify({ provenance, sheets }, null, 2),
    },
  ];
  return { files, provenance };
}
