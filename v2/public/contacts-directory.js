import { button, el } from './ui.js';
import { sheet } from './table.js';
import { excelButtons } from './excel.js';
import { buildContactVCard } from './contacts-vcard.js';

const baseLabels = {
  name: 'TTb Name',
  status: 'Status',
  statutoryName: 'Statutory Name',
  gsps: 'GSPS Email',
  icon: 'iCON Email',
  ces: 'CES Email',
  mobile: 'Mobile',
  ext: 'Ext',
  role: 'Roles',
  formTeacher: 'FT',
  birthday: 'Birthday',
  groups: 'Groups',
  employment: 'Employment',
  subject: 'Specialist',
  mk: 'School',
  levels: 'Levels',
  subjects: 'Subjects',
  dept: 'Dept',
  comm: 'Committees',
  cca: 'CCAs',
  plt: 'PLT',
  events: 'Events',
  duties: 'Duties',
};
const organisationKeys = ['dept', 'comm', 'cca', 'plt', 'events', 'duties'];
const fromPlan = new Set(['levels', 'subjects', 'formTeacher', ...organisationKeys]);
const multiValueKeys = new Set([...fromPlan, 'groups', 'role', 'employment', 'subject']);
const primaryLevels = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'];
const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const compare = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;
const mailKeys = ['gsps', 'icon', 'ces'];
const validEmail = (s) => /^[^@\s,;<>?]+@[^@\s,;<>?]+\.[^@\s,;<>?]+$/.test(s);
const tokens = (value) =>
  String(value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
const asLevel = (level) => 'P' + String(level).replace(/^P/i, '');
const asSubject = (s) => (s === 'Sci' ? 'Science' : s);
const classKey = (subject) => 'classes:' + subject;
const isClassKey = (key) => key.startsWith('classes:');
const planField = (key) => fromPlan.has(key) || isClassKey(key);
const labelFor = (key) => {
  if (!isClassKey(key)) return baseLabels[key];
  const subject = key.slice('classes:'.length);
  return Object.values(baseLabels).includes(subject) ? subject + ' classes' : subject;
};
const unique = (a) => [...new Set(a.filter(Boolean))].sort(compare);
const normal = (s) =>
  String(s)
    .trim()
    .toLowerCase()
    .replace(/(\d)\s+(?=\d)/g, '$1');
const views = new WeakMap();
function whatsapp(value) {
  let s = String(value || '').replace(/[\s()+.-]/g, '');
  if (s.startsWith('0065')) s = s.slice(4);
  else if (s.length === 10 && s.startsWith('65')) s = s.slice(2);
  return /^[89]\d{7}$/.test(s) ? 'https://wa.me/65' + s : '';
}
// Shared staff hierarchy. Role truth-table memberships take precedence over employment.
function staffRank(p) {
  return (p?.active === 'N' ? 1000 : 0) + appointmentRank(p);
}
function appointmentRank(p) {
  if (!p) return 90; // Unmatched application accounts follow known primary staff, before MK.
  const role = String(p.role || '').trim(),
    groups = new Set(p.groups || []),
    mods = new Set(tokens(p.employment));
  const oso = role === 'OSO' || mods.has('OSO');
  if (p.mk || groups.has('MK') || /^MK(?:\s|E$)/i.test(role)) {
    if (/^(MK\s+)?(?:Ctr Hd|Centre Head)$/i.test(role)) return 100;
    if (/^(MK\s+)?(?:Dy Ctr Hd|Deputy Centre Head)$/i.test(role)) return 101;
    if (/^(MK\s+)?(?:LH|Level Head)(?:\s|$)/i.test(role)) return 102;
    if (/^(MK\s+)?(?:ST|Senior Teacher)(?:\s|$)/i.test(role)) return 103;
    if (oso) return 106;
    if (mods.has('FAJT') || mods.has('CAJT')) return 105;
    return 104;
  }
  for (const [i, g] of ['SL', 'SC', 'SMC', 'TL'].entries()) if (groups.has(g)) return i;
  if (oso) return 8;
  if (mods.has('FAJT') || mods.has('CAJT')) return 5;
  if (mods.has('SRE')) return 6;
  const support = ['SC', 'SENO', 'Dentist', 'Library', 'DE', 'Sci Lab', 'Security Guard', 'OSO'];
  if (
    groups.has('Support') ||
    groups.has('SAT') ||
    support.some((m) => mods.has(m)) ||
    /^(AE|CSO|Recep|Counsellor|SC|(?:Snr )?SENO|Dentist|Library|DE|Sci Lab|Security)$/.test(role)
  )
    return 7;
  return 4;
}
export function compareStaff(a, b) {
  return (
    staffRank(a) - staffRank(b) ||
    String(a?.name || a?.email || '').localeCompare(String(b?.name || b?.email || ''), undefined, {
      numeric: true,
    }) ||
    String(a?.id || a?.email || '').localeCompare(String(b?.id || b?.email || ''))
  );
}

// The V2 directory is a display order only. Never infer access from a title.
const classOrder = ['gc', 'gt', 'p', 'rp', 'rs', 'i', 'd', 'e'];
function formRank(person) {
  let best = Infinity;
  for (const a of person.teachingAssignments || []) {
    if (a.subject !== 'FT' || !/^P?[1-6]$/i.test(a.level)) continue;
    const code = normal(a.groupName || '').replace(/^p?[1-6]\s*/, '');
    const index = classOrder.indexOf(code);
    const level = Number(asLevel(a.level).slice(1));
    best = Math.min(best, level * (classOrder.length + 1) + (index < 0 ? classOrder.length : index));
  }
  return best;
}
function directoryRank(p) {
  if (p.active === 'N' || p.status === 'Inactive') return 10;
  const groups = (p.groups || []).map(normal);
  const roles = [p.role, p.formalRole, p.eoApptLevel]
    .flatMap((value) => String(value || '').split(';'))
    .map((s) => normal(s).replace(/^ag\.?\s+/, ''));
  const has = (pattern) => roles.some((r) => pattern.test(r));
  if (p.mk === 'MK' || groups.includes('mk') || has(/^mk(?:e|\s|$)/)) {
    if (has(/^(mk )?(ctr hd|centre head)$/)) return 5;
    if (has(/^(mk )?(dy|deputy) (ctr hd|centre head)$/)) return 6;
    const mods = [...groups, ...tokens(p.employment).map(normal)].map((s) => s.replace(/^mk /, ''));
    if (mods.includes('oso') || has(/^(mk )?oso$/)) return 9;
    if (mods.includes('fajt') || has(/^(mk )?fajt$/)) return 8;
    return 7;
  }
  if (groups.includes('sl') || has(/^(sl|p|principal|vp|vice principal)(?:$|\s|\()/)) return 0;
  if (groups.includes('hod') || has(/^(hod|yh|ssd)(?:$|\s)/)) return 1;
  if (groups.includes('jnr kp') || has(/^(jnr kp|sh|lh|ayh)(?:$|\s)/)) return 2;
  return 3;
}
function compareDirectory(a, b) {
  const rank = directoryRank(a);
  return (
    rank - directoryRank(b) ||
    (rank === 3 && (formRank(a) - formRank(b) || compare(a.formTeacher, b.formTeacher))) ||
    compare(a.name, b.name) ||
    compare(a.id, b.id)
  );
}

// Keep class names paired with their FT level. Other lessons and TGs do not confer form responsibility.
function formOptions(person) {
  const assignments = (person.teachingAssignments || []).filter((a) => a.subject === 'FT');
  const levels = (person.ftLevels || []).map(asLevel);
  const options = new Set(levels);
  const names = tokens(person.formTeacher);
  for (const [i, a] of assignments.entries()) {
    const level = asLevel(a.level);
    options.add(level);
    const name = String(a.groupName ?? '').trim() || names[i];
    if (name) options.add(level + ' · ' + name);
  }
  if (!assignments.length) {
    names.forEach((name, i) => {
      const level = levels.length === 1 ? levels[0] : levels[i];
      if (level) options.add(level + ' · ' + name);
    });
  }
  return [...options];
}

// Only directory fields appear in search, clipboard, exports and details.
function directoryRow(p, state, keys) {
  const teaching = (p.teachingAssignments || []).map((a) => ({
    level: asLevel(a.level),
    subject: asSubject(a.subject),
  }));
  const levels = unique(teaching.map((a) => a.level));
  const subjects = unique(teaching.map((a) => a.subject));
  const classes = new Map();
  for (const a of p.teachingAssignments || []) {
    const subject = asSubject(a.subject);
    if (!subject || subject === 'FT') continue;
    const key = classKey(subject);
    if (!classes.has(key)) classes.set(key, []);
    // The older directory supplies only the published class or group label.
    classes.get(key).push(...(a.classNames ?? [a.groupName]));
  }
  const fields = {
    ...Object.fromEntries(keys.map((key) => [key, String(p[key] ?? '')])),
    ...Object.fromEntries(mailKeys.map((key) => [key, p.emails?.[key] || ''])),
    mobile: String(p.mobile || '')
      .replace(/\s/g, '')
      .replace(/^(\d{4})(\d{4})$/, '$1 $2'),
    groups: (p.groups || []).join(', '),
    birthday: [p.dayOfBirth, months[Number(p.monthOfBirth) - 1]].filter(Boolean).join(' '),
    mk: p.status === 'Inactive' && p.mk == null ? '' : p.mk || p.groups?.includes('MK') ? 'MK' : 'Primary',
    levels: levels.join(', '),
    subjects: subjects.join(', '),
  };
  const values = {
    groups: p.groups || [],
    role: String(p.role || '').split(/[;,]/).map((s) => s.trim()).filter(Boolean),
    levels,
    subjects,
    birthday: [months[Number(p.monthOfBirth) - 1]].filter(Boolean),
    formTeacher: formOptions(p),
  };
  for (const key of organisationKeys) {
    values[key] = (state.organisations?.[key] || [])
      .filter((g) => p.memberships?.[key]?.includes(g.id))
      .map((g) => g.name);
    fields[key] = unique(values[key]).join(', ');
  }
  const pairs = [];
  for (const key of keys) {
    if (!isClassKey(key)) continue;
    values[key] = unique(classes.get(key) || []);
    fields[key] = values[key].join(', ');
    for (const name of values[key]) pairs.push(name + ' ' + labelFor(key), labelFor(key) + ' ' + name);
  }
  const text = normal([...keys.map((k) => fields[k]), ...pairs].join(' | '));
  if (!state.deploymentAvailable)
    for (const key of fromPlan) fields[key] = state.deploymentPending ? 'Loading…' : 'Unavailable';
  // A comma in a person's name is part of that name. Only lists have separate choices.
  for (const key of keys) {
    values[key] ??= multiValueKeys.has(key) ? tokens(fields[key]) : fields[key] ? [fields[key]] : [];
  }
  return {
    id: p.id,
    name: p.name,
    person: p,
    inactive: p.active === 'N' || p.status === 'Inactive',
    teaching,
    fields,
    values,
    text,
  };
}

function matches(row, filters, available) {
  const { levels, subjects } = filters;
  if (levels || subjects) {
    // Only consider assignments that match both dimensions. With ALL on both,
    // every selected subject must be taught at every selected level.
    const eligible = row.teaching.filter(
      (a) =>
        (!subjects || subjects.values.includes(a.subject)) &&
        (!levels || levels.values.includes(a.level)),
    );
    if (!eligible.length) return false;
    if (levels?.all && subjects?.all) {
      if (
        !levels.values.every((level) =>
          subjects.values.every((subject) =>
            eligible.some((a) => a.level === level && a.subject === subject),
          ),
        )
      )
        return false;
    } else {
      if (levels?.all && !levels.values.every((level) => eligible.some((a) => a.level === level)))
        return false;
      if (subjects?.all && !subjects.values.every((subject) => eligible.some((a) => a.subject === subject)))
        return false;
    }
  }
  return Object.entries(filters).every(([key, { values, all }]) => {
    if (planField(key) && !available) return false;
    if (key === 'levels' || key === 'subjects') return true;
    const has = (value) => row.values[key]?.includes(value);
    return all ? values.every(has) : values.some(has);
  });
}

function filterPills(container, filters, edit, remove) {
  container.replaceChildren();
  for (const [key, { values, all }] of Object.entries(filters)) {
    const pill = el('span', null, 'directory-pill');
    const text = labelFor(key) + ' · ' + values.join(all ? ' AND ' : ' OR ');
    const change = button(text, () => edit(key));
    change.setAttribute('aria-label', 'Edit ' + labelFor(key));
    change.title = text;
    const clear = button('×', () => remove(key));
    clear.setAttribute('aria-label', 'Remove ' + labelFor(key));
    pill.append(change, clear);
    container.append(pill);
  }
}

function link(label, href) {
  const a = el('a', label);
  a.href = href;
  return a;
}
function display(row, key) {
  const value = row.fields[key];
  if (mailKeys.includes(key) && validEmail(value)) return link(value, 'mailto:' + value);
  if (key === 'mobile' && whatsapp(value)) {
    const a = link(value, whatsapp(value));
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.title = 'WhatsApp ' + row.name;
    return a;
  }
  return value;
}
const defaults = (phone) =>
  phone ? ['name', 'mobile', 'formTeacher'] : ['name', 'gsps', 'ces', 'mobile', 'formTeacher'];
function search(label, value = '') {
  const field = el('input');
  field.type = 'search';
  field.autocomplete = 'off';
  field.placeholder = label;
  field.setAttribute('aria-label', label);
  field.value = value;
  return field;
}
function check(text, checked, onChange) {
  const label = el('label');
  const input = el('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.onchange = () => onChange(input.checked);
  label.append(input, text);
  return label;
}

export function renderDirectory(root, state, { status, temp = false }) {
  const previous = views.get(root);
  if (previous?.state === state) {
    previous.refreshTeaching();
    return previous.destroy;
  }
  previous?.destroy();
  const keys = Object.keys(baseLabels).filter(
    (key) => !(temp && key === 'status') && (key !== 'duties' || state.organisations?.duties),
  );
  function subjectKeys() {
    if (!state.deploymentAvailable) return [];
    const people = [...(state.people || []), ...(state.inactivePeople || [])];
    const names = [...(state.subjectHeaders || []), ...people.flatMap((p) =>
      (p.teachingAssignments || []).map((a) => a.subject))];
    return unique(names.map(asSubject)).filter((s) => s !== 'FT').map(classKey);
  }
  keys.push(...subjectKeys());
  function classSearch(text) {
    const parts = text.trim().split(/\s+/);
    if (parts.length < 2) return;
    // Keep published subjects such as CCE EL intact in either word order.
    const code = /^[1-6]/.test(parts[0]) ? parts.shift() : parts.pop();
    if (!/^[1-6]\S+$/.test(code)) return;
    const subject = normal(parts.join(' '));
    const key = keys.find((k) => isClassKey(k) && normal(labelFor(k)) === subject);
    if (key) return { key, code };
  }
  function classHint(key, code) {
    if (!state.deploymentAvailable || !state.publishedClasses?.length || !isClassKey(key)) return;
    const query = code.trim();
    if (!/^[1-6]\S+$/.test(query)) return;
    const level = query[0];
    const classes = unique(state.publishedClasses.filter((v) => v.startsWith(level)));
    const exact = classes.find((v) => normal(v) === normal(query));
    if (exact) return '0 contacts for ' + exact + ' ' + labelFor(key) + '. Check filters and published assignments.';
    if (classes.length) return query + ' is missing from the published plan. P' + level + ' classes include ' + classes.join(', ') + '.';
  }
  const media = matchMedia('(max-width: 660px), (max-height: 500px) and (max-width: 950px)');
  const initial = defaults(media.matches);
  const settings = {
    query: '',
    inactive: false,
    filters: {},
    view: { hidden: keys.filter((k) => !initial.includes(k)), filters: {}, sort: null },
  };
  const { view } = settings;
  const rows = [...(state.people || []), ...(state.inactivePeople || [])]
    .sort(temp ? compareStaff : compareDirectory)
    .map((p) => directoryRow(p, state, keys));
  const area = el('div', null, 'directory');
  const bar = el('div', null, 'directory-bar');
  const tools = el('div', null, 'directory-tools');
  const chips = el('div', null, 'directory-chips');
  const count = el('span', null, 'muted');
  count.setAttribute('role', 'status');
  const grid = el('div');
  const empty = el('p', null, 'empty');
  empty.setAttribute('role', 'status');
  let target;
  const query = search('Search contacts', settings.query);
  const filterButton = button('+ Add filter', () => filtersDialog(), 'primary');
  const more = button(
    'Tools',
    () => {
      tools.classList.toggle('open');
      more.setAttribute('aria-expanded', String(tools.classList.contains('open')));
    },
    'directory-more',
  );
  more.setAttribute('aria-expanded', 'false');
  const clear = button(
    'Clear filters',
    () => {
      settings.query = query.value = '';
      target = undefined;
      settings.filters = {};
      view.filters = {};
      table.refresh();
    },
    'directory-clear',
  );
  const fileNotice = el('div', null, 'directory-file');
  fileNotice.setAttribute('role', 'status');
  const urls = new Map();
  function release(url) {
    clearTimeout(urls.get(url));
    URL.revokeObjectURL(url);
    urls.delete(url);
  }
  function clearFiles() {
    for (const url of urls.keys()) release(url);
    fileNotice.replaceChildren();
  }
  function download(person) {
    try {
      const file = buildContactVCard(person);
      const url = URL.createObjectURL(new Blob([file.text], { type: 'text/vcard;charset=utf-8' }));
      for (const [old, timer] of urls)
        if (!timer)
          urls.set(
            old,
            setTimeout(() => release(old), 60000),
          );
      urls.set(url, null);
      const retry = link('Download contact file', url);
      retry.download = file.filename;
      const help = el('details');
      help.append(
        el('summary', 'How to import'),
        el(
          'p',
          'Android · Contacts › Organize › Import from file. On iPhone, open the .vcf attachment in Mail or Messages. This is a copy. Repeated imports may create duplicates.',
        ),
      );
      fileNotice.replaceChildren(
        button('Close', clearFiles),
        retry,
        ' · Open in Contacts to review and save.',
        help,
      );
      retry.click();
    } catch (e) {
      status(e.message);
    }
  }
  window.addEventListener('pagehide', clearFiles);
  function panel(title) {
    const dialog = el('dialog', null, 'directory-dialog');
    const header = el('header');
    const content = el('div', null, 'directory-content');
    const footer = el('footer');
    header.append(
      el('h2', title),
      button('Close', () => dialog.close()),
    );
    dialog.setAttribute('aria-label', title);
    dialog.append(header, content, footer);
    dialog.onclose = () => dialog.remove();
    area.append(dialog);
    return { dialog, content, footer };
  }
  const limited = (row) => !temp && row.inactive && state.user.role !== 'admin';
  function details(row) {
    const { dialog, content, footer } = panel(row.name);
    const list = el('dl');
    for (const key of keys) {
      if (key === 'name' || !row.fields[key] || (!state.deploymentAvailable && planField(key))) continue;
      const dd = el('dd');
      dd.append(display(row, key));
      list.append(el('dt', labelFor(key)), dd);
    }
    content.append(list);
    if (limited(row)) {
      content.append(el('p', 'Only the name and role are available for inactive staff.', 'muted'));
      dialog.showModal();
      return;
    }
    const tel = whatsapp(row.fields.mobile)?.split('/').pop();
    if (tel) footer.append(link('Call', 'tel:+' + tel));
    footer.append(
      button(
        'Add contact',
        () => {
          dialog.close();
          download(row.person);
        },
        'primary',
      ),
    );
    dialog.showModal();
  }
  function cell(row, key) {
    if (key !== 'name') return display(row, key);
    const name = button(row.name, () => details(row), 'directory-name');
    name.title = 'View contact details';
    name.setAttribute('aria-haspopup', 'dialog');
    if (row.inactive) name.append(el('small', 'Inactive', 'sub'));
    else if (!['Y', 'N'].includes(row.person.active) && !row.person.status)
      name.append(el('small', 'Status unknown', 'sub'));
    return name;
  }
  const dataColumn = (key) => ({
    key,
    label: labelFor(key),
    value: (r) => r.fields[key],
    emptyFilterHint: isClassKey(key) ? (query) => classHint(key, query) : undefined,
    filterValues: multiValueKeys.has(key) || isClassKey(key)
      ? (r) => {
          if (planField(key) && !state.deploymentAvailable) return [];
          // The advanced FT picker also has level shortcuts. Here list only classes.
          return key === 'formTeacher' ? tokens(r.fields[key]) : r.values[key];
        }
      : undefined,
    pin: key === 'name',
    render: (r) => cell(r, key),
  });
  const dataColumns = keys.map(dataColumn);
  const columns = [
    {
      key: 'add',
      label: 'add',
      pin: true,
      render: (r) => {
        if (limited(r)) return '';
        const b = button('+', () => download(r.person), 'directory-add');
        b.title = 'Add ' + r.name + ' to contacts';
        b.setAttribute('aria-label', b.title);
        return b;
      },
    },
    ...dataColumns,
  ];
  function available(c) {
    return state.deploymentAvailable || !planField(c.key);
  }
  async function copyColumn(c) {
    if (!available(c) || !table.visibleColumns().includes(c)) return;
    const values = table.visibleRows().map(c.value).filter(Boolean);
    const lines = mailKeys.includes(c.key) ? [...new Set(values.filter(validEmail))] : values;
    try {
      if (lines.length) await navigator.clipboard.writeText(lines.join('\n'));
      status(lines.length ? 'Copied ' + lines.length + ' values.' : 'No values to copy.');
    } catch {
      status('Clipboard access blocked. Allow access and try again.');
    }
  }
  const copyButton = button('Copy column', () => {
    const { dialog, content } = panel('Copy column');
    for (const c of table.visibleColumns().filter((c) => c.value && available(c)))
      content.append(
        button(c.label, () => {
          dialog.close();
          return copyColumn(c);
        }),
      );
    dialog.showModal();
  });
  let records;
  function afterLayout(displayed, byRow) {
    records = byRow;
    for (const th of grid.querySelectorAll('th')) {
      const key = th.dataset.field;
      if (key === 'add') {
        th.textContent = 'add';
        continue;
      }
      if (view.hidden.includes(key)) continue;
      const c = dataColumns.find((column) => column.key === key);
      if (!available(c)) th.firstChild.disabled = true;
      const copy = button('📋', () => copyColumn(c), 'column-copy');
      copy.dataset.copy = key;
      copy.title = 'Copy shown ' + c.label;
      copy.setAttribute('aria-label', copy.title);
      th.append(copy);
    }
    filterPills(chips, settings.filters, filtersDialog, (key) => {
      delete settings.filters[key];
      table.refresh();
    });
    function chip(text, remove) {
      const b = button(text + ' ×', () => {
        remove();
        table.refresh();
      });
      b.setAttribute('aria-label', 'Remove ' + text);
      chips.append(b);
    }

    for (const key of Object.keys(view.filters))
      chip(labelFor(key) + ' · Sheet', () => delete view.filters[key]);
    updateSummary(displayed);
    area.classList.toggle(
      'directory-compact',
      keys.every((k) => view.hidden.includes(k) || ['name', 'mobile', 'formTeacher'].includes(k)),
    );
  }
  function updateSummary(displayed) {
    const total = rows.filter((r) => settings.inactive || !r.inactive).length;
    count.textContent = displayed.length + ' of ' + total;
    empty.hidden = displayed.length > 0;
    empty.textContent = (!displayed.length && target && classHint(target.key, target.code)) ||
      (total ? 'No matching contacts.' : 'No contacts available.');
    copyButton.disabled = !displayed.length;
    for (const copy of grid.querySelectorAll('.column-copy'))
      copy.disabled = !displayed.length || (!state.deploymentAvailable && planField(copy.dataset.copy));
    clear.hidden = !settings.query && !chips.childElementCount;
  }
  let extendColumns;
  function columnsDialog() {
    const { dialog, content, footer } = panel('Columns');
    const selected = new Set(keys.filter((k) => !view.hidden.includes(k)));
    const choices = el('div', null, 'directory-choices');
    const option = (k) => check(labelFor(k), selected.has(k), (yes) => (yes ? selected.add(k) : selected.delete(k)));
    extendColumns = (extra) => choices.append(...extra.map(option));
    dialog.addEventListener('close', () => { extendColumns = null; });
    function set(list) {
      selected.clear();
      list.forEach((k) => selected.add(k));
      choices.replaceChildren(...keys.map(option));
    }
    set([...selected]);
    content.append(
      button('Default', () => set(defaults(media.matches))),
      button('All', () => set(keys)),
      choices,
    );
    const error = el('span');
    footer.append(
      error,
      button(
        'Apply',
        () => {
          if (!selected.size) {
            error.textContent = 'Choose a column.';
            return;
          }
          view.hidden = keys.filter((k) => !selected.has(k));
          dialog.close();
          table.refresh();
        },
        'primary',
      ),
    );
    dialog.showModal();
  }
  let refreshFilters;
  function filtersDialog(initialKey) {
    const { dialog, content, footer } = panel('Filters');
    dialog.classList.add('directory-filters');
    const draft = structuredClone(settings.filters);
    const fields = [
      ...new Set([
        'levels',
        'subjects',
        'groups',
        'formTeacher',
        'role',
        ...organisationKeys,
        'employment',
        'subject',
        'mk',
        'birthday',
        ...keys,
      ]),
    ].filter((k) => keys.includes(k));
    const summary = el('div', null, 'directory-chips');
    const categories = el('div', null, 'directory-categories');
    const title = el('h3');
    const add = button('+ Add filter', () => choose());
    const head = el('div', null, 'directory-filter-head');
    head.append(title, add);
    const modes = el('div', null, 'directory-modes');
    modes.setAttribute('role', 'group');
    modes.setAttribute('aria-label', 'Match within this filter');
    const find = search('Find a value');
    const list = el('div', null, 'directory-values');
    const show = button(
      '',
      () => {
        settings.filters = draft;
        table.refresh();
        dialog.close();
      },
      'primary',
    );
    show.setAttribute('aria-live', 'polite');
    const reset = button('Reset choices', () => {
      for (const key of Object.keys(draft)) delete draft[key];
      choose();
    });
    const choices = new Map();
    let key, all;
    function setMode(useAll) {
      all = useAll;
      if (draft[key]) draft[key].all = all;
      update();
    }
    const anyButton = button('Match ANY', () => setMode(false));
    const allButton = button('Match ALL', () => setMode(true));
    modes.append(anyButton, allButton);
    function update() {
      filterPills(summary, draft, choose, (k) => {
        delete draft[k];
        if (k === key) choose(key);
        else update();
      });
      for (const [k, b] of choices) {
        b.disabled = planField(k) && !state.deploymentAvailable;
        b.classList.toggle('chosen', !!draft[k]);
      }
      anyButton.setAttribute('aria-pressed', String(!all));
      allButton.setAttribute('aria-pressed', String(!!all));
      const n = rows.filter((r) => visible(r, draft) && table.matchesColumns(r)).length;
      show.textContent = 'Show ' + n + (n === 1 ? ' contact' : ' contacts');
      reset.disabled = !Object.keys(draft).length;
    }
    function choice(value, label = value, level) {
      const option = check(label, draft[key]?.values.includes(value), (yes) => {
        const values = new Set(draft[key]?.values);
        // A whole level and a narrower selection from that level are alternatives.
        if (yes && level) {
          if (value === level) {
            for (const v of values) if (v.startsWith(level + ' · ')) values.delete(v);
          } else values.delete(level);
        }
        if (yes) values.add(value);
        else values.delete(value);
        if (values.size) draft[key] = { values: [...values], all };
        else delete draft[key];
        if (level) {
          for (const input of list.querySelectorAll('input')) input.checked = values.has(input.value);
        }
        update();
      });
      option.querySelector('input').value = value;
      return option;
    }
    function populate() {
      const options =
        key === 'birthday'
          ? months
          : key === 'levels'
            ? primaryLevels
            : unique([
                ...rows.filter((r) => settings.inactive || !r.inactive).flatMap((r) => r.values[key]),
                ...(key === 'subjects' ? (state.subjectHeaders || []).map(asSubject) : []),
                ...(state.organisations?.[key] || []).map((g) => g.name),
                ...(draft[key]?.values || []),
              ]);
      const query = normal(find.value);
      const results = options.filter((v) => normal(v).includes(query));
      if (key === 'formTeacher') {
        list.replaceChildren();
        for (const level of primaryLevels) {
          const prefix = level + ' · ';
          const classes = results.filter((v) => v.startsWith(prefix));
          const whole = 'All ' + level;
          if (!classes.length && !normal(whole).includes(query)) continue;
          const group = el('div', null, 'directory-form-level');
          group.append(
            choice(level, whole, level),
            ...classes.map((v) => choice(v, v.slice(prefix.length), level)),
          );
          list.append(group);
        }
      } else list.replaceChildren(...results.map((v) => choice(v)));
      if (!list.childElementCount) list.append(el('p', classHint(key, find.value) || 'No matching values.', 'muted'));
      list.scrollTop = 0;
      update();
    }
    function choose(k) {
      key = k;
      all = draft[k]?.all ?? false;
      title.textContent = k ? labelFor(k) : 'Choose a field';
      add.hidden = !k;
      categories.hidden = !!k;
      modes.hidden = !k;
      list.hidden = find.hidden = !k;
      find.placeholder = k === 'formTeacher' ? 'Find a class or level' : 'Find a value';
      find.value = '';
      if (k) populate();
      else update();
      content.scrollTop = 0;
      if (dialog.open) title.focus({ preventScroll: true });
    }
    title.tabIndex = -1;
    function addField(k) {
      const b = button(labelFor(k), () => choose(k));
      categories.append(b);
      choices.set(k, b);
    }
    fields.forEach(addField);
    find.oninput = populate;
    content.append(summary, head, categories, modes, find, list);
    footer.append(reset, show);
    function refresh(extra) {
      extra.forEach(addField);
      update();
    }
    refreshFilters = refresh;
    dialog.addEventListener('close', () => {
      if (refreshFilters === refresh) refreshFilters = null;
    });
    choose(initialKey);
    dialog.showModal();
  }
  function visible(r, filters) {
    return (
      (settings.inactive || !r.inactive) &&
      (target ? r.values[target.key].some((code) => normal(code) === normal(target.code)) :
        r.text.includes(normal(settings.query))) &&
      matches(r, filters, state.deploymentAvailable)
    );
  }
  query.oninput = () => {
    settings.query = query.value;
    target = classSearch(settings.query);
    updateSummary(table.refilter());
  };
  bar.append(query, filterButton, more, tools);
  const summary = el('div', null, 'directory-summary');
  summary.append(count, clear);
  const excelRows = rows.filter((r) => !r.inactive);
  if (state.inactivePeople || rows.some((r) => r.inactive))
    summary.append(
      check('Show inactive staff', settings.inactive, (v) => {
        settings.inactive = v;
        excelRows.splice(0, excelRows.length, ...rows.filter((r) => v || !r.inactive));
        table.refresh();
      }),
    );
  area.append(bar, summary, chips, fileNotice, grid, empty);
  root.replaceChildren(area);
  let table;
  function mountSheet() {
    table?.destroy();
    table = sheet(grid, {
      columns,
      rows,
      sessionView: view,
      omitFolded: true,
      includeRow: (r) => visible(r, settings.filters),
      afterLayout,
    });
    tools.replaceChildren(
      button('Compact', table.compact),
      button('Columns', columnsDialog),
      copyButton,
      excelButtons({ name: 'Contacts', rows: excelRows, columns, sheet: table }),
    );
  }
  mountSheet();
  // Adapt the default view on rotation without replacing custom column choices.
  function resize() {
    const before = defaults(!media.matches);
    if (keys.every((k) => view.hidden.includes(k) === !before.includes(k))) {
      const next = defaults(media.matches);
      view.hidden = keys.filter((k) => !next.includes(k));
    }
    table.refresh();
  }
  media.addEventListener('change', resize);
  function destroy() {
    media.removeEventListener('change', resize);
    table.destroy();
    clearFiles();
    window.removeEventListener('pagehide', clearFiles);
    area.remove();
    if (views.get(root)?.destroy === destroy) views.delete(root);
  }
  // v0.9 returns assignments after the directory. Keep typed filters, open dialogs
  // and keyboard focus intact as that second request resolves.
  function refreshTeaching() {
    const extra = subjectKeys().filter((key) => !keys.includes(key));
    keys.push(...extra);
    target = classSearch(settings.query);
    view.hidden.push(...extra);
    for (const key of extra) {
      const column = dataColumn(key);
      dataColumns.push(column);
      columns.push(column);
    }
    for (const [row, tr] of records) {
      Object.assign(row, directoryRow(row.person, state, keys));
      for (const cell of tr.cells) {
        const key = cell.dataset.field;
        if (planField(key)) cell.textContent = row.fields[key];
      }
    }
    if (extra.length) mountSheet();
    else table.refresh();
    extendColumns?.(extra);
    refreshFilters?.(extra);
  }
  views.set(root, { state, refreshTeaching, destroy });
  return destroy;
}
