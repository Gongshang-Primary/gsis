import { deviceLabel, inventoryDevice } from '../public/lord-devices.js';
import { lordRelayReady } from './lord-relay.mjs';
import { periodSchema, closePeriod, periodWrites } from './lord-period.mjs';
import { requestReceipt, receiptSchema, receiptWrites } from './lord-request.mjs';
import { declaration } from './lord-declaration.mjs';
import { operations, operationViews, publicLabel, queueWrites, operationVersion } from './lord-operations.mjs';
// The three V2 surfaces share one revision. Never mirror updates into the old
// suite document. It is a read-only migration source and recovery point.
import { custodySchema, custodyWrite, handoffInput, handoff } from './lord-adhoc.mjs';
import { publishedGroups } from './lord-groups.mjs';
import { contacts } from './wa.mjs';
import { bookingChannels, lordStatus, lordHistory, lordReadiness, receiptCheck } from './lord-dispatch.mjs';
import { lordNotices } from './lord-notices.mjs';
import { Problem } from './classes.mjs';
import { outboxSchema, outboxWrites, photoJobs, summaries, decorate } from './lord-outbox.mjs';
import { apply, view, validateDevice } from './suite-equipment.mjs';

// Other borrowers' completed loans are irrelevant to a new reservation.
// Keep open claims, unresolved physical returns and isolated test markers
// available for the same conflict checks as the full manager view.
const requiredLoans = `status IN ('Booked','Collected')
  OR json_extract(record,'$.unverifiedClosure') NOT IN (0,'')
  OR json_extract(record,'$.unverifiedReturn') NOT IN (0,'')
  OR json_extract(record,'$.notifyV2.uat') NOT IN (0,'')`;
const schema = [
  ...periodSchema,
  receiptSchema,
  ...outboxSchema,
  ...custodySchema,
  'CREATE TABLE IF NOT EXISTS equipment_version (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, operation TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS equipment_device_types (name TEXT PRIMARY KEY COLLATE NOCASE, thumbnail TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS equipment_inventory (id TEXT PRIMARY KEY, record TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS equipment_bookings (id TEXT PRIMARY KEY, day TEXT NOT NULL, status TEXT NOT NULL, record TEXT NOT NULL)',
  "CREATE INDEX IF NOT EXISTS equipment_notices ON equipment_bookings(json_extract(record,'$.createdAt')) WHERE status IN ('Booked','Collected') AND json_extract(record,'$.notifyV2') IS NOT NULL",
  "CREATE INDEX IF NOT EXISTS equipment_owner ON equipment_bookings(json_extract(record,'$.owner'))",
  `CREATE INDEX IF NOT EXISTS equipment_required ON equipment_bookings(day) WHERE ${requiredLoans}`,
  'CREATE INDEX IF NOT EXISTS equipment_daily ON equipment_bookings(day,status)',
  'CREATE TABLE IF NOT EXISTS equipment_events (id TEXT PRIMARY KEY, module TEXT, revision INTEGER, record TEXT NOT NULL)',
  "CREATE INDEX IF NOT EXISTS equipment_closures ON equipment_events(id) WHERE json_extract(record,'$.action')='closePeriod'",
  'CREATE INDEX IF NOT EXISTS equipment_audit ON equipment_events(module,revision)',
];
const records = (result) => result.results.map((row) => JSON.parse(row.record));
const seedTables = [
  ['inventory', 'id,record', 'items'],
  ['bookings', 'id,day,status,record', 'bookings'],
  ['events', 'id,record', 'events'],
];

export async function initialise(db, sql) {
  await db.batch(schema.map((q) => db.prepare(q)));
  if (await db.prepare('SELECT revision FROM equipment_version WHERE id=1').first()) return;
  const [doc] = sql.exec("SELECT revision,data FROM suite_documents WHERE module='equipment'");
  const data = JSON.parse(doc?.data || '{}'),
    op = crypto.randomUUID();
  const seed = [
    db.prepare('INSERT OR IGNORE INTO equipment_version VALUES(1,?,?)').bind(doc?.revision || 0, op),
  ];
  for (const [table, columns, key] of seedTables) {
    const rows = data[key] || [];
    if (!rows.length) continue;
    const details = key === 'bookings' ? ", json_extract(value,'$.date'),json_extract(value,'$.status')" : '';
    seed.push(
      db
        .prepare(
          `INSERT INTO equipment_${table}(${columns})
      SELECT json_extract(value,'$.id')${details}, value FROM json_each(?)
      WHERE (SELECT operation FROM equipment_version WHERE id=1)=?`,
        )
        .bind(JSON.stringify(rows), op),
    );
  }
  await db.batch(seed);
}

function ensureReady(school) {
  if (!school.env.EQUIPMENT) throw new Problem('Equipment database is unavailable.', 503);
  return (school.equipmentReady ??= initialise(school.env.EQUIPMENT, school.sql).catch(() => {
    school.equipmentReady = null;
    throw new Problem('Unable to initialise equipment storage.', 503);
  }));
}
async function read(db, app, user, owner, writing) {
  const manager = user.role !== 'user' && app !== 'starlord';
  // Preserve the original row order and the single snapshot. This is an
  // I/O optimisation only. view() still filters all fields and access.
  // Use the sparse indexes even before SQLite has table statistics.
  const loans = owner ? db.prepare(`SELECT record FROM equipment_bookings
    WHERE rowid IN (
      SELECT rowid FROM equipment_bookings WHERE json_extract(record,'$.owner')=?
      UNION SELECT rowid FROM equipment_bookings INDEXED BY equipment_required WHERE ${requiredLoans}
    ) ORDER BY rowid`).bind(owner) : db.prepare('SELECT record FROM equipment_bookings ORDER BY rowid');
  const catalogue = app === 'overlord' && ['admin','power'].includes(user.role);
  const [version, items, bookings, events, devices, summary] = await db.batch([
    db.prepare('SELECT revision FROM equipment_version WHERE id=1'),
    db.prepare('SELECT record FROM equipment_inventory ORDER BY rowid'),
    loans,
    manager ? db.prepare('SELECT record FROM equipment_events ORDER BY rowid')
      : db.prepare("SELECT record FROM equipment_events INDEXED BY equipment_closures WHERE json_extract(record,'$.action')='closePeriod' ORDER BY rowid DESC LIMIT 1"),
    db.prepare(catalogue ? 'SELECT name,thumbnail FROM equipment_device_types ORDER BY rowid'
      : 'SELECT name FROM equipment_device_types'),
    // A successful write returns fresh summaries from its commit instead.
    ...(!writing ? [summaries(db,owner)] : []),
  ]);
  const customNames = new Set(devices.results.map(row => row.name));
  return {
    summary: summary?.results,
    revision: version.results[0].revision,
    data: {
      ...(catalogue && { customDevices: devices.results }),
      items: records(items).map(item => ({
        ...item, deviceType: customNames.has(item.deviceType)
          ? item.deviceType : inventoryDevice(item.cart, item.name, item.deviceType),
      })),
      bookings: records(bookings),
      events: records(events),
    },
  };
}

// D1 batch is atomic. All row changes depend on winning the same compare and
// swap, including the append-only audit event. A concurrent writer gets 409.
export async function commit(db, app, revision, command, data, jobs = [], contact, owner) {
  const event = data.events.at(-1);
  const operation = crypto.randomUUID();
  const version = command.action==='closePeriod' ? db.prepare(
    "UPDATE equipment_version SET revision=revision+1,operation=? WHERE id=1 AND revision=? AND NOT EXISTS (SELECT 1 FROM lord_outbox WHERE status NOT IN ('done','cancelled'))"
  ).bind(operation,revision) : operationVersion(db,revision,command,operation);
  const guard = ' WHERE (SELECT operation FROM equipment_version WHERE id=1)=?';
  const writes = [];
  if (command.action === 'closePeriod') {
    writes.push(...periodWrites(db,event,operation));
  } else if (command.action === 'deleteItem') {
    writes.push(db.prepare('DELETE FROM equipment_inventory' + guard + ' AND id=?')
      .bind(operation, command.id));
  } else if (command.action === 'item') {
    const item = command.id ? data.items.find((i) => i.id === command.id) : data.items.at(-1);
    if (Object.hasOwn(command, 'thumbnail'))
      writes.push(db.prepare('INSERT INTO equipment_device_types(name,thumbnail) SELECT ?,?' + guard)
        .bind(item.deviceType, command.thumbnail, operation));
    writes.push(db
      .prepare(
        'INSERT INTO equipment_inventory(id,record) SELECT ?,?' +
          guard +
          ' ON CONFLICT(id) DO UPDATE SET record=excluded.record',
      )
      .bind(item.id, JSON.stringify(item), operation));
  } else {
    const changed = command.action === 'book'
      ? data.bookings.slice(-(event.bookingIds?.length || 1))
      : [data.bookings.find(row => row.id === command.id)];
    for (const b of changed) {
      writes.push(db.prepare('INSERT INTO equipment_bookings(id,day,status,record) SELECT ?,?,?,?' +
        guard + ' ON CONFLICT(id) DO UPDATE SET day=excluded.day,status=excluded.status,record=excluded.record')
        .bind(b.id,b.date,b.status,JSON.stringify(b),operation));
    }
  }
  const audit = db
    .prepare('INSERT INTO equipment_events(id,module,revision,record) SELECT ?,?,?,?' + guard)
    .bind(event.id, app, revision + 1, JSON.stringify(event), operation);
  const statements = [version, ...writes, audit, ...receiptWrites(db,command,operation), ...queueWrites(db,command,operation)];
  if (contact) statements.push(custodyWrite(db, event, command, contact, operation));
  if (['cancel','editBooking'].includes(command.action) || (command.action === 'declare' && command.outcome === 'notCollected')) {
    statements.push(
      db
        .prepare(
          "UPDATE lord_outbox SET status='cancelled', payload=NULL WHERE booking=? AND type='mail' AND status='queued' AND (SELECT operation FROM equipment_version WHERE id=1)=?",
        )
        .bind(command.id, operation),
    );
  }
  statements.push(...outboxWrites(db,jobs,operation));
  // Neither the guest receipt nor the automatic close needs the outbox.
  const present = !contact && command.action !== 'forceClose';
  if (present) statements.push(summaries(db,owner));
  const resultSet = await db.batch(statements);
  const result = resultSet[0];
  if (result.meta.changes !== 1)
    throw new Problem('Another user saved changes. Refresh before retrying.', 409);
  return present ? resultSet.at(-1).results : [];
}

// STARLORD reads only today's public fields. No account, free text notes,
// teacher identities or transaction history are transferred to the signage.
export async function board(db, now = Date.now()) {
  const date = new Date(now + 8 * 3600000).toISOString().slice(0, 10);
  const { results } = await db
    .prepare(
      `SELECT 'Loan ' || upper(substr(id,1,8)) AS reference,status,json_extract(record,'$.name') AS resource,
    json_extract(record,'$.className') AS classOrActivity,
    json_extract(record,'$.subject') AS subject,
    json_extract(record,'$.from') AS start,json_extract(record,'$.to') AS finish,
    json_extract(record,'$.requested') AS requestedQuantity,
    json_extract(record,'$.headphones') AS headphones, json_extract(record,'$.styluses') AS styluses,
    CASE WHEN json_extract(record,'$.unverifiedClosure') OR json_extract(record,'$.unverifiedReturn') THEN 1 ELSE 0 END AS awaitingCheck,
    json_extract(record,'$.items[0].name') AS asset,
    json_extract(record,'$.deviceType') AS deviceType,
    (SELECT thumbnail FROM equipment_device_types WHERE name=json_extract(record,'$.deviceType')
      AND name COLLATE BINARY=json_extract(record,'$.deviceType')) AS thumbnail
    FROM equipment_bookings WHERE day=? AND status IN ('Booked','Collected','Returned') ORDER BY start,rowid`,
    )
    .bind(date)
    .all();
  const verified = new Map();
  const device = (name, thumbnail, resource, asset) => {
    if (thumbnail && !verified.has(name)) {
      try {
        validateDevice(name, thumbnail);
        verified.set(name, { deviceType: name, thumbnail });
      } catch {
        verified.set(name, null);
      }
    }
    return verified.get(name) || { deviceType: deviceLabel(name, resource, asset) || 'Device' };
  };
  const epoch = (t) => Date.parse(date + 'T' + t + ':00+08:00');
  const time = (t) => (Number(t.slice(0, 2)) % 12 || 12) + t.slice(2) + (t < '12:00' ? ' AM' : ' PM');
  return {
    ok: true,
    date,
    bookings: results.map(
      ({
        reference,
        classOrActivity,
        subject,
        resource,
        asset, deviceType, thumbnail,
        start,
        finish,
        status, headphones, styluses, awaitingCheck,
        requestedQuantity,
      }) => ({
        reference,
        classOrActivity: publicLabel(classOrActivity),
        subject: publicLabel(subject),
        resource: publicLabel(resource) || 'School equipment',
        requestedQuantity,
        movementState: awaitingCheck ? 'Awaiting check' : status,
        ...((headphones || styluses) && {accessories:[headphones && 'Headphones',styluses && 'Styluses'].filter(Boolean).join(', ')}),
        ...device(deviceType, thumbnail, resource, asset),
        epochStart: epoch(start),
        epochEnd: epoch(finish),
        startTime: time(start),
        endTime: time(finish),
      }),
    ),
  };
}

export async function equipmentRequest(school, app, action, user, body, sessionId) {
  const { email, role } = user;
  const checkAccess = () => {
    if (
      !role ||
      school.suite.role(app, email) !== role ||
      (sessionId && school.lookupSession(sessionId, app)?.email !== email) ||
      (body && body.expectedActor !== email)
    )
      throw new Problem('Access changed.', 403);
  };
  checkAccess();
  await ensureReady(school);
  const db = school.env.EQUIPMENT;
  if (action === 'board' && app === 'starlord' && !body) return board(db);
  if (!((action === 'state' && !body) || (action === 'save' && body)))
    throw new Problem('Unknown operation.', 404);
  if (body && (app === 'starlord' || (app === 'overlord' && role === 'user')))
    throw new Problem('Editing is restricted.', 403);
  if (app === 'starlord' && !email) {
    const { bookings } = await board(db);
    return { user, data: { items: [], bookings, events: [] } };
  }
  if (body?.data?.action === 'deleteItem' && (app !== 'overlord' || role !== 'admin'))
    throw new Problem('Only OVERLORD admins can delete assets.', 403);
  const receipt = body ? await requestReceipt(db,body.data,app+':'+email) : null;
  const owner = app === 'lord' && role === 'user' ? email : null;
  const { revision, data, summary } = await read(db, app, user, owner, body && !receipt?.replay);
  function present(rows) {
    const result = view(decorate(data, rows), user, app);
    const check = receiptCheck(school), now = Date.now();
    for (const b of result.bookings) {
      if (b.notifyV2?.whatsapp && b.notice && school.v2Workspace)
        b.notice.whatsapp = lordStatus(school, b, now, check) || b.notice.whatsapp;
      // The two admin editors need the restriction, not the channel configuration.
      if (role === 'admin' && (app === 'lord' || app === 'overlord') && b.status === 'Booked' && b.notifyV2?.uat)
        b.isolatedTest = true;
      delete b.notifyV2;
      // Unrelated viewers only need the public loan reference.
      if (school.v2Workspace && (app === 'starlord' || (role === 'user' && b.owner !== email)))
        b.id = b.id.slice(0, 8);
    }
    const canUseBookingForm = app === 'lord' || (app === 'overlord' && role === 'admin');
    if (school.v2Workspace && canUseBookingForm && school.sql?.exec)
      result.groupChoices = publishedGroups(school.sql);
    if (school.v2Workspace && ['lord','overlord'].includes(app) && ['admin','power'].includes(role)) {
      const directory = contacts(school.sql);
      const available = new Map();
      for (const person of directory) {
        const key = person.email?.trim().toLowerCase();
        if (/^[^@\s]+@gsps\.edu\.sg$/.test(key))
          available.set(key, available.has(key) ? null : {value:key,label:person.name});
      }
      result.borrowerChoices = [...available.values()].filter(Boolean);
    }
    return result;
  }
  const proofEnabled = app !== 'starlord' && lordRelayReady(school.env);
  checkAccess();
  if (receipt?.replay) {
    const visible = await operationViews(db,present(summary),user,app);
    checkAccess();
    return {revision,proofEnabled,data:visible,replayed:true};
  }
  if (body) {
    if (body.revision !== revision)
      throw new Problem('Another user saved changes. Refresh before retrying.', 409);
    if (!body.data || typeof body.data !== 'object' || Array.isArray(body.data))
      throw new Problem('Invalid equipment action.');
    try {
      if (!closePeriod(body.data,data,user,app,school.env.REIGN_FOLDER_ID) &&
          !operations(body.data,data,user,app) && !declaration(body.data,data,user,app))
        apply(body.data, data, user, app);
      if (['book','editBooking'].includes(body.data.action)) {
        const end = data.events.filter(e=>e.action==='closePeriod').at(-1)?.end;
        if (end && data.bookings.some(b=>data.events.at(-1).bookingIds.includes(b.id)&&b.date<=end))
          throw new Problem('This logging period has closed.');
      }
      receipt?.attach(body.data);
    } catch (err) {
      throw new Problem(err.message);
    }
    const jobs = [];
    const custody = ['collect', 'return'].includes(body.data.action);
    if (custody && school.v2Workspace && school.env.GOOGLE_CLIENT_ID && !proofEnabled)
      throw new Problem('Photo service unavailable. Contact the equipment administrator.',503);
    if (custody && proofEnabled) {
      const booking = data.bookings.find((b) => b.id === body.data.id);
      jobs.push(...(await photoJobs(body.data, booking, data.events.at(-1))));
    } else if (body.data.proofs != null) {
      throw new Problem('Photo requirements changed. Reload before continuing.', 409);
    }
    if (['book','editBooking'].includes(body.data.action)) {
      const ids = new Set(data.events.at(-1).bookingIds);
      const changed = data.bookings.filter(row=>ids.has(row.id));
      if (!changed.length) throw new Problem('No booking changes found.');
      const staff = contacts(school.sql,{includeCes:true});
      for (const booking of changed) {
      if (booking.owner !== email && staff.filter(s=>s.email?.trim().toLowerCase()===booking.owner).length!==1)
        throw new Problem('Choose an active borrower with a unique school account.');
      if (body.data.action==='editBooking') {
        booking.notificationRevision = revision+1;
        delete booking.notifyV2;
      }
      const channels = school.v2Workspace ? bookingChannels(school, booking, email) : {};
      if (school.v2Workspace && /^LORD-UAT-/i.test(booking.notes)) {
        if (!channels.uat) throw new Problem('Test booking is not authorised.', 403);
        if (data.bookings.some((b) => b !== booking && b.notifyV2?.uat === channels.uat))
          throw new Problem('This test booking has already been recorded.', 409);
      }
      if (channels.whatsapp || channels.telegram || channels.uat) booking.notifyV2 = channels;
      // Store the initial outcome with the booking. Do not persist phone numbers,
      // secondary addresses, provider payloads or an actionable cancellation token.
      try {
        const notices = lordNotices({
          booking,
          actor: email,
          whatsappEnabled: channels.whatsapp && String(school.env.LORD_V2_LINKS_READY) === 'true',
          schoolAgreement: channels.whatsapp,
          contacts: channels.uat ? staff.map(({ces,...rest})=>rest) : staff,
        });
        const borrower = notices.find((n) => n.key.includes(':borrower:email'));
        const whatsapp = notices.find((n) => n.channel === 'whatsapp');
        if (proofEnabled) {
          for (const { channel, skipped, to, subject, text } of notices) {
            if (channel === 'email' && !skipped)
              jobs.push({ type: 'mail', booking: booking.id, payload: { to, subject, text, noticeRevision: booking.notificationRevision || 0 } });
          }
        }
        booking.notice = {
          email: borrower?.skipped || (proofEnabled ? 'Queued' : 'Sender not configured'),
          whatsapp: whatsapp?.skipped || 'Queued',
          preview: borrower?.text || '',
        };
      } catch {
        booking.notice = { email: 'Receipt unavailable', whatsapp: 'Contact lookup unavailable' };
      }
    }
    }
    checkAccess();
    const updated = await commit(db, app, revision, body.data, data, jobs, undefined, owner);
    const visible = await operationViews(db,present(updated),user,app);
    checkAccess();
    return { revision: revision + 1, proofEnabled, data: visible };
  }
  const result = {
    user,
    revision,
    googleClientId: school.suite.client,
    proofEnabled,
    data: await operationViews(db,present(summary),user,app),
  };
  if (role === 'admin') {
    if (app === 'overlord') {
      if (school.v2Workspace) {
        result.lordHistory = lordHistory(school);
        result.lordReadiness = lordReadiness(school, summary);
      }
      result.reignFolderId = school.env.REIGN_FOLDER_ID || '';
      result.googlePickerApiKey = school.env.GOOGLE_PICKER_API_KEY || '';
    }
    result.access = school.suite.members.get(app).read();
    result.history = (
      await db
        .prepare(
          `SELECT revision,record FROM equipment_events WHERE module=? ORDER BY revision DESC LIMIT 100`,
        )
        .bind(app)
        .all()
    ).results.map((r) => {
      const event = JSON.parse(r.record);
      return {
        module: app,
        revision: r.revision,
        at: Date.parse(event.at),
        action: event.action,
        actor: event.actor,
      };
    });
  }
  checkAccess();
  return result;
}

export async function adhocRequest(school, body) {
  if (!school.v2Workspace || !lordRelayReady(school.env))
    throw new Problem('Photo evidence is unavailable. Contact the equipment administrator.', 503);
  const contact = handoffInput(body);
  await ensureReady(school);
  const { env } = school;
  const dutyReminders = [env.LORD_WHATSAPP_ENABLED, env.LORD_SCHOOL_AGREEMENT,
    env.LORD_ADHOC_LINKS_READY, env.LORD_V2_LINKS_READY].every(flag => String(flag) === 'true') &&
    env.LORD_UAT_ONLY == null;
  try { return await handoff(env.EQUIPMENT, body, contact, commit, dutyReminders); }
  catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem('Unable to confirm this handoff. Check its status before retrying.', 503);
  }
}
