import { prepareDrive } from './suite-drive.js';
const scope = 'https://www.googleapis.com/auth/calendar.events';
const endpoint = 'https://www.googleapis.com';
const timezone = 'Asia/Singapore';
let auth;
export function disconnectCalendar() {
  auth = undefined;
}
export function connected(email) {
  return auth?.email === email && auth.until > Date.now();
}
export const prepareCalendar = prepareDrive;
async function request(token, path, params, options = {}) {
  const url = endpoint + path + '?' + new URLSearchParams(params);
  const response = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(20000),
    redirect: 'error',
    credentials: 'omit',
    headers: { ...options.headers, Authorization: 'Bearer ' + token },
  });
  if (!response.ok) {
    if (response.status === 401) disconnectCalendar();
    throw Error(
      response.status === 401
        ? 'Reconnect your Calendar account.'
        : [409, 412].includes(response.status)
          ? 'Google Calendar changed after review. Preview again.'
          : response.status === 429
            ? 'Google Calendar is busy. Wait before reviewing again.'
            : 'Google Calendar returned ' + response.status + '. Verify access, then preview again.',
    );
  }
  return response.status === 204 ? null : response.json();
}
export async function connectCalendar(clientId, email) {
  if (!clientId || !email?.toLowerCase().endsWith('@gsps.edu.sg'))
    throw Error('A configured school account is required.');
  if (connected(email)) return;
  disconnectCalendar();
  if (!globalThis.google?.accounts?.oauth2) await prepareCalendar();
  const result = await new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: 'openid email ' + scope,
      login_hint: email,
      include_granted_scopes: false,
      callback: (r) =>
        r.error || !r.access_token || !r.scope?.split(' ').includes(scope)
          ? reject(Error('Calendar access was not granted.'))
          : resolve(r),
      error_callback: () => reject(Error('Google sign in cancelled. Allow popups and retry.')),
    });
    client.requestAccessToken();
  });
  const profile = await request(result.access_token, '/oauth2/v3/userinfo', {});
  if (profile.email_verified !== true || profile.email?.toLowerCase() !== email.toLowerCase())
    throw Error('Connect the same verified school account used for Calendar.');
  auth = {
    token: result.access_token,
    email,
    until: Date.now() + 1000 * ((Number(result.expires_in) || 3600) - 60),
  };
}
function api(email, id, params, options, subpath = '') {
  if (!connected(email)) throw Error('Connect Google Calendar again.');
  return request(
    auth.token,
    '/calendar/v3/calendars/' + encodeURIComponent(id) + '/events' + subpath,
    params,
    options,
  );
}

export function feed(publication, target, year) {
  if (!publication || !['parent', 'school'].includes(target))
    throw Error('Select a published year and calendar.');
  const parent = target === 'parent';
  return publication.events
    .filter((e) => !parent || e.audience === 'Staff and parents')
    .map((e) => {
      const title = parent ? e.parentText : e.title;
      if (!title?.trim()) throw Error('A published event is missing its display title.');
      const date = (d, time) => ({ dateTime: d + 'T' + time + ':00+08:00', timeZone: timezone });
      return {
        id: 'gsis2' + target[0] + year + e.id.replaceAll('-', '').toLowerCase(),
        summary: !parent && e.tag ? '[' + e.tag + '] ' + title : title,
        ...(parent ? { description: e.parentDetails || '' } : {}),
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
          (target !== 'parent' || (current.description || '') === desired.description) &&
          (current.location || '') === desired.location
            ? 'Unchanged'
            : 'Update';
    } else {
      const existing = remote.find(
        (r) => norm(r.summary) === norm(desired.summary) && stamp(r.start) === stamp(desired.start),
      );
      action = existing ? 'Existing external event' : 'Create';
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
    )
      output.push({ action: unsafe(r) ? 'Protected' : 'Remove', event: r, before: r });
  }
  return output;
}

export async function review(email, calendarId, publication, target, year) {
  const items = [];
  let pageToken, name;
  const seen = new Set();
  do {
    const page = await api(email, calendarId, {
      timeMin: year + '-01-01T00:00:00+08:00',
      timeMax: Number(year) + 1 + '-01-01T00:00:00+08:00',
      maxResults: '500',
      singleEvents: 'true',
      showDeleted: 'false',
      maxAttendees: '1',
      fields:
        'accessRole,summary,nextPageToken,items(id,etag,summary,start,end,location,description,locked,recurringEventId,attendees(self),attendeesOmitted,extendedProperties(private))',
      ...(pageToken ? { pageToken } : {}),
    });
    if (!['owner', 'writer'].includes(page.accessRole))
      throw Error('You need write access to this Google Calendar.');
    if (!Array.isArray(page.items) || page.items.some((r) => !r.id || !r.etag))
      throw Error('Calendar preview incomplete. No events changed.');
    name = page.summary;
    items.push(...page.items);
    pageToken = page.nextPageToken;
    if (items.length > 10000 || seen.has(pageToken) || seen.size > 24)
      throw Error('Calendar preview too large. No events changed.');
    seen.add(pageToken);
  } while (pageToken);
  return { name, rows: reviewChanges(feed(publication, target, year), items, target, year) };
}

export async function sendChange(email, calendarId, change) {
  const { action, event, before } = change;
  const options = { headers: { 'Content-Type': 'application/json' } };
  let path = '';
  if (action === 'Create') {
    options.method = 'POST';
    options.body = JSON.stringify(event);
  } else {
    if (!before || unsafe(before) || !['Update', 'Remove'].includes(action))
      throw Error('Entry protected from sync.');
    options.headers['If-Match'] = before.etag;
    path = '/' + encodeURIComponent(before.id);
    options.method = action === 'Remove' ? 'DELETE' : 'PATCH';
    if (options.method === 'PATCH') {
      const { summary, start, end, location, description } = event;
      options.body = JSON.stringify({ summary, start, end, location, description });
    }
  }
  const saved = await api(email, calendarId, { sendUpdates: 'none' }, options, path);
  if (action !== 'Remove' && saved?.id !== event.id)
    throw Error('Unverified response. Review again before continuing.');
}
