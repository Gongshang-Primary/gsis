import { pullLabel, reviewPull } from './contact-pull.js';
import { affectedByStatus } from './teacher-policy.js';
import { readerSheet } from './published-view.js';
import { enhanceStaffSelect } from './staff-picker.js';
import { rowName } from './ip-policy.js';
import { teacherCatalog, shortName, ids, teacherFields, teacherErrors, teacherOrder, emptyTeacher } from './teacher-policy.js';
import { teacherColumns, teacherRows, importTeachers, refreshNames } from './teacher-ui.js';
import { chooseContact, contactChanges, previewContacts } from './teacher-contacts.js';
import {
  exclusionConflict,
  exclusionFields,
  emptyExclusion,
  exclusionLevels,
  teacherOptions,
  exclusionStatus,
  exclusionErrors,
  importExclusions,
} from './exclusions.js';
import {
  optionsFor,
  offloadFields,
  emptyFactor,
  factorErrors,
  importFactors,
  targetText,
} from './offloads.js';
import { factorPicker } from './factor-picker.js';
import { membershipRows, groupLabels, importMemberships } from './memberships.js';
import { programLists, listKeys } from './program-lists.js';
import { button, modal, el } from './ui.js';
import { specificRows, specificFields, specificErrors } from './specific-policy.js';
import { specificColumns, readSpecific, syncSpecific, importSpecifics } from './specific-ui.js';
import { splitRows, splitErrors, splitFields } from './split-policy.js';
import { splitColumns, paintSplit, importSplits } from './split-ui.js';
import { modes } from './type-policy.js';
import { loadLabels, loadErrors, loadColour, normalLoad } from './load-policy.js';
import { fieldConflict } from './edit-conflict.js';
import { venueLabels, venueValues, venueErrors, unitKey } from './venue-fields.js';
import { alias } from './ui.js';
import { sheet } from './table.js';
import { excelButtons } from './excel.js';

const classLevels = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'];
const ability = ['', 'HA', 'MA', 'LA'];
const classNames = { name: 'Name', short: 'Short name' };
const subjectNames = { name: 'Long name', short: 'Short name' };
function nameErrors(rows, labels, uniqueKeys = Object.keys(labels)) {
  const found = [];
  for (const [key, title] of Object.entries(labels)) {
    const groups = new Map();
    rows.forEach((row, index) => {
      if (row[key].length > 200 || row[key].includes('\0')) {
        found.push({
          id: row.id,
          key,
          label: 'Row ' + (index + 1) + ' · Enter up to 200 characters for ' + title,
        });
      }
      const value = row[key].trim().toLowerCase();
      if (!value || !uniqueKeys.includes(key)) return;
      if (!groups.has(value)) groups.set(value, []);
      groups
        .get(value)
        .push({ id: row.id, key, label: 'Row ' + (index + 1) + ' · Duplicate ' + title.toLowerCase() });
    });
    for (const group of groups.values()) if (group.length > 1) found.push(...group);
  }
  return found;
}

export const programList = (kind) => (root, ctx) =>
  editSheet(root, ctx, {
    kind,
    title: programLists[kind],
    singular: 'entry',
    names: kind === 'plts' ? { name: 'Name', imp: 'IMP' } : { name: 'Name' },
    levels: [],
    identifier: 'name',
    errors: (rows) => [
      ...nameErrors(rows, { name: 'Name' }),
      ...rows.filter((r) => r.imp && !r.name.trim()).map((r) => ({
        id: r.id, key: 'name', label: 'Enter a unique IMP name, such as IMP1.',
      })),
    ],
  });
export const classes = (root, ctx) =>
  editSheet(root, ctx, {
    kind: 'classes',
    title: 'Classes',
    singular: 'class',
    names: classNames,
    levels: classLevels,
    errors: (rows) => nameErrors(rows, classNames),
    identifier: 'name',
  });
export const teachers = (root, ctx) =>
  editSheet(root, ctx, {
    kind: 'teachers',
    title: 'Teachers',
    singular: 'teacher',
    names: teacherFields,
    levels: [],
    errors: (rows) => teacherErrors(rows, ctx.plan),
    identifier: 'basicName',
  });
export const exclusions = (root, ctx) =>
  editSheet(root, ctx, {
    kind: 'exclusions',
    title: 'Exclusions',
    singular: 'exclusion',
    names: exclusionFields,
    levels: [],
    errors: (rows) => exclusionErrors(rows, ctx.plan),
    identifier: 'teacherId',
  });
export const offloads = (root, ctx) =>
  editSheet(root, ctx, {
    kind: 'offloads',
    title: 'Offload Factors',
    singular: 'offload factor',
    names: offloadFields,
    levels: [],
    errors: (rows) => factorErrors(rows, ctx.plan),
    identifier: 'targets',
  });
export const memberships = (root, ctx) =>
  editSheet(root, ctx, {
    kind: 'memberships',
    title: 'Group Membership',
    singular: 'membership',
    names: groupLabels(ctx.plan),
    levels: [],
    errors: () => [],
    identifier: 'label',
  });
export const groups = (root, ctx) =>
  editSheet(root, ctx, {
    kind: 'groups',
    title: 'Groups',
    singular: 'group',
    names: {
      name: 'Formal Group Name',
      short: 'Short Name',
      employment: 'Is employment tag?',
      notes: 'Notes',
    },
    levels: [],
    errors: (rows, { name, short }) => {
      const issues = nameErrors(rows, { name, short });
      rows.forEach(({ id, notes }, i) => {
        if (notes.length > 4000 || notes.includes('\0'))
          issues.push({
            id,
            key: 'notes',
            label: 'Row ' + (i + 1) + ' · Enter up to 4000 characters for Notes',
          });
      });
      return issues;
    },
    identifier: 'name',
  });
export const appointments = (root, ctx) =>
  editSheet(root, ctx, {
    kind: 'appointments',
    title: 'Appointments',
    singular: 'appointment',
    names: { name: 'Formal Role Name', short: 'Short Name' },
    levels: [],
    errors: (rows, names) => nameErrors(rows, names, ['short']),
    identifier: 'name',
  });
export const subjects = (root, ctx) =>
  editSheet(root, ctx, {
    kind: 'subjects',
    title: 'Subjects',
    singular: 'subject',
    names: subjectNames,
    levels: [],
    errors: (rows) => nameErrors(rows, subjectNames),
    identifier: 'name',
  });
export const types = (root, ctx) =>
  editSheet(root, ctx, {
    kind: 'types',
    title: 'Subject Type',
    singular: 'subject type',
    names: { mode: 'Subject Type' },
    levels: [],
    identifier: 'name',
    errors: (rows) =>
      rows
        .filter((r) => !Object.hasOwn(modes, r.mode))
        .map((r) => ({ id: r.id, key: 'class', label: 'Choose one subject type.' })),
  });
export const specifics = (root, ctx) =>
  editSheet(root, ctx, {
    kind: 'specifics',
    title: 'Subject Specifics',
    singular: 'subject specific',
    names: specificFields,
    levels: [],
    errors: specificErrors,
    identifier: 'label',
  });
export const splits = (root, ctx) =>
  editSheet(root, ctx, {
    kind: 'splits',
    title: 'Fortnight Split',
    singular: 'fortnight split',
    names: splitFields,
    levels: [],
    errors: splitErrors,
    identifier: 'label',
  });
export const loads = (root, ctx) =>
  editSheet(root, ctx, {
    kind: 'loads',
    title: 'Subject Load',
    singular: 'subject load',
    names: loadLabels(ctx.plan.subjects),
    levels: [],
    errors: loadErrors,
    identifier: 'level',
  });
export const venues = (root, ctx) =>
  editSheet(root, ctx, {
    kind: 'venues',
    title: 'Venues',
    singular: 'venue',
    names: venueLabels,
    levels: [],
    errors: venueErrors,
    identifier: 'unit',
  });

function editSheet(root, ctx, { kind, title, singular, names, levels, errors, identifier }) {
  const isTeacher = kind === 'teachers';
  const teacherSources = () =>
    JSON.stringify([
      ctx.user.role,
      ctx.plan.appointments,
      ctx.plan.offloads,
      ctx.plan.loads,
      ctx.plan.groups,
      ctx.plan.memberships,
      ctx.plan.subjects,
      ctx.plan.specifics,
      ctx.plan.classes,
      ctx.plan.ip?.assignments,
    ]);
  let teacherStamp = isTeacher ? teacherSources() : '';
  const isExclusion = kind === 'exclusions';
  let teachers = isExclusion ? teacherOptions(ctx.plan) : [];
  const teacherName = (row) => teachers.find((t) => t.id === row.teacherId)?.label || '';
  const cross = (key) => isExclusion && exclusionLevels.includes(key);
  const isFactor = kind === 'offloads';
  let factorOptions = isFactor ? optionsFor(ctx.plan) : [];
  const isMembership = kind === 'memberships';
  const isGroup = kind === 'groups';
  const simple = listKeys.includes(kind);
  const isSpecific = kind === 'specifics';
  const isSplit = kind === 'splits';
  const savedRows = () =>
    isTeacher
      ? teacherRows(ctx.plan)
      : isMembership
        ? membershipRows(ctx.plan)
        : isSpecific
          ? specificRows(ctx.plan)
          : isSplit
            ? splitRows(ctx.plan)
            : ctx.plan[kind];
  const isVenue = kind === 'venues';
  const isLoad = kind === 'loads';
  const isType = kind === 'types';
  let catalogue = ctx.plan.subjects;
  const fieldOf = (cell) => (isType ? 'mode' : cell.dataset.field);
  let fields = [...Object.keys(names), ...levels];
  const blank = () => {
    const id = crypto.randomUUID();
    if (isTeacher) return { id, ...emptyTeacher, ttbName: '' };
    if (isExclusion) return { id, ...emptyExclusion };
    if (isFactor) return { id, ...emptyFactor };
    if (isGroup) return { id, name: '', short: '', employment: false, notes: '' };
    if (kind === 'plts') return { id, name: '', imp: true };
    if (simple) return { id, name: '' };
    if (isVenue) return { id, ...venueValues([]) };
    return { id, name: '', short: '', ...(levels.length ? { levels: levels.map(() => null) } : {}) };
  };
  const read = (row, key) => (key in names ? row[key] : row.levels[levels.indexOf(key)]);
  function write(row, key, value) {
    if (key in names) row[key] = value;
    else row.levels[levels.indexOf(key)] = value;
  }
  // Keep only private field changes so another planner's saved edits can pass through.
  function changes(base, rows) {
    const saved = new Map(base.map((row) => [row.id, row]));
    const touched=(isTeacher || isVenue) && new Map(edits.map(edit=>[edit.id,edit]));
    const kept = new Set(rows.map((r) => r.id));
    const result = base
      .filter((r) => !kept.has(r.id))
      .map(
        (r) =>
          edits.find((e) => e.deleted && e.id === r.id) ?? {
            id: r.id,
            deleted: true,
            revision: ctx.plan.revision,
          },
      );
    for (const row of rows) {
      const prior = saved.get(row.id);
      const keys = fields.filter((key) => !prior || read(row, key) !== read(prior, key));
      if (keys.length)
        result.push({
          id: row.id,
          added: !prior,
          ...(isExclusion && prior ? { original: prior } : {}),
          ...(touched && prior && {original:Object.fromEntries(keys.map(key=>{
            const previous=touched.get(row.id);
            return [key,previous?.values && Object.hasOwn(previous.values,key)
              ? previous.original?.[key] ?? null : prior[key]];
          }))}),
          values: Object.fromEntries(keys.map((key) => [key, read(row, key)])),
        });
    }
    return result;
  }

  function applyChanges(base, edits) {
    const rows = structuredClone(base);
    if (isMembership && edits.some((e) => Object.keys(e.values).some((k) => !fields.includes(k))))
      throw Error('A group in this draft was removed.');
    if (isLoad && edits.some((e) => Object.keys(e.values).some((k) => !fields.includes(k))))
      throw Error('A subject in this draft was removed.');
    for (const { id, added, values, deleted, revision, original } of edits) {
      if (deleted) {
        if (revision !== ctx.plan.revision)
          throw Error('Plan changed. Review the latest rows before deleting.');
        const i = rows.findIndex((r) => r.id === id);
        if (i !== -1) rows.splice(i, 1);
        continue;
      }
      let row = rows.find((item) => item.id === id);
      if (row && isVenue && added) throw Error('A room with this ID already exists. Review the saved list.');
      if (!row && added) {
        row = { ...blank(), id };
        rows.push(row);
      }
      if (!row)
        throw new Error(
          'A row in this draft is no longer available. Review the saved plan before continuing.',
        );
      if (
        isExclusion &&
        !added &&
        (!original || exclusionConflict(original, { ...original, ...values }, row))
      )
        throw Error('This exclusion changed. Review the teacher and levels before saving.');
      for (const key of fields) if (Object.hasOwn(values, key)) write(row, key, values[key]);
    }
    return rows;
  }

  const planId = ctx.plan.id;
  const key = 'gsis:' + kind + ':' + ctx.user.email + ':' + planId;
  let base = structuredClone(savedRows());
  let rows = structuredClone(base);
  let table,
    held,
    recovery,
    edits = [];
  let imported = false;
  let busy = false,
    destroyed = false,
    storageWarning = false;
  root.innerHTML = `
    <section class="classes">
      <div class="toolbar">
        <button data-add>Add row</button>
        <button data-compact>Compact</button>
        <button data-columns>Columns</button>
        <button data-undo disabled>Undo</button>
        <button data-redo disabled>Redo</button>
        <span data-excel></span>
        <button data-restore hidden>Restore view</button>
        <span class="classes-actions">
          <button data-discard>Discard changes</button>
          <button data-count hidden aria-expanded="false"></button>
          <button class="primary" data-save>Save changes</button>
        </span>
      </div>
      <div data-recovery hidden>Unsaved ${singular} changes were found for this plan.
        <button data-resume>Restore</button> <button data-forget>Discard</button>
      </div>
      <div data-note role="status"></div>
      <div data-field-review hidden role="region" aria-label="Review ${isTeacher ? 'teacher' : 'room'} changes"></div>
      <div data-errors hidden></div>
      <div class="class-counts" aria-live="polite"><strong>Classes formed</strong></div>
      <div data-grid></div>
    </section>`;
  const page = root.querySelector('.classes');
  const get = (attr) => page.querySelector('[data-' + attr + ']');
  const grid = get('grid');
  if (!levels.length) page.querySelector('.class-counts').remove();
  const counts = levels.map((level) => {
    const label = document.createElement('span');
    label.textContent = level.toUpperCase() + ' ';
    const total = document.createElement('b');
    label.append(total);
    page.querySelector('.class-counts').append(label);
    return total;
  });
  const paused = () => busy || !!recovery || !ctx.online || destroyed;
  const order = (row) => rows.indexOf(row) + 1;
  function makeColumns() {
    if (isTeacher) return teacherColumns(ctx, order);
    if (isExclusion)
      return [
        ...fields.map((key) => ({
          key,
          label: names[key],
          pin: key === 'teacherId',
          value: (row) =>
            key === 'teacherId' ? teacherName(row) : cross(key) ? (row[key] ? 'X' : '') : row[key],
          render: (row) => editor(row, key),
        })),
        { key: 'status', label: 'Status', value: (row) => exclusionStatus(row, ctx.plan) },
      ];
    if (isFactor)
      return fields.map((key) => ({
        key,
        label: names[key],
        pin: key === 'targets',
        value: (row) => (key === 'targets' ? targetText(row.targets, factorOptions) : row[key]),
        render: (row) => editor(row, key),
      }));
    if (isMembership)
      return [
        { key: 'label', label: 'Appointment Shortform', pin: true, value: (row) => row.label },
        ...fields.map((key) => ({
          key,
          label: names[key],
          value: (row) => (row[key] ? 'Yes' : 'No'),
          render: (row) => editor(row, key),
        })),
      ];
    if (isSpecific) return specificColumns();
    if (isSplit) return splitColumns(editor);
    const columns = [
      {
        key: 'order',
        label: 'Order',
        value: (row) => String(order(row)),
        render(row) {
          const span = document.createElement('span');
          span.textContent = order(row);
          return span;
        },
      },
      ...fields.map((key) => ({
        key,
        label: names[key] || key.toUpperCase(),
        pin: key === identifier,
        ...(isLoad
          ? {
              colour: (row) => loadColour(row[key]),
              excel: (row) => {
                const value = normalLoad(row[key]);
                return value === null ? row[key] : value === '' || value === 'n/a' ? value : Number(value);
              },
            }
          : {}),
        value: (row) =>
          key === 'imp' ? (row.imp ? 'IMP' : 'PLT') : key === 'employment'
            ? row.employment
              ? 'Yes'
              : 'No'
            : key in names
              ? row[key]
              : read(row, key) === null
                ? ''
                : read(row, key) || 'Yes',
        render: (row) => editor(row, key),
      })),
    ];

    if (isType) {
      const byId = new Map(catalogue.map((s) => [s.id, s]));
      return [
        columns[0],
        ...Object.entries(subjectNames).map(([key, label]) => ({
          key,
          label,
          pin: key === identifier,
          value: (row) => byId.get(row.id)[key],
        })),
        ...Object.entries(modes).map(([key, label]) => ({
          key,
          label,
          value: (row) => (row.mode === key ? 'Yes' : ''),
          render(row) {
            const box = document.createElement('div');
            box.className = 'class-editor type-choice';
            const input = document.createElement('input');
            input.type = 'radio';
            input.name = 'mode-' + row.id;
            input.value = key;
            const subject = byId.get(row.id);
            input.setAttribute(
              'aria-label',
              label + ' for ' + (subject.short || subject.name || 'row ' + order(row)),
            );
            box.append(input);
            syncEditor(box, row.mode, paused() || !!other(row.id, 'mode'));
            return box;
          },
        })),
      ];
    }
    if (isVenue) columns.shift();
    if (isLoad) columns[0] = { key: 'level', label: 'Level', pin: true, value: (row) => row.level };
    return columns;
  }
  let columns = makeColumns();
  if (ctx.user.role === 'user') {
    page.querySelector('.toolbar').remove();
    if (isTeacher) refreshNames(rows, ctx.plan);
    counts.forEach((node, i) => { node.textContent = rows.filter(row => row.levels[i] !== null).length; });
    if (kind === 'plts') page.prepend(el('p', 'PD periods per group · ' + ctx.plan.pdPeriods));
    return readerSheet(grid, key, rows, columns, isTeacher ? teacherOrder(ctx.plan) : undefined);
  }
  if (isSplit) page.classList.add('split-grid');
  if (isTeacher) page.classList.add('teacher-grid');
  if (isExclusion) page.classList.add('exclusion-grid');
  if (isGroup) page.classList.add('group-grid');
  const pdButton = kind === 'plts' ? button('', editPD) : null;
  if (pdButton) get('add').after(pdButton);
  let refreshing = false;
  const contactsButton = isTeacher ? button('Refresh from Contacts', refreshContacts) : null;
  const linkButton = isTeacher ? button('Add from Contacts', linkContact) : null;
  const pullButton = isTeacher ? button('Pull latest Contacts', pullContacts) : null;
  const lastPull = isTeacher ? el('small') : null;
  if (contactsButton) {
    contactsButton.title = 'Preview names and statuses locally. Use Pull latest Contacts to record a complete review.';
    get('add').after(contactsButton, linkButton, pullButton, lastPull);
  }
  async function pullContacts() {
    const revision = ctx.plan.revision;
    const stale = () => paused() || edits.length || ctx.user.role !== 'admin' ||
      ctx.plan?.id !== planId || ctx.plan.revision !== revision;
    if (refreshing || stale()) return;
    refreshing = true;
    pullButton.textContent='Fetching Contacts…';
    paint();
    try {
      const target = {id:planId,revision};
      const review = await ctx.request('contact-pull-review', target);
      if (stale()) throw Error('The draft or access changed. Pull again.');
      if (review.revision !== revision || !review.source?.epoch || !Array.isArray(review.rows) ||
          review.rows.length !== rows.length ||
          review.rows.filter(r=>r.newTeacher).length !== review.draftOnly)
        throw Error('Incomplete Contacts response. Retry the pull.');
      reviewPull(ctx,target,review,stale);
    } catch (error) {
      if (!destroyed) ctx.alert(error.message);
    } finally {
      refreshing = false;
      pullButton.textContent='Pull latest Contacts';
      if (!destroyed) paint();
    }
  }
  async function linkContact() {
    const revision = ctx.plan.revision;
    const stale = () => paused() || edits.length || ctx.user.role !== 'admin' ||
      ctx.plan?.id !== planId || ctx.plan.revision !== revision;
    if (refreshing || stale()) return;
    refreshing = linkButton.disabled = true;
    const retry = 'The plan or access changed. Reopen Add from Contacts.';
    try {
      const result = await ctx.request('refresh-contacts', { planId, independent: true });
      if (stale()) throw Error(retry);
      chooseContact(result.contacts, async (choice) => {
        if (stale()) throw Error(retry);
        await ctx.mutate('link-teacher', { id: planId, revision, ...choice });
        ctx.status('Teacher added to this draft. Review status and appointments.');
      });
    } catch (error) {
      if (!destroyed) ctx.alert(error.message);
    } finally {
      refreshing = false;
      if (!destroyed) paint();
    }
  }
  async function refreshContacts() {
    if (refreshing || paused() || ctx.user.role !== 'admin') return;
    const revision = ctx.plan.revision;
    const stale = () =>
      paused() || ctx.user.role !== 'admin' || ctx.plan?.id !== planId || ctx.plan.revision !== revision;
    const retry = 'The plan or access changed. Refresh from Contacts again.';
    refreshing = contactsButton.disabled = true;
    try {
      const result = await ctx.request('refresh-contacts', { planId, expectedActor: ctx.user.email });
      if (destroyed) return;
      if (stale()) throw Error(retry);
      previewContacts(contactChanges(base, rows, result.rows, other), (selected) => {
        if (stale()) throw Error(retry);
        const current = new Map(rows.map((row) => [row.id, row]));
        for (const { id, field, before } of selected)
          if (current.get(id)?.[field] !== before || other(id, field)) throw Error(retry);
        for (const { id, field, value } of selected) current.get(id)[field] = value;
        changed();
        ctx.status('Contacts applied to your draft. Save changes to confirm.');
      });
    } catch (error) {
      if (!destroyed) ctx.alert(error.message);
    } finally {
      refreshing = false;
      contactsButton.disabled = paused();
    }
  }
  function editPD() {
    const { id, revision, pdPeriods } = ctx.plan;
    const dialog = modal('PD periods per week');
    const input = dialog.field('Periods per PLT or IMP', pdPeriods, 'number');
    input.min = '0';
    input.step = '0.5';
    input.required = true;
    const hint = el('small');
    input.oninput = () => {
      hint.textContent = input.validity.valid
        ? 'Two PLT or IMP groups add ' + 2 * input.valueAsNumber + ' periods per week. Each group counts once.'
        : '';
    };
    input.oninput();
    dialog.add(hint);
    dialog.submit('Save', async () => {
      if (destroyed || ctx.plan?.id !== id) throw Error('Reopen the Plan.');
      await ctx.mutate('pdperiods', { id, revision, periods: input.valueAsNumber });
      syncRows();
      ctx.status('PD periods saved');
    });
    dialog.show();
    input.select();
  }
  if (isSpecific) page.classList.add('specific-grid');
  if (kind === 'plts') page.classList.add('plt-grid');
  if (isLoad) page.classList.add('load-grid');
  if (isMembership || isLoad || isType || isSplit || isSpecific) get('add').hidden = true;
  function editor(row, key) {
    const box = document.createElement('div');
    const suffix = isSplit ? ' for ' + row.label : isLoad ? ' for ' + row.level : ' for row ' + order(row);
    box.className = 'class-editor';
    if (isExclusion && key === 'teacherId') {
      const select = document.createElement('select');
      select.setAttribute('aria-label', 'Teacher' + suffix);
      select.add(new Option(teachers.length ? 'Choose…' : 'No teachers yet', ''));
      for (const teacher of teachers) select.add(new Option(teacher.label, teacher.id));
      box.append(enhanceStaffSelect(select));
    } else if (cross(key)) {
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.className = 'exclude-level';
      input.setAttribute('aria-label', 'Exclude ' + key + suffix);
      box.append(input);
    } else if (isFactor && key === 'targets') factorPicker(box, ctx.plan, suffix);
    else if (isMembership) {
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.setAttribute('aria-label', row.label + ' · ' + names[key]);
      box.append(input);
    } else if ((isSplit && key === 'enabled') || key === 'employment' || key === 'imp') {
      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.setAttribute('role', 'switch');
      toggle.setAttribute('aria-label', (isGroup || key === 'imp' ? names[key] : 'Fortnight') + suffix);
      box.append(toggle, document.createElement('small'));
    } else if (key in names) {
      const input = document.createElement('textarea');
      input.rows = 1;
      input.spellcheck = false;
      input.setAttribute('aria-label', names[key] + suffix);
      box.append(input);
    } else {
      const formed = document.createElement('input');
      formed.type = 'checkbox';
      formed.setAttribute('aria-label', key.toUpperCase() + ' formed' + suffix);
      const select = document.createElement('select');
      select.setAttribute('aria-label', key.toUpperCase() + ' ability' + suffix);
      for (const value of ability) select.add(new Option(value, value));
      box.append(formed, select);
    }
    syncEditor(box, read(row, key), paused() || !!other(row.id, key));
    return box;
  }

  function syncEditor(box, value, disabled) {
    const control = box.firstElementChild;
    if (isSpecific) return syncSpecific(box, value, disabled);
    if (isMembership || control.classList.contains('exclude-level')) control.checked = value;
    else if (control.getAttribute('role') === 'switch') {
      control.checked = value;
      box.lastElementChild.textContent = kind === 'plts' ? (value ? 'IMP' : 'PLT') : isGroup
        ? value
          ? 'Yes'
          : 'No'
        : value
          ? 'On · fortnight'
          : 'Off · weekly repeat';
    } else if (control.type === 'radio') control.checked = control.value === value;
    else if (control.type === 'checkbox') {
      if (control.checked !== (value !== null)) control.checked = value !== null;
      const select = box.lastElementChild;
      if (select.value !== (value || '')) select.value = value || '';
      select.disabled = disabled || !control.checked;
    } else if (control.value !== value) control.value = value;
    control.disabled = disabled;
  }

  function other(id, field) {
    return ctx.locks.find(
      (lock) =>
        lock.planId === planId && lock.rowId === id && lock.field === field && lock.clientId !== ctx.clientId,
    );
  }

  function unlock() {
    if (!held) return;
    const { row, field } = held;
    held = null;
    ctx.unlock(row, field);
  }

  grid.addEventListener('pointerdown', (event) => {
    // Some browsers do not focus checkboxes on click. Always acquire the cell first.
    if (event.target.matches('.class-editor input')) event.target.focus({ preventScroll: true });
  });
  grid.addEventListener('focusin', (event) => {
    const cell = event.target.closest('td[data-row]');
    if (!cell || !event.target.closest('.class-editor')) return;
    const { row } = cell.dataset;
    const field = fieldOf(cell);
    if (held?.row === row && held.field === field) return;
    unlock();
    if (paused() || other(row, field) || !ctx.lock(row, field)) {
      event.target.blur();
      return;
    }
    held = { row, field };
  });
  grid.addEventListener('focusout', (event) => {
    const cell = event.target.closest('td[data-row]');
    if (isExclusion && event.relatedTarget?.closest?.('[data-staff-search]')) return;
    if (cell && !cell.contains(event.relatedTarget)) unlock();
  });
  // Spreadsheet pastes must never turn an entire range into one name.
  grid.addEventListener('paste', (event) => {
    const field = event.target.closest('td[data-field]')?.dataset.field;
    if (!field || !event.target.matches('textarea, input[type=text]')) return;
    if (field === 'notes' || field === 'remarks') return;
    const text = event.clipboardData?.getData('text/plain');
    if (!text || !/[\t\r\n]/.test(text)) return;
    event.preventDefault();
    const value = text.replace(/\r?\n$/, '');
    if (/[\t\r\n]/.test(value)) {
      ctx.status('Paste one cell at a time. For multiple cells use Export Blank, then Import Excel.');
      return;
    }
    // Excel can include one trailing row terminator for a single cell.
    const input = event.target;
    if (input.disabled || input.readOnly || !value) return;
    input.setRangeText(value, input.selectionStart, input.selectionEnd, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  grid.onkeydown = (event) => {
    if ((isTeacher || isExclusion || isFactor || isGroup) && event.target.closest('[data-field=notes]'))
      return;
    if (isSplit && event.target.closest('[data-field=remarks]')) return;
    if (event.key === 'Enter' && !event.isComposing && event.target.matches('textarea')) {
      event.preventDefault();
      event.target.blur();
    }
  };
  grid.oninput = (event) => {
    const target = event.target;
    const cell = target.closest('td[data-row]');
    if (!cell || !target.closest('.class-editor')) return;
    const { row: id } = cell.dataset;
    const field = fieldOf(cell);
    const row = rows.find((item) => item.id === id);
    // A native select can emit input without focus. Acquire the usual cell lock first.
    if (((isTeacher && field === 'status') || isSpecific) && target.matches('select') && document.activeElement !== target)
      target.focus({ preventScroll: true });
    if (paused() || other(id, field) || held?.row !== id || held.field !== field) {
      paint();
      return;
    }
    if (isTeacher) {
      const box = cell.firstElementChild;
      if (field === 'appointmentId') Object.assign(row, box.readRoles());
      else write(row, field, box.read ? box.read() : target.value);
      if (['appointmentId', 'employmentIds'].includes(field) && row.manualOffload === '')
        row.manualOffload = 'auto';
      changed(cell);
      return;
    }
    const value = isSpecific
      ? readSpecific(cell.firstElementChild, field)
      : cross(field) || isMembership || target.getAttribute('role') === 'switch'
        ? target.checked
        : target.type === 'checkbox'
          ? target.checked
            ? ''
            : null
          : target.value;
    if (isSpecific && field === 'staffDevt' && value && row.teaching) {
      if (other(row.id, 'teaching')) {
        paint();
        return ctx.alert('Teaching Subj is being edited. Try again when it is free.');
      }
      row.teaching = false;
    }
    write(row, field, value);
    changed(cell);
    if (isSpecific && target.type === 'checkbox') table.compact();
  };

  function remember() {
    try {
      if (edits.length) sessionStorage.setItem(key, JSON.stringify(edits));
      else sessionStorage.removeItem(key);
      storageWarning = false;
    } catch {
      storageWarning = true;
    }
  }

  // Replay only this editor's changes against the latest saved rows.
  const undo = [],
    redo = [];
  function checkpoint() {
    const next = changes(base, rows);
    if (JSON.stringify(next) === JSON.stringify(edits)) return;
    undo.push(edits);
    if (undo.length > 50) undo.shift();
    redo.length = 0;
    edits = next;
  }
  function replay(from, to) {
    if (paused() || !from.length) return;
    try {
      const target = from.at(-1);
      const next = applyChanges(base, target);
      to.push(edits);
      from.pop();
      edits = target;
      rows = next;
      remember();
      mount();
    } catch (error) {
      ctx.alert('Cannot replay draft changes. ' + error.message);
    }
  }
  get('undo').onclick = () => replay(undo, redo);
  get('redo').onclick = () => replay(redo, undo);
  function changed(cell) {
    checkpoint();
    remember();
    paint(cell);
  }

  function reviewFieldChanges() {
    if (!isVenue && !isTeacher) return false;
    const host=get('field-review');
    host.hidden=true;
    host.replaceChildren();
    if (!edits.length) return false;
    const saved=new Map(base.map(row=>[row.id,row]));
    for (const edit of edits) {
      if (edit.deleted || edit.added) continue;
      const row=saved.get(edit.id);
      if (!row) continue;
      for (const [key,value] of Object.entries(edit.values)) {
        if (!fieldConflict(row,key,value,edit.original)) continue;
        const choose=keep=>{
          if (paused() || !host.isConnected || !edits.includes(edit)) return;
          const current=savedRows().find(r=>r.id===edit.id);
          if (!current || current[key]!==row[key]) return update();
          const next=edits.map(e=>e===edit
            ? {...edit,original:{...edit.original,[key]:row[key]},
                values:{...edit.values,[key]:keep ? value : row[key]}} : e);
          const merged=applyChanges(base,next);
          undo.push(edits);
          redo.length=0;
          rows=merged;
          edits=next;
          edits=changes(base,rows);
          remember();
          mount();
        };
        if (host.hidden) {
          host.hidden=false;
          host.append(el('strong','Another planner changed the same field. Review before saving.'));
        }
        const group=el('div');
        const use=button('Use saved',()=>choose(false));
        const keep=button('Keep mine',()=>choose(true));
        use.disabled=keep.disabled=paused();
        const name = isTeacher ? row.ttbName || row.basicName : row.unit;
        const label = isTeacher ? teacherFields[key] : venueLabels[key];
        const display = raw => {
          if (typeof raw === 'boolean') return raw ? 'Yes' : 'No';
          if (!raw) return 'Blank';
          const list = { appointmentId:'appointments', actingIds:'appointments',
            employmentIds:'employment', subjectIds:'subjects' }[key];
          if (!isTeacher || !list) return raw;
          const choices = new Map(teacherCatalog(ctx.plan)[list].map(item=>[item.id,shortName(item)]));
          return ids(raw).map(id=>choices.get(id) || 'No longer listed').join(', ');
        };
        group.append(el('strong',name+' · '+label),
          el('span','Saved · '+display(row[key])),el('span','Mine · '+display(value)),use,keep);
        host.append(group);
      }
    }
    return !host.hidden;
  }

  function paint(editedCell) {
    if (isTeacher) refreshNames(rows, ctx.plan);
    const issues = errors(rows, names);
    const dirty = edits.length > 0;
    ctx.refreshPending(dirty || !!recovery, kind);
    counts.forEach((el, index) => {
      const count = String(rows.filter((row) => row.levels[index] !== null).length);
      if (el.textContent !== count) el.textContent = count;
    });
    get('recovery').hidden = !recovery;
    const conflicts=reviewFieldChanges();
    get('save').disabled = paused() || !dirty || !!issues.length || conflicts;
    get('discard').disabled = !dirty || busy;
    get('undo').disabled = paused() || !undo.length;
    get('redo').disabled = paused() || !redo.length;
    if (contactsButton) {
      contactsButton.hidden = ctx.user.role !== 'admin';
      pullButton.hidden = contactsButton.hidden;
      pullButton.disabled = paused() || dirty || refreshing;
      pullButton.title = dirty ? 'Save or discard edits before pulling Contacts.' : '';
      lastPull.hidden = ctx.user.role === 'user';
      lastPull.textContent = pullLabel(ctx.state?.contactPulls?.[planId]);
      linkButton.hidden = contactsButton.hidden || ctx.state?.published?.id === planId;
      linkButton.disabled = paused() || dirty || refreshing || rows.length >= 500;
      linkButton.title = dirty ? 'Save or discard edits before adding a contact.' : '';
      contactsButton.disabled = paused() || refreshing;
    }
    if (pdButton) {
      pdButton.disabled = paused();
      pdButton.textContent = 'PD periods per week · ' + ctx.plan.pdPeriods;
    }
    get('add').disabled = paused() || rows.length >= 500;
    get('add').title = rows.length >= 500 ? 'Maximum of 500 rows' : '';
    get('count').hidden = !issues.length;
    get('count').textContent = issues.length + (issues.length === 1 ? ' error' : ' errors');
    get('note').textContent = !ctx.online
      ? 'Connection lost. Editing and saving are paused.'
      : storageWarning
        ? 'Browser storage is unavailable. Keep this tab open to protect your edits.'
        : '';
    const list = get('errors');
    if (!issues.length) list.hidden = true;
    get('count').setAttribute('aria-expanded', String(!list.hidden));
    list.replaceChildren(
      ...issues.map((issue) => {
        const button = document.createElement('button');
        button.textContent = issue.label;
        button.onclick = () => {
          table.reveal(issue.id, issue.key);
          get('restore').hidden = false;
          paint();
        };
        return button;
      }),
    );
    const byId = new Map(rows.map((row) => [row.id, row]));
    if (!editedCell)
      for (const b of grid.querySelectorAll('[data-remove]'))
        b.disabled = paused() || rowLocked(byId.get(b.dataset.remove));
    // Only duplicate checks need to repaint other rows during input.
    let cells;
    if (isSplit) {
      const affected = editedCell ? [editedCell.parentElement] : grid.querySelectorAll('tbody tr');
      for (const tr of affected) paintSplit(tr, byId.get(tr.cells[0].dataset.row));
      cells = (editedCell?.parentElement ?? grid).querySelectorAll('td:has(> .class-editor)');
    } else if (isTeacher) {
      cells = grid.querySelectorAll('td:has(> .class-editor)');
      const duplicates = new Set(issues.filter((e) => e.key === 'ttbName').map((e) => e.id));
      for (const cell of grid.querySelectorAll('td[data-field=ttbName]')) {
        const r = byId.get(cell.dataset.row);
        if (cell.textContent !== r.ttbName) cell.textContent = r.ttbName;
        cell.setAttribute('aria-invalid', String(duplicates.has(r.id)));
      }
    } else if (isExclusion) {
      cells = grid.querySelectorAll('td:has(> .class-editor)');
      for (const cell of grid.querySelectorAll('td[data-field=status]')) {
        const row = byId.get(cell.dataset.row);
        const status = exclusionStatus(row, ctx.plan);
        if (cell.textContent !== status) cell.textContent = status;
      }
    } else if (isFactor || !editedCell || (isSpecific && editedCell.dataset.field === 'staffDevt')) cells = grid.querySelectorAll('td:has(> .class-editor)');
    else if (
      isMembership ||
      isSpecific ||
      (isGroup && ['employment', 'notes'].includes(editedCell.dataset.field))
    )
      cells = [editedCell];
    else if (isVenue && editedCell.dataset.field === 'unit')
      cells = grid.querySelectorAll('td[data-field="unit"]');
    else if (!isVenue && !isLoad && editedCell.dataset.field in names)
      cells = grid.querySelectorAll('td[data-field="name"],td[data-field="short"]');
    else cells = [editedCell];
    const invalid = new Map(issues.map((item) => [item.id + ':' + item.key, item]));
    for (const cell of cells) {
      const box = cell.firstElementChild;
      const { row: id } = cell.dataset;
      const field = fieldOf(cell);
      const lock = other(id, field);
      if (lock) cell.dataset.editor = alias(lock.email);
      else delete cell.dataset.editor;
      const error = invalid.get(id + ':' + field);
      if (error) cell.setAttribute('aria-invalid', 'true');
      else cell.removeAttribute('aria-invalid');
      box.firstElementChild.setAttribute('aria-invalid', String(!!error));
      box.title = error?.label || '';
      const value = read(byId.get(id), field);
      if (box.sync) {
        box.sync(value, paused() || !!lock, byId.get(id));
        continue;
      }
      if (isLoad) {
        cell.dataset.color = loadColour(value);
        cell.dataset.load = value === '' ? 'blank' : normalLoad(value) === '0' ? 'zero' : '';
      }
      if (isSplit)
        box.firstElementChild.setAttribute('aria-label', names[field] + ' for ' + byId.get(id).label);
      syncEditor(
        box,
        value,
        paused() || !!lock || (isSpecific && field === 'teaching' && byId.get(id).staffDevt) || (isSplit && field.startsWith('f') && !byId.get(id).enabled),
      );
    }
  }

  function importRows(matrix) {
    if (paused()) throw new Error('Reconnect and finish draft recovery before importing.');
    if (isTeacher) return importTeachers(matrix, rows, ctx, other);
    if (isExclusion) return importExclusions(matrix, rows, ctx.plan, other);
    if (isFactor) return importFactors(matrix, rows, ctx.plan, other);
    if (isMembership) return importMemberships(matrix, rows, fields, other);
    if (isSpecific) return importSpecifics(matrix, rows, other);
    if (isSplit) return importSplits(matrix, rows, columns, other);
    // Match submitted rows to the underlying sheet, independent of filters or view order.
    if (!isVenue) {
      const keyed = new Map();
      for (const cells of matrix) {
        const key = cells[0];
        if (keyed.has(key)) throw Error('Duplicate ' + columns[0].label + ' ' + key + '.');
        if (
          isLoad
            ? !rows.some((r) => r.level === key)
            : !/^[1-9]\d*$/.test(key) || Number(key) > (isType ? rows.length : 500)
        )
          throw Error('Check ' + columns[0].label + ' in the workbook.');
        keyed.set(key, cells);
      }
      const count =
        isType || isLoad ? rows.length : Math.max(rows.length, ...Array.from(keyed.keys(), Number));
      matrix = Array.from({ length: count }, (_, i) => {
        const row = rows[i];
        const cells = keyed.get(isLoad ? row.level : String(i + 1));
        if (cells) return cells;
        if (!row) throw Error('Include Order ' + (i + 1) + ' before adding later rows.');
        return null;
      });
    }
    if (isType) {
      return rows.map((row, i) => {
        const cells = matrix[i];
        if (!cells) return row;
        if (columns.slice(0, 3).some((col, j) => cells[j] !== col.value(row)))
          throw Error('Check Order and subject names in row ' + (i + 1) + '.');
        const flags = cells.slice(3).map((v) => v.toLowerCase());
        if (flags.some((v) => v && v !== 'yes') || flags.filter(Boolean).length !== 1)
          throw Error('Enter Yes in exactly one type column for row ' + (i + 1) + '.');
        const mode = Object.keys(modes)[flags.indexOf('yes')];
        if (mode !== row.mode && other(row.id, 'mode')) throw Error('Row ' + (i + 1) + ' is being edited.');
        return { ...row, mode };
      });
    }
    if (isLoad) {
      const next = rows.map((row, index) => {
        const cells = matrix[index];
        if (!cells) return row;
        const result = { ...row };
        fields.forEach((field, i) => {
          const value = normalLoad(cells[i + 1]);
          if (value === null)
            throw Error(
              row.level + ' · ' + names[field] + ' · Enter a whole number, half period, n/a or blank.',
            );
          if (value !== row[field] && other(row.id, field))
            throw Error(row.level + ' · ' + names[field] + ' is being edited.');
          result[field] = value;
        });
        return result;
      });
      return next;
    }
    if (isVenue) {
      // Match by unit, never by a sorted workbook's position.
      const imported = matrix.map(venueValues);
      const existing = new Map(rows.map((r) => [unitKey(r.unit), r]));
      if (existing.size !== rows.length) throw Error('Resolve duplicate unit numbers first.');
      const updates = new Map(imported.map((r) => [unitKey(r.unit), r]));
      if (updates.size !== imported.length) throw Error('Duplicate unit number in the workbook.');
      const next = rows.map((row) => {
        const replacement = updates.get(unitKey(row.unit));
        if (!replacement) return row;
        for (const field of fields)
          if (row[field] !== replacement[field] && other(row.id, field))
            throw Error(row.unit + ' is being edited. Try again later.');
        return { ...replacement, id: row.id };
      });
      for (const row of imported)
        if (!existing.has(unitKey(row.unit))) next.push({ ...row, id: crypto.randomUUID() });
      if (next.length > 500) throw Error('The venue list can contain up to 500 rows.');
      const [issue] = errors(next, names);
      if (issue) throw Error(issue.label);
      return next;
    }

    if (matrix.length > 500) throw new Error('The ' + singular + ' list can contain up to 500 rows.');
    const next = matrix.map((cells, index) => {
      if (!cells) return rows[index];
      const [position, name, short, ...values] = cells;
      const label = 'Row ' + (index + 1);
      if (cells.length !== columns.length || String(position).trim() !== String(index + 1)) {
        throw new Error(label + ' must match its fixed Order. Use Export All as the template.');
      }
      const type = kind === 'plts' ? (short || '').trim().toUpperCase() : '';
      if (type && !['PLT', 'IMP'].includes(type)) throw Error(label + ' · Choose PLT or IMP.');
      const tag = isGroup ? values[0].trim().toLowerCase() : '';
      if (isGroup && !['', 'yes', 'no'].includes(tag))
        throw Error(label + ' · Enter Yes or No for employment tag.');
      const result = {
        ...(isGroup ? { employment: tag === 'yes', notes: values[1] } : {}),
        id: rows[index]?.id || crypto.randomUUID(),
        name,
        ...(kind === 'plts' ? { imp: type ? type === 'IMP' : rows[index] ? !!rows[index].imp : true } : { short }),
        ...(levels.length
          ? {
              levels: values.map((cell, i) => {
                const value = String(cell).trim().toUpperCase();
                if (!value) return null;
                if (value === 'YES') return '';
                if (ability.includes(value)) return value;
                throw new Error(label + ', P' + (i + 1) + ' must be blank, Yes, HA, MA or LA.');
              }),
            }
          : {}),
      };
      for (const field of fields) {
        const lock = other(result.id, field);
        if (lock && read(result, field) !== read(rows[index], field)) {
          throw new Error(label + ' is being edited by ' + alias(lock.email) + '. Try again after the edit.');
        }
      }
      return result;
    });
    const invalid = errors(next, names);
    if (invalid.length) throw new Error(invalid.map((item) => item.label).join('. '));
    return next;
  }

  const generated = isMembership || isLoad || isType || isSplit || isSpecific;
  function rowLocked(row) {
    return ctx.locks.some(
      (l) =>
        l.planId === planId &&
        l.clientId !== ctx.clientId &&
        (l.rowId === row.id ||
          (kind === 'groups' && l.field === row.id) ||
          (kind === 'subjects' && (l.field === row.id || l.rowId.endsWith(':' + row.id)))),
    );
  }
  function deleteRow(row) {
    if (paused() || rowLocked(row) || !rows.includes(row)) return;
    const label = isTeacher
      ? row.ttbName || 'new teacher'
      : isExclusion
        ? teacherName(row) || 'row ' + order(row)
        : isFactor
          ? targetText(row.targets, factorOptions)
          : row.label || row.level || row.unit || row.short || row.name || 'row ' + order(row);
    const message =
      kind === 'subjects'
        ? 'Delete ' + label + ' and its loads, type, specifics and fortnight settings from this Plan?'
        : isGroup || kind === 'appointments'
          ? 'Delete ' + label + ' and its group memberships from this Plan?'
          : 'Delete ' + label + ' from this Plan?';
    if (!confirm(message + ' Save changes to confirm.')) return;
    unlock();
    rows.splice(rows.indexOf(row), 1);
    changedAfterRemoval();
  }
  function changedAfterRemoval() {
    checkpoint();
    remember();
    mount();
  }
  const deleteColumn = {
    key: 'delete',
    label: 'Delete',
    render(row) {
      const b = button('Delete', () => deleteRow(row), 'danger');
      b.dataset.remove = row.id;
      return b;
    },
  };
  const keyedSource = !generated && !isVenue && !isTeacher && !isFactor && !isExclusion;
  function stageImport(matrix, replaceAll) {
    const keys = new Set();
    const input = matrix.map((cells) => {
      if (!keyedSource || !cells.rowId) return cells;
      const i = rows.findIndex((r) => r.id === cells.rowId);
      if (i < 0) throw Error('Unknown row ID. Use a blank template to import across plans.');
      return [String(i + 1), ...cells.slice(1)];
    });
    const next = importRows(input);
    if (!replaceAll) return next;
    if (keyedSource) for (const cells of input) keys.add(next[Number(cells[0]) - 1].id);
    else if (isTeacher) {
      for (const cells of input) {
        const id = cells[9];
        const row = rows.find((r) =>
          id ? r.staffId === id : cells[0] && r.ttbName.toLowerCase() === cells[0].toLowerCase(),
        );
        if (row) keys.add(row.id);
      }
    } else {
      for (const cells of input) {
        const value = isVenue ? unitKey(cells[0]) : cells[0].trim().toLowerCase();
        const found = next.find((r) =>
          isVenue ? unitKey(r.unit) === value : columns[0].value(r).trim().toLowerCase() === value,
        );
        if (!found) throw Error('Check the first column before replacing rows.');
        keys.add(found.id);
      }
    }
    const existing = new Set(rows.map((r) => r.id));
    if (rows.some((row) => !keys.has(row.id) && rowLocked(row))) throw Error('An omitted row is in use.');
    const kept = next.filter((row) => keys.has(row.id) || !existing.has(row.id));
    if (kept.length !== input.length) throw Error('Check workbook row identities before replacing rows.');
    return kept;
  }
  function mount() {
    unlock();
    table?.destroy();
    get('restore').hidden = true;
    if (isTeacher) refreshNames(rows, ctx.plan);
    const canDelete = !generated && (!isTeacher || ctx.user.role === 'admin');
    table = sheet(grid, {
      key,
      columns: canDelete ? [...columns, deleteColumn] : columns,
      rows,
      defaultOrder: isTeacher ? teacherOrder(ctx.plan) : undefined,
    });
    const mounted = table;
    let preview;
    get('excel').replaceChildren(
      excelButtons({
        name: title,
        allowReplace: canDelete,
        rowIds: keyedSource,
        maxRows: isSplit ? 3000 : 500,
        hint:
          (isTeacher
            ? 'Leave TTb Name and any ID blank for new teachers. Use Ag. before an acting appointment and semicolons for multiple choices.'
            : isExclusion
              ? 'Match Teacher by timetable name. Use X to exclude, blank to clear. Status is calculated.'
              : isFactor
                ? 'Use Appointment: AE or Group: SL. Percentages use 30 for 30%.'
                : isMembership
                  ? 'Match appointment short names. Use Yes to check, No or blank to clear.'
                  : isGroup
                    ? 'Use Order to match rows. Enter Yes or No for employment tag.'
                    : isSpecific
                      ? 'Use Yes or No for Teaching Subj?, Specialist and Staff Devt. Staff Devt turns teaching off. Enter MTL for a suffix, 20% or 15 periods for offload.'
                      : isSplit
                        ? 'Use P1 EL format. Enter On or Off. Leave totals blank.'
                        : isType
                          ? 'Match Order and names. Enter Yes in one type column.'
                          : isLoad
                            ? 'Use P1 to P6 in Level.'
                            : isVenue
                              ? 'Match venues by unit number.'
                              : kind === 'plts' ? 'Enter PLT or IMP. Blank retains existing type and defaults new groups to IMP.' : 'Use Order to match rows. Add new rows in sequence.') +
          ' Omitted rows stay unchanged. Blank cells in supplied rows clear values.',
        rows,
        columns,
        sheet: table,
        validate(matrix, replaceAll) {
          const next = stageImport(matrix, replaceAll);
          preview = JSON.stringify(rows);
          return next.map((row, i) => columns.map((c) => (c.key === 'order' ? String(i + 1) : c.value(row))));
        },
        async onImport(matrix, replaceAll) {
          if (mounted !== table || preview !== JSON.stringify(rows))
            throw new Error(title + ' changed. Preview the workbook again.');
          const next = stageImport(matrix, replaceAll);
          if (replaceAll) {
            rows = next;
            changedAfterRemoval();
          } else replace(next);
          imported = true;
          ctx.status('Workbook applied to your draft. Save changes to confirm.');
        },
      }),
    );
    paint();
  }

  // Update existing controls in place so editing never reapplies a sort or filter.
  function replace(next) {
    for (let i = 0; i < rows.length; i++) Object.assign(rows[i], next[i]);
    const refit = next.length > rows.length && !table.visibleRows().length;
    for (const row of next.slice(rows.length)) {
      rows.push(row);
      table.append(row);
    }
    changed();
    if (refit || isSpecific) table.compact();
  }

  get('add').onclick = () => {
    if (isMembership || isLoad || isType || isSplit || isSpecific || paused() || rows.length >= 500) return;
    const row = blank();
    rows.push(row);
    table.append(row);
    if (table.visibleRows().length === 1) table.compact();
    changed();
    const input = grid.querySelector(
      'td[data-row="' + row.id + '"][data-field="' + identifier + '"] :is(textarea,select)',
    );
    if (input?.closest('td').dataset.row === row.id) input.focus();
  };
  get('compact').onclick = () => table.compact();
  get('columns').onclick = (event) => table.columnsMenu(event.currentTarget);
  get('count').onclick = () => {
    get('errors').hidden = !get('errors').hidden;
    paint();
  };
  get('restore').onclick = () => {
    table.restore();
    get('restore').hidden = true;
    paint();
  };
  get('resume').onclick = () => {
    try {
      const restored=JSON.parse(recovery);
      const next = applyChanges(base, restored);
      if (isVenue) edits=restored;
      recovery = null;
      rows = next;
      changedAfterRemoval();
    } catch (error) {
      ctx.alert('Could not restore these changes. ' + error.message);
    }
  };
  function reset() {
    imported = false;
    undo.length = redo.length = 0;
    ctx.alert?.();
    recovery = null;
    edits = [];
    remember();
    base = structuredClone(savedRows());
    if (isExclusion) {
      teachers = teacherOptions(ctx.plan);
      columns = makeColumns();
    }
    if (isFactor) {
      factorOptions = optionsFor(ctx.plan);
      columns = makeColumns();
    }
    if (isMembership || isLoad) {
      names = isMembership ? groupLabels(ctx.plan) : loadLabels(ctx.plan.subjects);
      fields = Object.keys(names);
      columns = makeColumns();
    }
    if (isType || isSpecific) {
      catalogue = ctx.plan.subjects;
      columns = makeColumns();
    }
    rows = structuredClone(base);
    mount();
  }
  get('forget').onclick = reset;
  get('discard').onclick = () => {
    if (!busy && confirm('Discard all your unsaved ' + singular + ' changes for this plan?')) reset();
  };
  get('save').onclick = async () => {
    if (paused() || !edits.length || errors(rows, names).length || reviewFieldChanges()) return;
    if (kind === 'classes') {
      const affected = (ctx.plan.ip?.rows ?? []).filter(
        (r) =>
          r.classId &&
          (r.venueId ||
            Object.keys(r.teachers).length ||
            ctx.plan.ip.rows.some((t) => t.level === r.level && t.classIds.includes(r.classId))) &&
          rows.find((c) => c.id === r.classId)?.levels[Number(r.level[1]) - 1] == null,
      );
      if (
        affected.length &&
        !confirm(
          'Remove IP assignments, venue and TG links for ' +
            affected.map((r) => rowName(ctx.plan, r)).join(', ') +
            '?',
        )
      )
        return;
    }
    const clearUnavailable =
      isLoad &&
      (ctx.plan.ip?.rows ?? []).some((row) => {
        const fields = [row.subjectId, ...Object.keys(row.teachers || {})];
        for (const a of ctx.plan.ip.assignments || []) if (a.rowId === row.id) fields.push(a.subjectId);
        return (row.levels ?? [row.level]).some((level) => {
          const load = rows.find((r) => r.level === level);
          return fields.some((id) => id && normalLoad(load?.[id]) === 'n/a');
        });
      });
    if (clearUnavailable && !confirm('Remove linked assignments and TGs for unavailable subjects?')) return;
    let clearAssignmentsRevision;
    if (isTeacher) {
      const plan = ctx.plan;
      const removes = affectedByStatus(plan);
      const status = new Map(rows.map((row) => [row.id, row.status]));
      const affected = base.filter((t) => status.has(t.id) && removes(t, status.get(t.id)));
      if (affected.length) {
        if (
          !confirm(
            'Clear affected deployment assignments and any inactive reporting links for ' +
              affected.map((t) => t.ttbName).join(', ') +
              '?',
          )
        )
          return;
        clearAssignmentsRevision = ctx.plan.revision;
      }
    }
    busy = true;
    unlock();
    paint();
    try {
      await ctx.mutate(kind, {
        clearAssignmentsRevision,
        clearUnavailable,
        imported,
        id: planId,
        ...((isTeacher || isVenue) && {revision:ctx.plan.revision}),
        ...(!generated ? { removals: edits.filter((e) => e.deleted) } : {}),
        ...(isTeacher || isVenue || generated
          ? { edits: edits.filter((e) => !e.deleted) }
          : { base, [kind]: rows }),
      });
      if (destroyed) {
        // A user may have navigated away while the save completed. Only clear the submitted draft.
        try {
          if (sessionStorage.getItem(key) === JSON.stringify(edits)) sessionStorage.removeItem(key);
          ctx.refreshPending();
        } catch {
          /* Storage was unavailable. */
        }
        return;
      }
      reset();
      ctx.status(title + ' saved.');
    } catch (error) {
      if (!destroyed) ctx.alert(title + ' were not saved. ' + error.message);
    } finally {
      busy = false;
      if (!destroyed) update();
    }
  };

  function update() {
    try {
      syncRows();
    } catch (error) {
      get('save').disabled = true;
      ctx.alert(error.message + ' Your draft remains in this tab. Discard changes to reload.');
    }
  }
  function syncRows() {
    if (destroyed || ctx.plan?.id !== planId) return;
    if (!ctx.online) unlock();
    if ((isType || isSpecific) && !busy && JSON.stringify(catalogue) !== JSON.stringify(ctx.plan.subjects)) {
      catalogue = ctx.plan.subjects;
      base = structuredClone(savedRows());
      rows = applyChanges(base, edits);
      columns = makeColumns();
      mount();
      return;
    }
    if (isTeacher && !busy && teacherStamp !== teacherSources()) {
      const current = savedRows();
      rows = applyChanges(current, edits);
      base = current;
      teacherStamp = teacherSources();
      columns = makeColumns();
      mount();
      return;
    }
    if (isExclusion && !busy && JSON.stringify(teachers) !== JSON.stringify(teacherOptions(ctx.plan))) {
      const current = structuredClone(savedRows());
      rows = applyChanges(current, edits);
      base = current;
      teachers = teacherOptions(ctx.plan);
      columns = makeColumns();
      mount();
      return;
    }
    if (isFactor && !busy && JSON.stringify(factorOptions) !== JSON.stringify(optionsFor(ctx.plan))) {
      factorOptions = optionsFor(ctx.plan);
      base = structuredClone(savedRows());
      rows = applyChanges(base, edits);
      columns = makeColumns();
      mount();
      return;
    }
    if ((isMembership || isLoad) && !busy) {
      const labels = isMembership ? groupLabels(ctx.plan) : loadLabels(ctx.plan.subjects);
      if (JSON.stringify(names) !== JSON.stringify(labels)) {
        names = labels;
        fields = Object.keys(names);
        columns = makeColumns();
        base = structuredClone(savedRows());
        rows = applyChanges(base, edits);
        mount();
        return;
      }
    }
    const current = savedRows();
    if (!busy && JSON.stringify(base) !== JSON.stringify(current)) {
      const next = applyChanges(current, edits);
      base = structuredClone(savedRows());
      if ((!edits.length && !held) || (isMembership && rows.some((row, i) => row.label !== next[i]?.label))) {
        rows = next;
        mount();
      } else if (rows.every((row, i) => row.id === next[i]?.id)) {
        replace(next);
      } else {
        rows = next;
        mount();
        changed();
      }
    } else paint();
  }

  try {
    recovery = sessionStorage.getItem(key);
  } catch {
    storageWarning = true;
  }
  mount();
  return {
    update,
    dirty: () => !!recovery || !!edits.length,
    destroy() {
      destroyed = true;
      unlock();
      table.destroy();
      page.remove();
    },
  };
}
