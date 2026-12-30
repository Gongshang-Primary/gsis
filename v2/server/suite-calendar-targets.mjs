// These are the two shared Calendar IDs from calendar-backend/Code.gs DEFAULT_SETTINGS.
// The canonical subscription URL is derived from the ID so it cannot point to another calendar.
const original = {
  school: 'c_534c4877626f602ec2729da076e8e86eb50ae681e7fbe689d7ec3a748dd039e1@group.calendar.google.com',
  parent: 'c_bd7f71bd3604db7999a022fd0d544a6528d43322463bfc05fd80e59dd9f7badf@group.calendar.google.com',
};
const validId = /^[a-z0-9._+-]{1,180}@group\.calendar\.google\.com$/;
const ensure = (ok, msg) => {
  if (!ok) throw Error(msg);
};
const equal = (x, y) => JSON.stringify(x) === JSON.stringify(y);
function parse(value) {
  ensure(typeof value === 'string' && value.length <= 1200, 'Enter a shared Google Calendar link or ID.');
  let id = value.trim();
  if (id.startsWith('https://')) {
    const url = new URL(id);
    ensure(
      url.origin === 'https://calendar.google.com' &&
        url.pathname.startsWith('/calendar/') &&
        !url.username &&
        !url.password,
      'Use a Google Calendar subscription link.',
    );
    id = url.searchParams.get('cid') || url.searchParams.get('src') || '';
    if (!id.includes('@')) {
      try {
        id = atob(id.replaceAll('-', '+').replaceAll('_', '/'));
      } catch {
        throw Error('Invalid Google Calendar cid.');
      }
    }
  }
  ensure(validId.test(id.toLowerCase()), 'Use a shared Calendar ID ending in @group.calendar.google.com.');
  return id.toLowerCase();
}
function target(id) {
  const cid = btoa(id).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  return { id, url: 'https://calendar.google.com/calendar/u/0?cid=' + cid };
}
export function targets(data) {
  return {
    school: target(data.targets?.school || original.school),
    parent: target(data.targets?.parent || original.parent),
  };
}
export function syncSummary(data) {
  if (!data.lastSync) return undefined;
  return Object.fromEntries(Object.entries(data.lastSync).map(([target, { year, at, count, completed }]) =>
    [target, { year, at, count, completed }]));
}
export function checkProtected(next, previous, user) {
  for (const key of ['targets', 'sync', 'lastSync', 'usedTargets'])
    ensure(
      !Object.hasOwn(next, key) || equal(next[key],
        key === 'lastSync' && user?.role === 'power' ? syncSummary(previous) : previous[key]),
      'Use Calendar settings to change Google Calendar controls.',
    );
  const lock = previous.sync;
  if (lock?.expires > Date.now())
    ensure(
      equal(next.years?.[lock.year]?.published, previous.years?.[lock.year]?.published),
      'Calendar sync in progress. Wait before publishing.',
    );
}
export function controls(cmd, previous, user) {
  ensure(user.role === 'admin' || (user.role === 'power' && ['start', 'finish'].includes(cmd.action)),
    'Only Calendar administrators can manage Google Calendar settings.');
  const result = structuredClone(previous),
    lock = previous.sync;
  if (cmd.action === 'finish') {
    ensure(
      lock && lock.id === cmd.id && lock.by === user.email,
      'This review has expired. Refresh and preview again.',
    );
    ensure(
      Number.isInteger(cmd.completed) && cmd.completed >= 0 && cmd.completed <= lock.count,
      'Invalid sync count.',
    );
    (result.lastSync ??= {})[lock.target] = {
      year: lock.year,
      at: new Date().toISOString(),
      count: lock.count,
      completed: cmd.completed,
      by: user.email,
    };
    delete result.sync;
    return result;
  }
  ensure(!lock || lock.expires <= Date.now(), 'Another sync is in progress. Refresh in two minutes.');
  const configured = targets(previous);
  if (cmd.action === 'settings') {
    const school = parse(cmd.school),
      parent = parse(cmd.parent);
    ensure(school !== parent, 'Use separate calendars for school and parents.');
    ensure(
      school !== original.parent &&
        parent !== original.school &&
        school !== configured.parent.id &&
        parent !== configured.school.id,
      'School and parent calendars cannot be swapped.',
    );
    for (const [key, id] of Object.entries({ school, parent }))
      ensure(
        !previous.usedTargets?.[key] || configured[key].id === id,
        'Reconcile existing Google Calendar links before changing a used target.',
      );
    result.targets = { school, parent };
    return result;
  }
  const { target, year, count } = cmd;
  ensure(
    cmd.action === 'start' &&
      ['school', 'parent'].includes(target) &&
      configured[target].id === cmd.calendarId,
    'Review the selected Calendar target again.',
  );
  ensure(
    /^20\d\d$/.test(year) && previous.years?.[year]?.published,
    'Publish the selected calendar year first.',
  );
  ensure(Number.isInteger(count) && count > 0 && count <= 50, 'Review up to 50 changes per batch.');
  result.sync = {
    id: crypto.randomUUID(),
    target,
    year,
    count,
    by: user.email,
    expires: Date.now() + 120000,
  };
  (result.usedTargets ??= {})[target] = true;
  return result;
}
