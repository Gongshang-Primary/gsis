import { calendarDraft } from './calendar-draft.js';
// Rebase event fields and daily notes. Publication, Google sync and year setup
// require the exact reviewed revision. The server validates every retry.
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const index = (rows) => new Map(rows.map((r) => [r.id, r]));
function conflict(field) {
  throw Error(
    field + ' changed in another session. Your local edits are retained. Review them before discarding.',
  );
}
// The absence of an optional field is a valid edit (for example, clearing a tag).
function mergeFields(before, draft, latest, title) {
  for (const key of new Set([...Object.keys(before), ...Object.keys(draft)])) {
    const value = draft[key];
    if (same(before[key], value) || (before[key] === undefined && value === '')) continue;
    if (!same(latest[key], before[key]) && !same(latest[key], value)) conflict(title + ' (' + key + ')');
    if (value === undefined) delete latest[key];
    else latest[key] = value;
  }
}

function settings({ events, dayNotes, ...rest }) {
  return rest;
}

export function mergeEvents(base, edited, fresh) {
  if (!edited.years || !same(Object.keys(base.years || {}), Object.keys(edited.years))) return null;
  const result = structuredClone(fresh);
  let changed = false;
  for (const [year, entry] of Object.entries(edited.years)) {
    const old = base.years[year],
      target = result.years?.[year];
    if (!target || !same(settings(entry), settings(old))) return null;
    if (!same(old.dayNotes, entry.dayNotes)) {
      changed = true;
      const notes = target.dayNotes ?? {};
      mergeFields(old.dayNotes ?? {}, entry.dayNotes ?? {}, notes, 'Day note');
      if (Object.keys(notes).length) target.dayNotes = notes;
      else delete target.dayNotes;
    }
    const before = index(old.events),
      mine = index(entry.events),
      theirs = index(target.events);
    // A changed series must be reviewed as a unit if a colleague also edited it.
    const touched = new Set();
    for (const [id, row] of before)
      if (row.seriesId && !same(row, mine.get(id))) touched.add(row.seriesId);
    for (const [id, row] of mine)
      if (row.seriesId && !same(row, before.get(id))) touched.add(row.seriesId);
    if (touched.size) {
      const series = (rows) => rows.filter((r) => touched.has(r.seriesId));
      if (!same(series(old.events), series(target.events))) conflict('Recurring events');
    }
    for (const [id, row] of before) {
      const draft = mine.get(id),
        latest = theirs.get(id);
      if (same(draft, row)) continue;
      changed = true;
      if (!draft) {
        if (latest && !same(row, latest)) conflict(row.title);
        theirs.delete(id);
        continue;
      }
      if (!latest) conflict(row.title);
      mergeFields(row, draft, latest, row.title);
    }
    for (const [id, row] of mine) {
      if (before.has(id)) continue;
      if (theirs.has(id)) conflict(row.title);
      changed = true;
      theirs.set(id, row);
    }
    target.events = [...theirs.values()];
  }
  return changed ? result : null;
}

export function liveCalendar(ctx, api, redraw) {
  let socket,
    retry,
    pending = 0,
    saving = false,
    reading = false,
    backoff = 1000;
  const draft = ctx.calendarDraft = calendarDraft(ctx, () => sessionStorage, ctx.status);
  ctx.calendarBusy = () => saving;
  const protect = (event) => {
    if (!draft.dirty) return;
    draft.persist();
    if (draft.warning) {
      event.preventDefault();
      event.returnValue = '';
    }
  };
  window.addEventListener('beforeunload', protect);
  window.addEventListener('pagehide', draft.persist);
  const busy = () =>
    draft.dirty ||
    saving ||
    document.hidden ||
    document.querySelector('dialog[open]') ||
    document.activeElement?.matches('input, textarea, select, [contenteditable=true]');
  function verify(state) {
    if (state.user.email !== ctx.user.email || state.user.role !== ctx.user.role)
      throw Object.assign(Error('Your Calendar access changed. Reload before editing.'), {status:403});
    return state;
  }
  function installState(state) {
    ctx.data = state.data;
    ctx.revision = state.revision;
    ctx.venues = state.venues || [];
  }
  async function refresh() {
    if (pending <= ctx.revision || reading || busy()) return;
    const requested = pending;
    reading = true;
    try {
      const latest = verify(await api('state'));
      if (latest.revision > ctx.revision && !busy()) {
        installState(latest);
        redraw();
        ctx.status('Calendar updated');
      }
    } catch (e) {
      ctx.status(e.message);
      setTimeout(refresh, 10000);
    } finally {
      reading = false;
      // A second save can arrive while the first state response is in flight.
      if (pending > requested && pending > ctx.revision) refresh();
    }
  }
  function connect() {
    if (socket && socket.readyState < 2) return;
    const url = new URL('./api/live', location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    socket = new WebSocket(url);
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.type === 'signedOut') {
        draft.clear();
        return location.replace('/v2/');
      }
      if (message.type !== 'calendar') return;
      backoff = 1000;
      pending = Math.max(pending, message.revision);
      if (pending > ctx.revision && busy() && !saving)
        ctx.status(draft.dirty
          ? 'Another editor saved changes. Save will check for conflicts.'
          : 'New calendar changes will appear when you finish editing.');
      refresh();
    };
    socket.onclose = () => {
      clearTimeout(retry);
      retry = setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, 30000);
    };
  }
  document.addEventListener('close', refresh, true);
  document.addEventListener('focusout', () => queueMicrotask(refresh));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      connect();
      refresh();
    }
  });
  connect();
  ctx.helperSync = async (body) => {
    if (draft.dirty || saving || pending > ctx.revision) {
      const message = pending > ctx.revision
        ? 'Another editor saved changes. Close this preview and review again.'
        : 'Finish saving local changes first.';
      throw Object.assign(Error(message), {notSent:true});
    }
    saving = true;
    try {
      const result = await api('helper', { ...body, expectedActor: ctx.user.email, revision: ctx.revision });
      if (body.operation === 'apply') {
        // The batch receipt and the subsequent Calendar refresh are separate outcomes.
        let state;
        try {
          state = verify(await api('state'));
        } catch (error) {
          // Do not repeat event details or the provider error after losing access.
          if (error.status === 401 || error.status === 403)
            return {count:result?.count, completed:result?.completed, accessChanged:true};
          return { ...result, refreshFailed:true };
        }
        if (!draft.dirty && state.revision >= ctx.revision) {
          installState(state);
        }
      }
      return result;
    } finally {
      saving = false;
      refresh();
    }
  };
  ctx.discardCalendar = async () => {
    if (saving) throw Error('Wait for the current save to finish.');
    saving = true;
    try {
      const latest = verify(await api('state'));
      installState(latest);
      draft.clear();
      redraw();
      ctx.status('Local changes discarded.');
    } finally {
      saving = false;
      refresh();
    }
  };
  return async (data) => {
    const committing = draft.dirty && data === ctx.data;
    if (draft.dirty && !committing) throw Error('Save or discard local changes first.');
    if (saving) throw Error('Wait for the current save to finish.');
    const save = (revision, data) => api('save', { expectedActor: ctx.user.email, revision, data });
    saving = true;
    try {
      let result;
      try {
        result = await save(draft.revision, data);
      } catch (e) {
        if (e.status !== 409) throw e;
        const latest = verify(await api('state'));
        pending = Math.max(pending, latest.revision);
        const merged = mergeEvents(draft.base, data, latest.data);
        if (!merged) throw e;
        result = await save(latest.revision, merged);
      }
      if (committing) draft.clear();
      ctx.data = result.data;
      ctx.revision = result.revision;
      ctx.status('Saved');
    } catch (e) {
      ctx.status(e.message);
      throw e;
    } finally {
      saving = false;
      refresh();
    }
  };
}
