import { Problem } from './classes.mjs';
import { feed, reviewChanges } from '../public/suite-calendar-google.js';

const google = 'https://www.googleapis.com';
const calendarScope = google + '/auth/calendar.events';
const reconnect = 'Reconnect the configured Helper account and grant Calendar event access.';
const unconfirmed = 'Google did not confirm the request. Review again before retrying.';
const tokens = new WeakMap();

async function request(url, options, authorising = false) {
  try {
    const response = await fetch(url, {
      ...options,
      signal: AbortSignal.timeout(20000),
      redirect: 'manual',
      credentials: 'omit',
    });
    if (response.status >= 300 && response.status < 400) throw new Problem(unconfirmed, 502);
    if (response.status === 429) throw new Problem('Google is busy. Wait and review again.', 429);
    if (!response.ok) {
      if (authorising || response.status === 401) throw new Problem(reconnect, 403);
      if ([409, 412].includes(response.status))
        throw new Problem('Google Calendar changed after review. Preview again.', 409);
      if ([403, 404].includes(response.status))
        throw new Problem('Check the Calendar API and Helper write access to this calendar.', 403);
      throw new Problem(unconfirmed, 502);
    }
    if (response.status === 204) return null;
    return await response.json();
  } catch (error) {
    // Never surface Google payloads, credentials, event contents or transport error URLs.
    if (error instanceof Problem) throw error;
    throw new Problem(unconfirmed, 502);
  }
}

async function authorize(env, grant) {
  const { CALENDAR_CLIENT_ID: client_id, CALENDAR_CLIENT_SECRET: client_secret, CALENDAR_HELPER_EMAIL: email } = env;
  if (!client_id || !client_secret || !email) throw new Problem('Configure the Calendar Helper account first.');
  const result = await request('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id, client_secret, ...grant }).toString(),
  }, true);
  const scopes = new Set(String(result?.scope || '').split(/\s+/).map(s =>
    s === google + '/auth/userinfo.email' ? 'email' : s,
  ));
  if (!result?.access_token || scopes.size !== 3 || !['openid', 'email', calendarScope].every(s => scopes.has(s)))
    throw new Problem(reconnect, 403);
  const profile = await request(google + '/oauth2/v3/userinfo', {
    headers: { Authorization: 'Bearer ' + result.access_token },
  }, true);
  if (profile?.email_verified !== true || profile.email?.toLowerCase() !== email.toLowerCase())
    throw new Problem('Connect using the verified Helper account only.', 403);
  return result;
}

export async function exchangeHelper(env, code, origin) {
  if (!code || !URL.canParse(origin) || !origin.startsWith('https://') || new URL(origin).origin !== origin)
    throw new Problem('Request a new Helper connection from the school site.');
  const result = await authorize(env, { grant_type: 'authorization_code', code, redirect_uri: origin });
  if (!result.refresh_token) throw new Problem('Google did not grant offline access. Renew Helper consent.');
  tokens.delete(env);
  return result.refresh_token;
}

async function accessToken(env) {
  const refresh = env.CALENDAR_REFRESH_TOKEN;
  if (!refresh) throw new Problem(reconnect, 403);
  const cached = tokens.get(env);
  if (cached && cached.until > Date.now() && cached.refresh === refresh &&
      cached.email === env.CALENDAR_HELPER_EMAIL && cached.client === env.CALENDAR_CLIENT_ID &&
      cached.secret === env.CALENDAR_CLIENT_SECRET) return cached.token;
  tokens.delete(env);
  const result = await authorize(env, { grant_type: 'refresh_token', refresh_token: refresh });
  tokens.set(env, {
    token: result.access_token, refresh, email: env.CALENDAR_HELPER_EMAIL,
    client: env.CALENDAR_CLIENT_ID, secret: env.CALENDAR_CLIENT_SECRET,
    until: Date.now() + 1000 * (Math.min(Number(result.expires_in), 3600) - 60),
  });
  return result.access_token;
}

async function api(env, id, params, options = {}, path = '') {
  const token = await accessToken(env);
  const url = google + '/calendar/v3/calendars/' + encodeURIComponent(id) + '/events' + path;
  try {
    return await request(url + '?' + new URLSearchParams(params), {
      ...options, headers: { ...options.headers, Authorization: 'Bearer ' + token },
    });
  } catch (error) {
    tokens.delete(env);
    throw error;
  }
}

export async function helperReview(env, publication, target, year, calendarId) {
  const items = [];
  let pageToken, name;
  const seen = new Set();
  do {
    const page = await api(env, calendarId, {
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
    if (!['owner', 'writer'].includes(page?.accessRole))
      throw new Problem('Grant Helper write access to this calendar.', 403);
    if (!Array.isArray(page.items) || page.items.some(r => !r?.id || !r.etag))
      throw new Problem('Calendar preview incomplete. No events changed.');
    name = page.summary;
    items.push(...page.items);
    pageToken = page.nextPageToken;
    if (items.length > 10000 || seen.has(pageToken) || seen.size > 24)
      throw new Problem('Calendar preview too large. No events changed.');
    seen.add(pageToken);
  } while (pageToken);
  try {
    return { name, rows: reviewChanges(feed(publication, target, year), items, target, year) };
  } catch {
    throw new Problem('Check published events and review the calendar again.');
  }
}

export async function helperSend(env, calendarId, { action, event, before }) {
  const options = { headers: { 'Content-Type': 'application/json' } };
  const meta = event?.extendedProperties?.private;
  const source = /^gsis-v2-(parent|school)-(20\d\d)$/.exec(meta?.gsisSource);
  const protectedEntry = 'Entry protected from sync.';
  if (!source || !meta.gsisKey || event.id !== 'gsis2' + source[1][0] + source[2] + meta.gsisKey.replaceAll('-', '').toLowerCase())
    throw new Problem(protectedEntry);
  let path = '';
  if (action === 'Create' && !before) {
    options.method = 'POST';
    options.body = JSON.stringify(event);
  } else {
    // Reuse the preview's ownership, recurrence, lock, attendee and etag checks.
    if (!before || before.id !== event.id || !['Update', 'Remove'].includes(action) ||
        reviewChanges(action === 'Remove' ? [] : [event], [before], source[1], source[2])[0]?.action !== action)
      throw new Problem(protectedEntry);
    options.headers['If-Match'] = before.etag;
    path = '/' + encodeURIComponent(before.id);
    options.method = action === 'Remove' ? 'DELETE' : 'PATCH';
    if (options.method === 'PATCH') {
      const { summary, start, end, location, description } = event;
      options.body = JSON.stringify({ summary, start, end, location, description });
    }
  }
  const saved = await api(env, calendarId, { sendUpdates: 'none' }, options, path);
  if (action === 'Remove' ? saved !== null : saved?.id !== event.id) throw new Problem(unconfirmed, 502);
}

// Ask for the role alone. No event bodies or names are needed for this probe.
export async function calendarAccess(env, id) {
  const result = await api(env, id, { maxResults: '1', fields: 'accessRole' });
  if (!['reader', 'writer', 'owner', 'freeBusyReader'].includes(result?.accessRole))
    throw new Problem('Google did not confirm calendar access.', 502);
  return result.accessRole;
}
