import { alias, button, el, modal } from './ui.js';
import { enhanceStaffSelect } from './staff-picker.js';

function setting() {
  const label = el('label', null, 'pal-setting');
  const toggle = el('input');
  toggle.type = 'checkbox';
  toggle.setAttribute('role', 'switch');
  label.append(toggle, 'Include P1 and P2 form teachers in their class’s PAL lessons');
  const hint = el('p', 'Turning this off keeps current form teachers in PAL as manual assignments. Later FT changes will no longer update PAL.', 'muted');
  return { label, toggle, hint };
}

function options(label, choices) {
  const select = el('select');
  select.setAttribute('aria-label', label);
  select.add(new Option(label, ''));
  for (const [name, id] of choices) select.add(new Option(name, id));
  enhanceStaffSelect(select);
  return select;
}

function editorList(section, ctx, change) {
  const access = ctx.state.palAccess[ctx.plan.id];
  const { members, revision: membersRevision } = ctx.state.access;
  const { editors, revision: accessRevision } = access;
  const apply = (data) => change('pal-access', { membersRevision, accessRevision, ...data });
  const eligible = members.filter(m => ['user', 'power'].includes(m.role) && !editors.includes(m.email) && !access.blocked.includes(m.email));
  const select = options('Select a Deploy user', eligible.map(m => [alias(m.email) + ' · ' + m.email, m.email]));
  const add = button('Add editor', () => {
    if (select.value) apply({ email: select.value, enabled: true });
    else select.focus();
  }, 'primary');
  const row = el('div', null, 'toolbar');
  row.append(select, add);
  section.append(el('h2', 'PAL editors · ' + ctx.plan.name), row);
  if (!editors.length) section.append(el('p', 'Only Admins have access.'));
  for (const email of [...editors, ...access.blocked]) {
    const line = el('div', null, 'toolbar');
    const remove = button('Remove', () => apply({ email, enabled: false }), 'danger');
    remove.setAttribute('aria-label', 'Remove ' + email);
    if (access.blocked.includes(email)) line.append(el('span', 'Access paused. Verify the Contacts link.', 'error'));
    line.append(el('strong', alias(email)), el('span', email, 'muted'), remove);
    section.append(line);
  }
  for (const entry of access.pending) {
    const line = el('div', null, 'toolbar');
    line.append(el('strong', 'Pending · ' + entry.name), el('span', entry.email + ' ' + entry.reason, 'muted'));
    if (entry.email && !entry.reason)
      line.append(button('Grant PAL access', () => apply({ email: entry.email, enabled: true, pending: entry.staffId })));
    section.append(line);
  }
  const heads = ctx.state.palYearHeads;
  if (!access.seeded && heads?.length === 3) {
    const line = el('div', null, 'toolbar');
    line.append(button('Add Year Heads', () => apply({ yearHeads: heads })),
      el('span', heads.map(h => h.name + ' (' + (h.email || h.reason) + ')').join(', '), 'muted'));
    section.append(line);
  }
  section.append(el('p', 'This list applies only to this plan. To add someone missing from the search, first give them access in Users.', 'muted'));
}

export function pal(root, ctx) {
  const { label, toggle, hint } = setting();
  const section = el('section');
  const admin = ctx.user.role === 'admin';
  const rule = el('p', admin
    ? 'Only Admins and the users listed below can change this switch and edit PAL teachers in Deploy › IP.'
    : 'Only Admins and the PAL editors they select for this plan can change this switch and edit PAL teachers in Deploy › IP.');
  root.append(rule, label, hint, section);
  let busy = false, rendered;
  function update() {
    if (!label.isConnected) return;
    const access = ctx.state?.palAccess?.[ctx.plan.id];
    const allowed = admin || access?.canEdit === true;
    if (!busy) toggle.checked = ctx.plan.palFormTeachers;
    toggle.disabled = busy || !ctx.online || !allowed;
    label.title = allowed ? '' : 'Ask an Admin for PAL access to this plan.';
    const next = JSON.stringify([ctx.plan.id, ctx.plan.revision, access?.revision, access?.seeded, access?.blocked, access?.pending,
      ctx.state?.access?.revision, ctx.state?.palYearHeads, allowed]);
    if (next !== rendered) {
      rendered = next;
      section.replaceChildren();
      if (admin && ctx.state?.access && access) editorList(section, ctx, change);
      if (!admin) section.append(el('p', allowed ? 'You can edit PAL for this plan.' : label.title, 'muted'));
    }
    for (const item of section.querySelectorAll('button,select')) item.disabled = busy || !ctx.online;
  }
  async function change(op, data) {
    if (busy || !ctx.online || !label.isConnected) return;
    busy = true;
    update();
    try {
      await ctx.mutate(op, { id: ctx.plan.id, revision: ctx.plan.revision, ...data });
      ctx.status(op === 'pal' ? 'PAL form teachers ' + (data.enabled ? 'enabled' : 'disabled') : 'PAL access updated');
    } catch (e) {
      ctx.alert(e.message);
    } finally {
      busy = false;
      update();
    }
  }
  toggle.onchange = () => change('pal', { enabled: toggle.checked });
  update();
  return { update, destroy() { for (const node of [rule, label, hint, section]) node.remove(); } };
}

// Users retain the published reader. Only this small projection of an authorised
// draft is loaded, without the planner's live socket, menus or bulk save paths.
export function palReader(root, ctx) {
  if (!ctx.state.palPlans?.length) return;
  let plans = ctx.state.palPlans;
  const edit = button('Edit PAL', open, 'primary');
  root.querySelector('.toolbar').append(edit);

  function open() {
    const dialog = modal('Edit PAL');
    const section = el('section');
    const status = el('p', null, 'muted');
    status.setAttribute('role', 'status');
    const refresh = button('Refresh PAL', () => save());
    dialog.add(section, status, refresh);
    let selected, selectedCell, busy = false;

    async function save(op, data) {
      if (busy) return;
      busy = true;
      section.inert = refresh.disabled = true;
      dialog.error.textContent = '';
      status.textContent = op ? 'Saving…' : 'Loading…';
      try {
        const next = await ctx.request(op || 'state', data);
        if (next.user.email !== ctx.user.email || next.user.role !== 'user') return location.reload();
        plans = next.palPlans || [];
        status.textContent = op ? 'Saved to the draft.' : '';
        draw();
      } catch (e) {
        // An Admin may have removed this grant. Do not expose cached draft choices
        // again or replay a write that might already have reached the school.
        section.replaceChildren();
        plans = [];
        selectedCell = undefined;
        status.textContent = 'Refresh PAL to check the latest draft and your access.';
        dialog.error.textContent = e.message;
      } finally {
        section.inert = refresh.disabled = busy = false;
      }
    }

    function draw() {
      const plan = plans.find(p => p.id === selected) || plans[0];
      section.replaceChildren();
      if (!plan) {
        section.append(el('p', 'You have no PAL editing access. Ask an Admin.'));
        return;
      }
      selected = plan.id;
      const choose = el('select');
      choose.setAttribute('aria-label', 'PAL draft plan');
      for (const p of plans) choose.add(new Option(p.name, p.id));
      choose.value = selected;
      choose.onchange = () => {
        selected = choose.value;
        selectedCell = undefined;
        status.textContent = '';
        draw();
      };
      const { label, toggle, hint } = setting();
      const { id, revision } = plan;
      toggle.checked = plan.palFormTeachers;
      toggle.onchange = () => save('pal', { id, revision, enabled: toggle.checked });
      section.append(el('h2', 'Draft plan'), choose, label, hint, el('h2', 'Deploy › IP › PAL'));
      if (!plan.cells.length) return section.append(el('p', 'No PAL cells in this plan.'));
      const row = el('select');
      row.setAttribute('aria-label', 'PAL class or teaching group');
      for (const cell of plan.cells) row.add(new Option(cell.label));
      const position = plan.cells.findIndex(c => c.rowId === selectedCell?.rowId && c.subjectId === selectedCell.subjectId);
      row.selectedIndex = position < 0 ? 0 : position;
      selectedCell = plan.cells[row.selectedIndex];
      row.onchange = () => { selectedCell = plan.cells[row.selectedIndex]; status.textContent = ''; draw(); };
      section.append(row);
      const { rowId, subjectId, manual, automatic, canOverride, override } = selectedCell;
      const update = (teachers, mode = override) =>
        save('pal-cells', { id, revision, changes: [{ rowId, subjectId, teachers, override: mode }] });
      if (canOverride && (plan.palFormTeachers || override)) {
        section.append(el('p', override ? 'Manual only. An empty cell assigns no one.' : 'Follows the plan’s FT switch.', 'muted'),
          button(override ? 'Reset to auto' : 'Override FTs', () => update(manual, !override)));
      }
      const name = teacher => plan.staff.find(t => t.id === teacher)?.name || 'Teacher unavailable';
      for (const teacher of automatic) {
        if (!manual.includes(teacher)) section.append(el('p', name(teacher) + ' (FT)', 'muted'));
      }
      for (const teacher of manual) {
        const line = el('p', null, 'actions');
        line.append(button('Remove ' + name(teacher), () => update(manual.filter(t => t !== teacher)), 'danger'));
        section.append(line);
      }
      const add = options('Select a teacher', plan.staff.filter(t => !manual.includes(t.id)).map(t => [t.name, t.id]));
      section.append(add, button('Add teacher', () => {
        if (add.value) update([...manual, add.value]);
        else add.focus();
      }, 'primary'));
    }
    dialog.show();
    save();
  }
}
