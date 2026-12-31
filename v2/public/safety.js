import { enhanceStaffSelect } from './staff-picker.js';
import { installTableScroll } from './table.js';
import { button, el, modal, alias } from './ui.js';
import { excelButtons } from './excel.js';
import { canDeploy, normal } from './teacher-policy.js';
import { days, dutyTotals, dutyConflicts, safetyField, slotKey, timeRange } from './safety-policy.js';
import { dutyEditor, dutyNotes, roster } from './safety-grid.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const structure = (list) => list.map(({ teachers, ...d }) => d);

export function safety(root, ctx) {
  const id = ctx.plan.id,
    key = 'gsis:safety:' + ctx.user.email + ':' + id;
  let plan = ctx.plan,
    base = plan.safety,
    draft = structuredClone(base),
    busy = false,
    conflict = false,
    editor, scroll;
  const dirty = () => !same(base, draft);
  const hidden = new Set(),
    page = el('div', null, 'safety'),
    bar = el('div', null, 'toolbar'),
    options = el('details'),
    config = el('div', null, 'safety-definitions'),
    viewport = el('div', null, 'safety-scroll'),
    notes = el('div'),
    excel = el('span'),
    status = el('span'),
    title = el('div', null, 'safety-title');
  const discard = button(
    'Discard changes',
    () => {
      if (confirm('Discard unsaved safety duties?')) reset();
    },
    'push',
  );
  const save = button(
    'Save changes',
    async () => {
      busy = true;
      controls();
      try {
        await ctx.mutate('safety', { id, revision: plan.revision, safety: draft });
        if (page.isConnected) {
          reset();
          ctx.status('Safety duties saved');
        } else {
          sessionStorage.removeItem(key);
          ctx.refreshPending();
        }
      } catch (e) {
        ctx.alert(e.message);
      } finally {
        busy = false;
        if (page.isConnected) controls();
      }
    },
    'primary',
  );
  const print = button('Export PDF', () => window.print());
  const compact = button('Compact', () => page.classList.toggle('dense'));
  let columns = [];
  bar.append(
    compact,
    button('Columns', () => {
      const m = modal('Roster columns');
      const checks = new Map();
      for (const name of new Set(columns.map((c) => c.name))) {
        const label = el('label'),
          check = el('input');
        check.type = 'checkbox';
        check.checked = !hidden.has(name);
        label.append(check, ' ' + name);
        m.add(label);
        checks.set(name, check);
      }
      m.submit('Apply', () => {
        if (![...checks.values()].some((c) => c.checked)) throw Error('Keep at least one column.');
        hidden.clear();
        for (const [n, c] of checks) if (!c.checked) hidden.add(n);
        render();
      });
      m.show();
    }),
    excel,
    print,
    status,
    discard,
    save,
  );
  options.append(el('summary', 'Duty names, times and days'), config);
  page.append(bar, options, title, viewport, notes);
  root.append(page);
  const staff = () => plan.teachers.filter(canDeploy).sort((a, b) => a.ttbName.localeCompare(b.ttbName));
  function peer(d, field) {
    return ctx.locks.find(
      (l) =>
        l.planId === id &&
        l.clientId !== ctx.clientId &&
        l.rowId === d.id &&
        (l.field === field || l.field === 'safetyEdit' || field === 'safetyEdit'),
    );
  }
  function remember() {
    try {
      if (dirty()) sessionStorage.setItem(key, JSON.stringify({ base, draft }));
      else sessionStorage.removeItem(key);
    } catch {
      ctx.status('Cannot store this draft on the device');
    }
    ctx.refreshPending(dirty(), 'safety');
  }
  function reset() {
    plan = ctx.plan;
    base = plan.safety;
    draft = structuredClone(base);
    conflict = false;
    ctx.alert();
    remember();
    render();
  }
  function apply(next) {
    draft = next;
    remember();
    render();
  }
  function edit(d) {
    if (d && !ctx.lock(d.id, 'safetyEdit')) return;
    editor = dutyEditor(draft, d, apply, () => {
      if (d) ctx.unlock(d.id, 'safetyEdit');
      editor = null;
    });
  }
  function controls() {
    const issues = dutyConflicts(draft),
      totals = dutyTotals(draft);
    const count = draft.reduce((sum, d) => sum + d.days.length, 0);
    const filled = [...totals.values()].reduce((a, b) => a + b, 0);
    const blocked = busy || !ctx.online || conflict;
    let missing = false;
    for (const entry of page.querySelectorAll('.safety-item')) {
      const select = entry.querySelector('select');
      const locked = peer({ id: select.dataset.id }, select.dataset.field);
      select.disabled = blocked || !!locked;
      entry.classList.toggle('unfilled', !select.value);
      const invalid = issues.has(entry.dataset.slot) || !!select.selectedOptions[0]?.disabled;
      missing ||= !!select.selectedOptions[0]?.disabled;
      select.setAttribute('aria-invalid', String(invalid));
      entry.querySelector('.safety-lock').textContent = locked ? alias(locked.email) + ' is editing' : '';
      select.title = invalid
        ? 'Check overlapping duties or teacher status'
        : select.value
          ? totals.get(select.value) + ' duty periods per week'
          : 'Unfilled';
    }
    for (const b of config.querySelectorAll('button'))
      b.disabled =
        blocked || (b.dataset.id ? !!peer({ id: b.dataset.id }, 'safetyEdit') : draft.length >= 200);
    status.textContent =
      count -
      filled +
      ' of ' +
      count +
      ' unfilled' +
      (issues.size
        ? ' · Resolve overlapping duties before publication'
        : missing
          ? ' · Check teacher status'
          : '');
    status.className = missing || issues.size ? 'error' : 'muted';
    discard.disabled = busy || !dirty();
    save.disabled = blocked || !dirty() || missing;
    print.disabled = missing || conflict;
  }
  function render() {
    const { scrollLeft, scrollTop } = viewport;
    const people = staff(),
      names = new Map(people.map((t) => [t.id, t.ttbName]));
    title.replaceChildren(
      el('strong', 'GONGSHANG PRIMARY SCHOOL'),
      el('div', 'TEACHERS’ DUTY ROSTER · ' + plan.name),
    );
    config.replaceChildren(button('Add duty', () => edit(null)));
    for (const d of draft) {
      const b = button(d.name + ' · ' + timeRange(d) + ' · ' + d.days.map((i) => days[i]).join(' '), () =>
        edit(d),
      );
      b.dataset.id = d.id;
      config.append(b);
    }
    const result = roster(
      draft,
      (item, d, i) => {
        const field = safetyField(i),
          select = el('select');
        select.dataset.id = d.id;
        select.dataset.field = field;
        select.setAttribute('aria-label', days[i] + ' ' + d.name + ' ' + timeRange(d));
        select.add(new Option('Unfilled', ''));
        for (const t of people) select.add(new Option(t.ttbName, t.id));
        if (d.teachers[i] && !names.has(d.teachers[i])) {
          const stale = new Option('Unavailable', d.teachers[i]);
          stale.disabled = true;
          select.add(stale);
        }
        select.value = d.teachers[i] ?? '';
        const paper = el('span', names.get(select.value) ?? '', 'safety-print');
        select.onfocus = (event) => {
          if (event.relatedTarget?.closest?.('[data-staff-search]')) return;
          if (!ctx.lock(d.id, field)) select.blur();
        };
        select.onblur = (event) => {
          if (!event.relatedTarget?.closest?.('[data-staff-search]')) ctx.unlock(d.id, field);
        };
        select.onchange = () => {
          if (peer(d, field) || busy || !ctx.online) {
            select.value = d.teachers[i] ?? '';
            return;
          }
          if (select.value) d.teachers[i] = select.value;
          else delete d.teachers[i];
          paper.textContent = names.get(select.value) ?? '';
          remember();
          controls();
          select.blur();
        };
        item.append(enhanceStaffSelect(select), paper, el('small', '', 'safety-lock'));
      },
      hidden,
    );
    columns = result.columns;
    scroll?.destroy();
    viewport.replaceChildren(result.table);
    scroll = installTableScroll(viewport, result.table);
    viewport.scrollLeft = scrollLeft;
    viewport.scrollTop = scrollTop;
    scroll.refresh();
    notes.replaceChildren(dutyNotes(draft));
    excel.replaceChildren(workbook(names));
    controls();
  }
  function workbook(names) {
    const rows = days.flatMap((day, i) =>
      draft.filter((d) => d.days.includes(i)).map((d) => ({ d, i, day })),
    );
    const cols = [
      ['Day', (r) => r.day],
      ['Category', (r) => r.d.category],
      ['Duty', (r) => r.d.name],
      ['Time', (r) => timeRange(r.d)],
      ['Teacher', (r) => names.get(r.d.teachers[r.i]) ?? ''],
      ['Duty ID', (r) => r.d.id],
    ].map(([label, value]) => ({ label, value }));
    function imported(matrix) {
      const next = structuredClone(draft),
        byId = new Map(next.map((d) => [d.id, d])),
        seen = new Set();
      for (const [day, category, name, time, teacher, dutyId] of matrix) {
        const i = days.indexOf(day),
          d = byId.get(dutyId);
        if (
          !d ||
          !d.days.includes(i) ||
          d.category !== category ||
          d.name !== name ||
          timeRange(d) !== time ||
          seen.has(slotKey(dutyId, i))
        )
          throw Error('Match each scheduled duty and day once.');
        seen.add(slotKey(dutyId, i));
        const staffId = [...names].find(([, n]) => normal(n) === normal(teacher))?.[0];
        if (teacher && !staffId) throw Error('Unknown teacher: ' + teacher);
        if (staffId !== d.teachers[i] && peer(d, safetyField(i))) throw Error('This duty is being edited.');
        if (staffId) d.teachers[i] = staffId;
        else delete d.teachers[i];
      }
      return next;
    }
    return excelButtons({
      name: 'Safety Duties',
      columns: cols,
      rows,
      maxRows: 1000,
      sheet: {
        visibleColumns: () => cols,
        visibleRows: () => rows.filter(({ d }) => !hidden.has(d.category === 'Recess' ? d.name : d.category)),
      },
      hint: 'Edit Teacher in an exported roster. Blank clears that slot.',
      validate: (matrix) => {
        imported(matrix);
        return matrix;
      },
      onImport: (matrix) => {
        if (busy || !ctx.online || conflict) throw Error('Reload the roster before importing.');
        apply(imported(matrix));
      },
    });
  }
  function update() {
    if (busy || plan === ctx.plan) return controls();
    if (
      plan &&
      same(plan.safety, ctx.plan.safety) &&
      same(plan.teachers, ctx.plan.teachers) &&
      plan.name === ctx.plan.name
    ) {
      plan = ctx.plan;
      return controls();
    }
    editor?.close();
    ctx.unlock();
    plan = ctx.plan;
    const current = plan.safety;
    if (!dirty()) return reset();
    if (!same(base, current)) {
      if (!same(structure(current), structure(base)) || !same(structure(base), structure(draft))) {
        conflict = true;
        ctx.alert('Duty definitions changed. Export your draft before discarding and reopening it.');
        return render();
      }
      draft.forEach((d, j) => {
        for (const i of d.days)
          if (d.teachers[i] === base[j].teachers[i]) {
            const value = current[j].teachers[i];
            if (value) d.teachers[i] = value;
            else delete d.teachers[i];
          }
      });
      base = current;
      remember();
    }
    render();
  }
  try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    if (saved && confirm('Restore unsaved safety duties? Cancel discards the draft.')) {
      base = saved.base;
      draft = saved.draft;
      plan = null;
    }
  } catch {
    ctx.status('Could not read the safety draft');
  }
  if (!plan) update();
  else render();
  remember();
  return {
    update,
    dirty,
    destroy() {
      scroll?.destroy();
      editor?.close();
      ctx.unlock();
      page.remove();
    },
  };
}
