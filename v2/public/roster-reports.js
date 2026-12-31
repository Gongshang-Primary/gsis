// A retry after an interrupted response must reuse the original operation.
// Never put report content, names or credentials in browser storage.
export function reporter(ctx, api) {
  const pending = new Map();
  let latest = ctx.revision;
  return async (absenceEntry) => {
    const signature = JSON.stringify(absenceEntry);
    let request = pending.get(signature);
    if (!request) {
      const rows = new Map((ctx.data.absenceCalendar || []).map(row=>[row.id,row]));
      request = {
        requestId: crypto.randomUUID(), revision: ctx.revision, expectedActor: ctx.user.email,
        absenceEntry, before: absenceEntry.ids
          ? absenceEntry.ids.map(id => rows.get(id)) : rows.get(absenceEntry.id),
      };
      pending.set(signature, request);
    }
    try {
      let result;
      try {
        result = await api('report',request);
      } catch (e) {
        if (e.status || !navigator.onLine) throw e;
        result = await api('report',request);
      }
      pending.delete(signature);
      if (result.revision >= Math.max(latest,ctx.revision)) {
        latest = result.revision;
        ctx.data.absenceCalendar = result.rows;
        // Never promote a stale full-document draft over a concurrent planner edit.
        if (result.revision === ctx.revision + 1 && result.applied === result.revision)
          ctx.revision = result.revision;
      }
      if (result.warning) ctx.rosterWarning=result.warning;
      ctx.status('Saved · receipt ' + result.applied);
    } catch (e) {
      if (e.status && e.status < 500) pending.delete(signature);
      ctx.status(e.status ? e.message : 'Delivery uncertain. Retry the same report to check its receipt.');
      throw e;
    }
  };
}
