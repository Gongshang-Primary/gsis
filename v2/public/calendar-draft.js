// One unsaved workspace per signed-in editor and browser tab. Only changed years
// are cached. The original revision is retained even across a page refresh.
export function calendarDraft(ctx, storage, notify = () => {}) {
  const key = 'gsis.calendar.draft.1:' + ctx.user.email;
  const writable = ['admin', 'power', 'parent-cal'].includes(ctx.user.role);
  let baseline, revision, timer, warning = '', restoredYear;
  const years = new Set();
  function clear() {
    clearTimeout(timer);
    years.clear();
    baseline = undefined;
    restoredYear = undefined;
    warning = '';
    try { storage().removeItem(key); } catch { warning = 'Could not clear the local draft.'; }
  }
  function persist() {
    clearTimeout(timer);
    if (!baseline) return;
    const pick = (data) => Object.fromEntries([...years].map((y) => [y, data.years?.[y] ?? null]));
    try {
      storage().setItem(key, JSON.stringify({
        role: ctx.user.role, revision, before: pick(baseline), after: pick(ctx.data),
      }));
      warning = '';
    } catch {
      try { storage().removeItem(key); } catch {}
      warning = 'Draft only in memory. Save before leaving this page.';
      notify(warning);
    }
  }
  function restore() {
    const raw = storage().getItem(key);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (!writable || saved.role !== ctx.user.role) return clear();
    const keys = Object.keys(saved.after);
    if (!Number.isSafeInteger(saved.revision) || !keys.length || keys.some((y) =>
      !/^20\d\d$/.test(y) || !Array.isArray(saved.after[y]?.events) ||
      !Array.isArray(saved.after[y]?.terms) || !Array.isArray(saved.after[y]?.lanes)
    )) throw Error('Invalid draft');
    const original = { ...ctx.data.years };
    for (const y of keys) {
      if (saved.before[y] === null) delete original[y];
      else original[y] = saved.before[y];
      years.add(y);
    }
    baseline = { ...ctx.data, years: original };
    revision = saved.revision;
    restoredYear = keys.at(-1);
    ctx.data = { ...ctx.data, years: { ...ctx.data.years, ...saved.after } };
  }
  try { restore(); } catch { warning = 'Local recovery unavailable. Save before leaving this page.'; }
  return {
    get dirty() { return !!baseline; },
    get warning() { return warning; },
    get restoredYear() { return restoredYear; },
    get base() { return baseline ?? ctx.data; },
    get revision() { return baseline ? revision : ctx.revision; },
    get changedYears() { return [...years]; },
    persist, clear,
    stage(year, entry) {
      if (ctx.calendarBusy?.()) throw Error('Wait for the current save to finish.');
      if (!writable) throw Error('Calendar editor access required.');
      if (!baseline) {
        baseline = ctx.data;
        revision = ctx.revision;
      }
      years.add(year);
      ctx.data = { ...ctx.data, years: { ...ctx.data.years, [year]: entry } };
      clearTimeout(timer);
      timer = setTimeout(persist, 160);
    },
  };
}
