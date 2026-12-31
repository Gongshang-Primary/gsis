import { groupImport } from './tg-import.js';
import { groupDialog, tgSummary } from './tg.js';
import { el, button, alias, formClassLabel } from './ui.js';
import { sheet } from './table.js';
import { excelButtons } from './excel.js';
import { classRows, rowName, duplicateFT, allowed, ftSubject, palSubject, manualPal, canOverridePal, overridesPal, setPalOverride } from './ip-policy.js';
import { canDeploy, normal } from './teacher-policy.js';
import { colors } from './layout.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export function savedRows(plan) {
  const saved = plan.ip?.rows ?? [];
  const named = classRows(plan).map((r) => saved.find((x) => x.id === r.id) ?? r);
  const result = [];
  const pending = new Set(saved.filter((r) => !r.classId));
  for (const c of named) {
    result.push(c);
    for (const tg of pending)
      if (
        tg.classKeys?.[0] === c.id ||
        (!tg.levels && tg.level === c.level && tg.classIds[0] === c.classId)
      ) {
        result.push(tg);
        pending.delete(tg);
      }
  }
  result.push(...pending);
  const groups = new Map();
  for (const row of result) {
    const k = row.venueId || row.id;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(row);
  }
  return [...groups.values()].flat();
}
export function ip(root, ctx) {
  let plan = ctx.plan,
    base = savedRows(plan),
    rows = structuredClone(base),
    split = false,
    busy = false,
    table,
    picker,
    records,
    dialog;
  const key = 'gsis:ip:' + ctx.user.email + ':' + plan.id;
  const dirty = () => !same(base, rows);
  const title = (r) => rowName(plan, r);
  const staff = () => plan.teachers.filter(canDeploy).sort((a, b) => a.ttbName.localeCompare(b.ttbName));
  const teacher = (id) => plan.teachers.find((t) => t.id === id)?.ttbName ?? 'Unavailable';
  const unit = (r) => plan.venues.find((v) => v.id === r.venueId)?.unit ?? '';
  const admin = ctx.user.role === 'admin';
  const canEditPal = () => admin || ctx.state?.palAccess?.[plan.id]?.canEdit === true;
  const toolbar = el('div', null, 'toolbar'),
    grid = el('div', null, 'ip-grid'),
    excel = el('div', null, 'buttons');
  const discard = button('Discard changes', reset),
    save = button('Save changes', submit, 'primary'),
    errors = button('', () => table.reveal(errors.row, errors.field), 'danger');
  const repair = button(
    'Review changes',
    () => {
      const { issues, clean } = review();
      if (confirm(issues.join('\n') + '\nRemove these unavailable entries from this draft?')) {
        rows = clean;
        remember();
        render();
      }
    },
    'danger',
  );
  function review() {
    const issues = [],
      clean = structuredClone(rows);
    const subjects = new Map(plan.subjects.map((s) => [s.id, s]));
    const eligible = new Set(plan.teachers.filter(canDeploy).map((t) => t.id));
    for (const r of clean) {
      if (r.venueId && !unit(r)) {
        issues.push(title(r) + ' · venue removed');
        r.venueId = '';
      }
      for (const key of r.palOverrides ?? []) {
        const subject = subjects.get(key);
        if (subject && canOverridePal(r, subject) && allowed(plan, r, subject)) continue;
        issues.push(title(r) + ' · PAL override unavailable');
        setPalOverride(r, key, false);
      }
      for (const [key, ids] of Object.entries(r.teachers)) {
        const subject = subjects.get(key);
        const keep = subject && allowed(plan, r, subject) ? ids.filter((id) => eligible.has(id)) : [];
        if (keep.length === ids.length) continue;
        issues.push(
          title(r) +
            ' · ' +
            (subject?.short || 'removed subject') +
            ' · ' +
            ids
              .filter((id) => !keep.includes(id))
              .map(teacher)
              .join(', '),
        );
        if (keep.length) r.teachers[key] = keep;
        else delete r.teachers[key];
      }
    }
    return { issues, clean };
  }
  const edit = button('Edit venues', () => {
    split = true;
    render();
  });
  const addGroup = button('Add TG', () => details(null, true), 'primary');
  const importTG = button('Import TGs', () => {
    close();
    const snapshot = plan;
    const check = () => {
      if (!toolbar.isConnected || ctx.user.role !== 'admin' || busy || !ctx.online ||
          ctx.plan !== snapshot || !same(base, savedRows(ctx.plan)))
        throw Error('Reload the latest Plan before importing.');
      const groups = (list) => list.filter((r) => !r.classId);
      if (!same(groups(base), groups(rows))) throw Error('Save or discard pending TG edits first.');
      if (groups(rows).some((r) => ['name', 'venueId', ...plan.subjects.map((s) => s.id)].some((k) => peer(r, k))))
        throw Error('Another editor is working on teaching groups. Try again later.');
    };
    try {
      check();
      dialog = groupImport(plan, rows, (next) => {
        check();
        rows = next;
        split = true;
        remember();
        render();
      });
    } catch (error) {
      ctx.alert(error.message);
    }
  });
  toolbar.append(
    addGroup,
    ...(admin ? [importTG] : []),
    edit,
    button('Compact', () => table.compact()),
    button('Columns', (e) => table.columnsMenu(e.currentTarget)),
    excel,
    el('span', null, 'push'),
    repair,
    errors,
    discard,
    save,
  );
  root.append(toolbar, grid);
  function remember() {
    try {
      if (dirty()) sessionStorage.setItem(key, JSON.stringify({ base, rows }));
      else sessionStorage.removeItem(key);
    } catch {
      ctx.status('Keep this tab open to retain your draft');
    }
    ctx.refreshPending(dirty(), 'ip');
  }
  const peer = (row, field) =>
    ctx.locks.find(
      (l) => l.planId === plan.id && l.rowId === row.id && l.field === field && l.clientId !== ctx.clientId,
    );
  function controls() {
    const invalid = duplicateFT(rows, plan.subjects);
    const stale = !same(base, savedRows(ctx.plan));
    const paused = busy || !ctx.online || stale;
    if (stale)
      ctx.alert(
        'IP changed elsewhere. Your draft remains visible. Discard changes to reload the saved rows.',
      );
    grid.inert = paused;
    discard.disabled = busy || !dirty();
    repair.hidden = !review().issues.length;
    repair.disabled = paused;
    const blocked = !canEditPal() && manualPal(plan, base) !== manualPal(plan, rows);
    if (blocked) ctx.alert('Your draft includes a restricted PAL change. Undo it or ask an Admin for PAL access.');
    save.disabled = blocked || paused || !dirty() || !!invalid.size || !repair.hidden;
    errors.hidden = !invalid.size;
    errors.textContent = invalid.size + ' FT conflicts';
    errors.row = [...invalid][0];
    errors.field = plan.subjects.find(ftSubject)?.id;
    edit.disabled = split || paused;
    addGroup.disabled = importTG.disabled = paused;
    for (const [row, tr] of records) {
      for (const s of plan.subjects.filter(ftSubject)) {
        const cell = tr.querySelector('[data-field="' + s.id + '"]');
        cell.setAttribute('aria-invalid', String(invalid.has(row.id)));
      }
    }
    for (const node of grid.querySelectorAll('[data-editor]')) {
      const td = node.closest('td'),
        lock = peer({ id: td.dataset.row }, node.dataset.editor);
      if (node.inert !== !!lock) node.inert = !!lock;
      if (lock) {
        const message = alias(lock.email) + ' is editing';
        if (node.dataset.lock !== message) node.dataset.lock = message;
      } else if (node.dataset.lock) delete node.dataset.lock;
    }
  }
  function close() {
    picker?.remove();
    picker = null;
    ctx.unlock();
  }
  function reset() {
    plan = ctx.plan;
    base = savedRows(plan);
    rows = structuredClone(base);
    split = false;
    ctx.alert();
    remember();
    render();
  }
  // Keep the current sheet only when the saved rows, order and rendering inputs match.
  // A sorted or filtered sheet must reapply its view after a teacher changes.
  function acceptSave() {
    const next = ctx.plan;
    const inputs = ['id', 'classes', 'subjects', 'types', 'loads', 'teachers', 'venues', 'exclusions', 'palFormTeachers'];
    const confirmed = savedRows(next);
    if (split || grid.querySelector('th.sheet-filtered, th[aria-sort]') ||
        !same(rows, confirmed) || inputs.some((key) => !same(plan[key], next[key]))) {
      reset();
      return;
    }
    plan = next;
    base = confirmed;
    ctx.alert();
    remember();
  }
  async function submit() {
    close();
    busy = true;
    controls();
    const submitted = JSON.stringify({ base, rows });
    try {
      await ctx.mutate('ip', { id: plan.id, revision: plan.revision, rows });
      if (toolbar.isConnected) {
        acceptSave();
        ctx.status('IP saved');
      } else {
        if (sessionStorage.getItem(key) === submitted) sessionStorage.removeItem(key);
        ctx.refreshPending();
      }
    } catch (e) {
      ctx.alert(e.message);
    } finally {
      busy = false;
      update();
    }
  }
  function venues(displayed, map) {
    records = map;
    const levels = new Map();
    const formCounts = new Map();
    // Each picker needs its own selection, but the catalogue is the same for this render.
    const options = el('select');
    options.add(new Option('', ''));
    for (const v of plan.venues) {
      if (!v.unit) continue;
      const description = v.name.trim() || v.short.trim();
      options.add(new Option(description ? v.unit + ' · ' + description : v.unit, v.id));
    }

    for (const r of rows)
      if (r.classId && r.venueId) formCounts.set(r.venueId, (formCounts.get(r.venueId) || 0) + 1);
    for (const r of rows)
      if (r.venueId && (!levels.has(r.venueId) || (r.classId && !levels.get(r.venueId).classId)))
        levels.set(r.venueId, r);
    for (const tr of map.values()) {
      const td = tr.cells[0];
      td.hidden = false;
      td.rowSpan = 1;
      td.replaceChildren();
    }
    let last, anchor;
    for (const r of displayed) {
      const td = map.get(r).cells[0];
      if (!split && r.venueId && last === r.venueId) {
        anchor.rowSpan++;
        td.hidden = true;
        continue;
      }
      last = r.venueId;
      anchor = td;
      td.style.backgroundColor = r.venueId ? colors[levels.get(r.venueId).level[1]] : '';
      const select = options.cloneNode(true);
      const choice = el('div', null, 'ip-venue');
      choice.dataset.editor = 'venueId';
      select.setAttribute('aria-label', 'Venue for ' + title(r));
      select.value = r.venueId;
      select.onfocus = () => ctx.lock(r.id, 'venueId');
      select.onblur = () => ctx.unlock(r.id, 'venueId');
      select.onchange = () => {
        if (peer(r, 'venueId')) return;
        r.venueId = select.value;
        split = true;
        remember();
        render();
      };
      const shared = formCounts.get(r.venueId) > 1;
      if (shared) choice.title = 'Shared by ' + formCounts.get(r.venueId) + ' form classes';
      choice.append(el('span', unit(r) + (shared ? ' ⚠' : '')), select);
      td.append(choice);
    }
  }
  function details(r, add = false) {
    close();
    if (!add && !ctx.lock(r.id, 'name')) return;
    const release = () => {
      if (!add) ctx.unlock(r.id, 'name');
    };
    function stage() {
      split = true;
      remember();
      render();
    }
    if (add || !r.classId) {
      dialog = groupDialog({
        plan,
        rows,
        admin,
        source: add ? r : null,
        existing: add ? null : r,
        release,
        remove() {
          rows.splice(rows.indexOf(r), 1);
          stage();
        },
        apply(next) {
          if (!ctx.online || busy) throw Error('Reconnect before applying changes.');
          if (!add) rows[rows.indexOf(r)] = next;
          else if (r) rows.splice(rows.indexOf(r) + 1, 0, next);
          else rows.push(next);
          stage();
          if (add && !r) table.reveal(next.id, 'name');
        },
      });
      return;
    }
  }
  function label(r) {
    const box = el('div', null, 'ip-name');
    box.dataset.editor = 'name';
    box.append(
      r.classId
        ? formClassLabel(
            title(r),
            plan.classes.find((c) => c.id === r.classId),
            r.level,
          )
        : el('span', title(r)),
    );
    if (r.classId) box.append(button('+ TG', () => details(r, true)));
    else {
      const info = el('small', tgSummary(plan, rows, r));
      info.title = info.textContent;
      box.append(
        button('Edit', () => details(r)),
        info,
      );
    }
    return box;
  }
  function showExclusion(line, row, id) {
    const entry = plan.exclusions.find((e) => e.teacherId === id);
    const affected = (row.levels ?? [row.level]).filter((level) => entry?.[level]);
    if (!affected.length) return;
    const tag = el('span', '⚠ ' + affected.join('/'), 'ip-exclusion');
    tag.title = 'Excluded in Settings › HR › Exclusions';
    line.append(tag);
  }
  // Sticky cells can cover a focused button even when it is inside the scrollport.
  // Measure the header so merged venue rows and folded columns use the same boundary.
  function revealTeacher(button) {
    const scroller = button.closest('.sheet-scroll');
    const rect = button.getBoundingClientRect();
    const viewport = scroller.getBoundingClientRect();
    const frozen = scroller.querySelectorAll('thead .sheet-pin');
    const left = (frozen[frozen.length - 1]?.getBoundingClientRect().right ?? viewport.left);
    const right = viewport.left + scroller.clientWidth;
    if (rect.left < left - 1) scroller.scrollLeft -= left - rect.left + 3;
    else if (rect.right > right + 1) scroller.scrollLeft += rect.right - right + 3;
  }
  grid.addEventListener('focusin', ({ target }) => {
    // Moving a pointer target between mousedown and mouseup could cancel the click.
    if (target.matches('.ip-editor button:focus-visible')) revealTeacher(target);
  });
  function choose(trigger, row, s) {
    revealTeacher(trigger);
    close();
    if (!ctx.lock(row.id, s.id)) return;
    const pop = (picker = el('div', null, 'ip-picker'));
    pop.popover = 'auto';
    const search = el('input'),
      list = el('div');
    search.type = 'search';
    search.placeholder = 'Find a teacher';
    search.setAttribute('aria-label', 'Find a teacher');
    const choices = staff()
      .filter((t) => !(row.teachers[s.id] ?? []).includes(t.id))
      .map((t) => {
        const option = button(t.ttbName, () => change(row, s, [...(row.teachers[s.id] ?? []), t.id]));
        option.setAttribute('aria-label', t.ttbName);
        showExclusion(option, row, t.id);
        return { option, name: normal(t.ttbName) };
      });
    const empty = el('p', 'No matching teachers', 'muted');
    let matches;
    function filter() {
      const query = normal(search.value);
      matches = choices.filter(({ name }) => name.includes(query));
      list.replaceChildren(...(matches.length ? matches.map(({ option }) => option) : [empty]));
      pop.scrollTop = 0;
    }
    search.onkeydown = (event) => {
      if (event.isComposing || event.repeat) return;
      if (event.key === 'ArrowDown' && matches.length) {
        event.preventDefault();
        matches[0].option.focus();
      }
    };
    search.oninput = filter;
    filter();
    pop.append(search, list);
    document.body.append(pop);
    pop.ontoggle = () => {
      if (picker === pop && !pop.matches(':popover-open')) close();
    };
    const rect = trigger.getBoundingClientRect();
    pop.style.left = Math.max(4, Math.min(rect.left, innerWidth - 240)) + 'px';
    if (rect.bottom > innerHeight / 2) pop.style.bottom = innerHeight - rect.top + 'px';
    else pop.style.top = rect.bottom + 'px';
    pop.showPopover();
    search.focus({ preventScroll: true });
  }
  function change(r, s, ids, override) {
    close();
    if (palSubject(s) && !canEditPal()) return ctx.alert('Ask an Admin for PAL access to this plan.');
    if (!ctx.online || busy || peer(r, s.id)) {
      ctx.status('No change to ' + title(r) + ' · ' + (s.short || s.name) +
        (!ctx.online ? '. Reconnect and try again.' : busy ? '. Wait for the save.' : '. Another planner is editing.'));
      return;
    }
    if (override !== undefined) setPalOverride(r, s.id, override);
    if (ids.length) r.teachers[s.id] = ids;
    else delete r.teachers[s.id];
    const tr = records.get(r);
    for (const subject of plan.subjects)
      if (subject.id === s.id || palSubject(subject)) {
        tr.querySelector('[data-field="' + subject.id + '"]').replaceChildren(editor(r, subject));
      }
    remember();
    controls();
  }
  function editor(r, s) {
    const box = el('div', null, 'ip-editor');
    if (!allowed(plan, r, s) && !r.teachers[s.id]?.length) {
      box.classList.add('unavailable');
      return box;
    }
    box.dataset.editor = s.id;
    const ids = r.teachers[s.id] ?? [],
      readonly = palSubject(s) && !canEditPal();
    if (readonly) box.title = 'Only Admins and listed PAL editors can edit this cell.';
    for (const id of ids) {
      const line = el('div', teacher(id));
      showExclusion(line, r, id);
      if (!readonly) {
        const remove = button(
          '×',
          () =>
            change(
              r,
              s,
              ids.filter((x) => x !== id),
            ),
          'danger',
        );
        remove.setAttribute('aria-label', 'Remove ' + teacher(id));
        remove.title = 'Remove ' + teacher(id);
        line.append(remove);
      }
      box.append(line);
    }
    const override = overridesPal(r, s.id);
    if (canOverridePal(r, s) && plan.palFormTeachers && !override) {
      for (const ft of plan.subjects.filter(ftSubject))
        for (const id of r.teachers[ft.id] ?? [])
          if (!ids.includes(id)) {
            const derived = el('small', teacher(id) + ' (FT)');
            showExclusion(derived, r, id);
            box.append(derived);
          }
    }
    if (override) box.append(el('small', 'Manual only'));
    if (!readonly && allowed(plan, r, s)) {
      box.append(button('+ teacher', (e) => choose(e.currentTarget, r, s)));
      if (canOverridePal(r, s) && (plan.palFormTeachers || override)) {
        const mode = button(override ? 'Reset to auto' : 'Override FTs', () => change(r, s, ids, !override));
        mode.title = override ? 'Follow the plan’s FT switch and keep manual assignments.'
          : 'Use only manual teachers for this PAL cell. Leave empty to assign no one.';
        box.append(mode);
      }
    }
    return box;
  }
  function imported(matrix) {
    if (busy || !ctx.online || plan !== ctx.plan) throw Error('Reload the latest Plan before importing.');
    const next = structuredClone(rows),
      eligible = new Map(),
      seen = new Set();
    for (const t of staff()) {
      const name = normal(t.ttbName);
      eligible.set(name, eligible.has(name) ? null : t.id);
    }
    for (const [room, name, ...values] of matrix) {
      const matches = next.filter((r) => normal(title(r)) === normal(name));
      if (matches.length !== 1 || seen.has(matches[0].id)) throw Error('Check Class / TG: ' + name);
      const r = matches[0];
      seen.add(r.id);
      const venue = plan.venues.find((v) => normal(v.unit) === normal(room));
      if (room && !venue) throw Error('Unknown venue: ' + room);
      r.venueId = room ? venue.id : '';
      values.forEach((text, i) => {
        const s = plan.subjects[i];
        const lines = text.split(/\r?\n/).filter((t) => t.trim());
        const marker = canOverridePal(r, s) && ['[Manual only]', '[Auto FT]'].includes(lines[0]?.trim())
          ? lines.shift().trim() : null;
        const override = marker ? marker === '[Manual only]' : overridesPal(r, s.id);
        const ids = lines
          .map((t) => {
            const person = eligible.get(normal(t));
            if (person === null) throw Error('Ambiguous teacher: ' + t);
            if (!person) throw Error('Unknown teacher: ' + t);
            return person;
          });
        if (same(ids, r.teachers[s.id] ?? []) && override === overridesPal(r, s.id)) return;
        if (
          !allowed(plan, r, s) ||
          (!canEditPal() && palSubject(s)) ||
          peer(r, s.id) ||
          new Set(ids).size !== ids.length
        )
          throw Error('Check ' + name + ' ' + s.short);
        if (marker) setPalOverride(r, s.id, override);
        if (ids.length) r.teachers[s.id] = ids;
        else delete r.teachers[s.id];
      });
    }
    return next;
  }
  function render() {
    close();
    table?.destroy();
    const columns = [
      {
        key: 'venue',
        label: 'Venue',
        pin: true,
        value: unit,
        render: () => '',
        colour: (r) => (r.venueId ? r.level : 'No colour'),
      },
      { key: 'name', label: 'Class / TG', pin: true, value: title, render: label },
      ...plan.subjects.map((s) => ({
        key: s.id,
        label: s.short || s.name,
        value: (r) => [
          ...(canOverridePal(r, s) && allowed(plan, r, s) ? [overridesPal(r, s.id) ? '[Manual only]' : '[Auto FT]'] : []),
          ...(r.teachers[s.id] ?? []).map(teacher),
        ].join('\n'),
        render: (r) => editor(r, s),
        colour: (r) => (allowed(plan, r, s) ? 'No colour' : 'Grey'),
      })),
    ];
    table = sheet(grid, { key, columns, rows, afterLayout: venues });
    excel.replaceChildren(
      excelButtons({
        name: 'IP',
        rows,
        columns,
        sheet: table,
        hint: 'Match existing Class / TG names. Use one TTb Name per line. For P1 and P2 PAL, put [Manual only] or [Auto FT] on the first line. List manual teachers only. No marker keeps the current mode.',
        validate: (matrix) => {
          imported(matrix);
          return matrix;
        },
        onImport: (matrix) => {
          rows = imported(matrix);
          split = true;
          remember();
          render();
        },
      }),
    );
    if (!rows.length)
      grid.append(el('p', 'Add a teaching group or form classes in Settings › Program › Classes.', 'muted'));
    controls();
  }
  // Reapply changed fields only. Never revive a deleted row or silently drop its edits.
  function rebase() {
    const next = savedRows(ctx.plan),
      merged = structuredClone(next);
    const local = new Map(rows.map((r) => [r.id, r]));
    for (const before of base) {
      const mine = local.get(before.id),
        current = merged.find((r) => r.id === before.id);
      if (same(before, mine)) continue;
      if (!current) {
        if (mine) return;
        continue;
      }
      if (!mine) {
        if (!same(current, before)) return;
        merged.splice(merged.indexOf(current), 1);
        continue;
      }
      for (const key of [
        'name',
        'venueId',
        'classIds',
        'level',
        'levels',
        'classKeys',
        'allClasses',
        'weeklyPeriods',
        'referenceLevel',
        'subjectId',
      ]) {
        if (!same(before[key], mine[key])) current[key] = mine[key];
      }
      for (const key of new Set([...(before.palOverrides || []), ...(mine.palOverrides || [])])) {
        if (overridesPal(before, key) !== overridesPal(mine, key))
          setPalOverride(current, key, overridesPal(mine, key));
      }
      for (const key of new Set([...Object.keys(before.teachers), ...Object.keys(mine.teachers)])) {
        const old = before.teachers[key] ?? [],
          draft = mine.teachers[key] ?? [],
          latest = current.teachers[key] ?? [];
        if (same(old, draft)) continue;
        const ids = [
          ...latest.filter((id) => !old.includes(id) || draft.includes(id)),
          ...draft.filter((id) => !old.includes(id) && !latest.includes(id)),
        ];
        if (ids.length) current.teachers[key] = ids;
        else delete current.teachers[key];
      }
    }
    for (const r of rows)
      if (!base.some((b) => b.id === r.id) && !merged.some((x) => x.id === r.id)) merged.push(r);
    if (!same(base, next)) ctx.status('IP updated. Review your draft before saving.');
    plan = ctx.plan;
    base = next;
    rows = merged;
    remember();
  }
  function update() {
    if (!busy && plan !== ctx.plan) {
      close();
      dialog?.close();
      if (!dirty()) return reset();
      rebase();
      render();
      return;
    }
    controls();
  }
  try {
    const draft = JSON.parse(sessionStorage.getItem(key));
    if (draft && confirm('Restore your IP draft? Cancel discards it.')) {
      base = draft.base;
      rows = draft.rows;
      rebase();
      split = true;
    }
  } catch {
    ctx.status('Could not read the IP draft');
  }
  remember();
  render();
  return {
    dirty,
    update,
    destroy() {
      close();
      dialog?.close();
      table.destroy();
    },
  };
}
