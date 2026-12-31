import { feed, plannedChanges as selected } from '../public/suite-calendar-google.js';
import { Problem } from './classes.mjs';
import { targets } from './suite-calendar-targets.mjs';
import { calendarAccess, helperReview, helperSend, exchangeHelper } from './calendar-google.mjs';

const key = 'calendar-helper-grant-v1';
const changed = 'The reviewed calendar changed. Refresh and review again.';
const assert = (ok, message, status = 400) => {
  if (!ok) throw new Problem(message, status);
};
export function helperClientId(env) {
  return env.CALENDAR_CLIENT_ID?.trim() || env.GOOGLE_CLIENT_ID;
}
function config(school) {
  const { CALENDAR_CLIENT_SECRET, CALENDAR_HELPER_EMAIL } = school.env;
  return { CALENDAR_CLIENT_ID: helperClientId(school.env), CALENDAR_CLIENT_SECRET, CALENDAR_HELPER_EMAIL };
}
export function setupAllowed(env, user) {
  return !!helperClientId(env) && !!env.CALENDAR_CLIENT_SECRET && /^[^@\s]+@gsps\.edu\.sg$/.test(env.CALENDAR_HELPER_EMAIL)
    && user.email === env.CALENDAR_HELPER_EMAIL;
}
const safeRow = (item) => {
  if (!item) return undefined;
  const { summary, location, start, end } = item;
  return { summary, location, start, end };
};
function visible({ action, before, event }, target) {
  const row = { action, before: safeRow(before), event: safeRow(event) };
  // Only reveal current school descriptions for managed entries where
  // the publication explicitly controls the text. Legacy Google text stays private.
  const includeDescription = action !== 'Protected' &&
    (target === 'parent' || (action !== 'Remove' && event?.description !== undefined));
  if (includeDescription && row.event && action !== 'Remove') row.event.description = event.description;
  if (includeDescription && row.before && ['Update','Unchanged','Remove'].includes(action))
    row.before.description = before.description;
  return row;
}
const proof = rows => JSON.stringify(rows.map(r=>[r.action,r.event.id,r.before?.etag]));
function read(school) {
  const [doc] = school.sql.exec("SELECT revision,data FROM suite_documents WHERE module='calendar'");
  assert(doc, 'Publish the selected year first.');
  return { revision: doc.revision, data: JSON.parse(doc.data) };
}
function record(school, user, command) {
  const saved = school.ctx.storage.transactionSync(() => {
    const { revision } = read(school);
    return school.suite.run('calendar', 'save', user, {
      revision, expectedActor:user.email, data:{calendarControl:command},
    });
  });
  school.calendarChanged(saved.revision);
  // The Power User response intentionally omits the private lock.
  if (command.action === 'start') return read(school).data.sync;
}

export async function calendarHelper(school, identity, request, body) {
  const { user, sessionId } = identity;
  const env = config(school);
  const verify = () => {
    assert(user.email && user.email === body.expectedActor &&
      sessionId && school.lookupSession(sessionId,'calendar')?.email === user.email,
      'Sign in to Calendar again.', 401);
    if (body.operation !== 'connect') assert(['admin', 'power'].includes(user.role) &&
      school.suite.role('calendar',user.email) === user.role, 'Calendar editor access required.', 403);
  };
  verify();
  if (body.operation === 'connect') {
    const origin = new URL(request.url).origin;
    assert(setupAllowed(school.env,user) && request.headers.get('Origin') === origin &&
      request.headers.get('X-Requested-With') === 'XMLHttpRequest' && origin.startsWith('https://'),
      'Only the configured Helper account can connect.',403);
    assert(typeof body.code === 'string' && body.code.length > 0 && body.code.length < 4096,'Request a new Google code.');
    const token = await exchangeHelper(env,body.code,origin);
    verify();
    await school.ctx.storage.put(key,{email:user.email,client:env.CALENDAR_CLIENT_ID,token});
    school.helperReviews?.clear();
    return {connected:true};
  }
  const {operation,year,target,revision,reviewId,remove} = body;
  assert(['preview','apply','configuration','access','reconcile'].includes(operation) && ['school','parent'].includes(target)
    && typeof year === 'string' && /^20\d\d$/.test(year),'Choose a published year and destination.');
  const grant = await school.ctx.storage.get(key);
  verify();
  const current = read(school);
  assert(current.revision === revision,changed,409);
  const publication = current.data.years?.[year]?.published;
  const destinations = targets(current.data);
  const calendarId = destinations[target].id;
  const allowed = school.env[target === 'school' ? 'CALENDAR_SCHOOL_ID' : 'CALENDAR_PARENT_ID']
    || targets({})[target].id;
  const connected = !!(grant?.token && env.CALENDAR_CLIENT_ID && env.CALENDAR_CLIENT_SECRET &&
    env.CALENDAR_HELPER_EMAIL && grant.email === env.CALENDAR_HELPER_EMAIL && grant.client === env.CALENDAR_CLIENT_ID);
  const configured = calendarId === allowed && destinations.school.id !== destinations.parent.id;
  if (operation === 'configuration') {
    const lock = current.data.sync;
    const last = current.data.lastSync?.[target];
    let integrity = 'Unpublished';
    if (publication) {
      try {
        const events = feed(publication, target, year);
        const ids = new Set(events.map(event => event.id));
        integrity = events.length === ids.size ? events.length + ' distinct published events' : 'Duplicate event IDs. Check the publication.';
      } catch {
        integrity = 'Invalid publication. Check event names, dates and IDs.';
      }
    }
    return {
      connected, configured, integrity,
      sync: !lock ? 'No active sync' : lock.expires > Date.now() ? 'Sync in progress' :
        'Expired sync. Run reconciliation before retrying.',
      receipt: last ? { year:last.year, completed:last.completed, count:last.count, at:last.at } : null,
    };
  }
  assert(connected, 'Connect the school Helper account before syncing.');
  env.CALENDAR_REFRESH_TOKEN = grant.token;
  assert(configured, 'Helper is not configured for this destination.', 403);
  if (operation === 'access') {
    const role = await calendarAccess(env, calendarId);
    verify();
    assert(read(school).revision === revision, changed,409);
    return { role };
  }
  assert(publication,'Publish the selected year first.');
  if (operation === 'reconcile') {
    const { rows } = await helperReview(env, publication, target, year, calendarId);
    verify();
    assert(read(school).revision === revision, changed,409);
    const counts = {};
    for (const {action} of rows) counts[action] = (counts[action] || 0) + 1;
    return { counts };
  }
  const reviews = school.helperReviews ??= new Map();
  const saved = reviews.get(sessionId);
  if (operation === 'apply') {
    assert(typeof remove === 'boolean' && saved && saved.id === reviewId && saved.expires > Date.now()
      && saved.target === target && saved.year === year && saved.revision === revision,changed,409);
    reviews.delete(sessionId);
  }
  // Rebuild from published records and Google, never from browser supplied event data.
  const {name, rows} = await helperReview(env,publication,target,year,calendarId);
  verify();
  assert(read(school).revision === revision, changed,409);
  rows.sort((a,b)=>Number(a.action === 'Unchanged') - Number(b.action === 'Unchanged'));
  if (operation === 'preview') {
    const id = crypto.randomUUID();
    for (const [k,r] of reviews) if (r.expires <= Date.now()) reviews.delete(k);
    reviews.set(sessionId,{id,year,target,revision,expires:Date.now()+300000,
      normal:proof(selected(rows,false)),withRemoval:proof(selected(rows,true)),
      individual:rows.map(row => proof([row]))});
    return {name,reviewId:id,rows:rows.map(r=>visible(r,target))};
  }
  // Recheck the one reviewed event, including its original ETag. Never fall back
  // to a full batch when the selection is invalid or the review has changed.
  const single = Object.hasOwn(body, 'only');
  const index = body.only;
  if (single) assert(Number.isInteger(index) && index >= 0 && index < rows.length, changed, 409);
  const items = selected(single ? [rows[index]] : rows, remove);
  const expected = single ? saved.individual?.[index] : remove ? saved.withRemoval : saved.normal;
  assert(items.length && saved.expires > Date.now() && proof(items) === expected, changed, 409);
  const count = items.length;
  const lock = record(school,user,{action:'start',calendarId,year,target,count});
  let completed = 0, error;
  try {
    for (const item of items) {
      verify();
      assert(Date.now()+22000 < lock.expires,'Time limit reached. Review again.');
      await helperSend(env,calendarId,item);
      completed++;
      if (completed < count) await new Promise(resolve=>setTimeout(resolve,500));
    }
  } catch (e) {
    error = e instanceof Problem ? e.message : 'Google did not confirm the change. Review again.';
  } finally {
    record(school,user,{action:'finish',id:lock.id,completed});
  }
  return {completed,count,error};
}
