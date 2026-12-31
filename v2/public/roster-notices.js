// Duty directions use only the published Class / TG label and period.
// Store exact filters. Do not turn a typo or an unmatched level into a wildcard.
import { button, el, modal } from './ui.js';
import { actions, confirmAction } from './suite-calendar-ui.js';

const choices = (values, max, valid) => Array.isArray(values) &&
  values.length <= max && new Set(values).size === values.length && values.every(valid);
const plain = (s, limit) => typeof s === 'string' && s === s.trim() && !!s &&
  s.length <= limit && !/[\u0000-\u001f\u007f]/.test(s);
const keys = ['id', 'text', 'enabled', 'levels', 'periods', 'classes'];

export function validateCustomInstructions(rows) {
  if (!Array.isArray(rows) || rows.length > 50 || JSON.stringify(rows).length > 60000)
    throw Error('Use up to 50 short directions.');
  const ids = new Set();
  for (const r of rows) {
    if (!r || Object.keys(r).some(k => !keys.includes(k)) ||
      !plain(r.id, 64) || !/^[a-z0-9_-]+$/i.test(r.id) || ids.has(r.id) ||
      typeof r.enabled !== 'boolean' || !plain(r.text, 500) ||
      !choices(r.levels, 6, n => Number.isInteger(n) && n >= 1 && n <= 6) ||
      !choices(r.periods, 17, n => Number.isInteger(n) && n >= 0 && n <= 16) ||
      !choices(r.classes, 100, value => plain(value, 120)))
      throw Error('Check the levels, periods, class names and message.');
    ids.add(r.id);
  }
  return rows;
}

export function applies(rule, row) {
  const name = String(row.className || '').trim();
  const level = Number(name.match(/^(?:P(?:rimary)?\s*)?([1-6])(?!\d)/i)?.[1]);
  return (!rule.periods.length || rule.periods.includes(row.period)) &&
    (!rule.levels.length || rule.levels.includes(level)) &&
    (!rule.classes.length || rule.classes.some(value => name.toLowerCase() === value.toLowerCase()));
}

export function directions(rules, row) {
  return (rules || []).filter(r => r.enabled && applies(r, row)).map(r => r.text);
}

function checks(label, start, end, values) {
  const group = el('fieldset', null, 'ops-inline-checks');
  group.append(el('legend', label));
  for (let i = start; i <= end; i++) {
    const line = el('label', null, 'check');
    const input = el('input');
    input.type = 'checkbox';
    input.value = String(i);
    input.checked = values.includes(i);
    line.append(input, 'P' + i);
    group.append(line);
  }
  return group;
}

export function customNotices(ui, ctx, date, render) {
  const rules = ctx.data.customInstructions || [];
  const rows = ctx.data.published?.[date] || [];
  const persist = async next => {
    await ctx.save({ customInstructions: validateCustomInstructions(next) });
    render();
  };
  function edit(current) {
    const rule = current || { id: crypto.randomUUID(), text: '', levels: [], periods: [], classes: [], enabled: false };
    const dialog = modal('Relief directions', true);
    const levels = checks('Primary levels', 1, 6, rule.levels);
    const periods = checks('Periods', 0, 16, rule.periods);
    dialog.add(el('p', 'Leave a filter blank for all. Selected filters must all match.'), levels, periods);
    const classes = dialog.field('Classes or TGs, separated by commas', rule.classes.join(', '));
    classes.placeholder = '1C, 2H';
    const message = dialog.field('Instructions for relief teachers', rule.text);
    message.maxLength = 500;
    message.required = true;
    const enabled = dialog.field('Apply on future publications', '', 'checkbox');
    enabled.checked = rule.enabled;
    const preview = el('p', null, 'hint');
    preview.setAttribute('role', 'status');
    dialog.add(preview);
    const picks = field => [...field.querySelectorAll('input:checked')].map(input => Number(input.value));
    const read = () => ({
      id: rule.id, text: message.value.trim(), levels: picks(levels), periods: picks(periods),
      classes: [...new Set(classes.value.split(',').map(v => v.trim()).filter(Boolean))],
      enabled: enabled.checked,
    });
    function showMatches() {
      const filter = read();
      const matches = rows.filter(r => r.coverStaffId && applies(filter, r));
      preview.textContent = 'Preview for ' + date + ' · ' + matches.length + ' published duties' +
        (matches.length ? ' · ' + matches.slice(0,8).map(r => r.className + ' P' + r.period).join(', ') : '') +
        '. Saving sends nothing. Publishing can send WhatsApp updates to assigned teachers.';
    }
    for (const input of [levels, periods, classes]) input.oninput = showMatches;
    showMatches();
    dialog.submit('Save directions', () => {
      const row = read();
      return persist(current ? rules.map(r => r === current ? row : r) : [...rules, row]);
    });
    dialog.show();
  }
  ui.tools.append(button('Add directions', () => edit(), 'primary'));
  ui.tools.after(el('p', 'Active rules apply when you publish. Only matching relief teachers see them. Changes require a new publication.', 'hint'));
  ui.render('Custom Notifications', rules.map(r => ({
    ...r, status: r.enabled ? 'On' : 'Off',
    filters: [
      r.levels.length ? 'Levels ' + r.levels.join(', ') : 'All levels',
      r.periods.length ? 'Periods ' + r.periods.join(', ') : 'All periods',
      r.classes.join(', ') || 'All classes and TGs',
    ].join(' · '),
  })), [
    ['status','Status'], ['filters','Applies to'], ['text','Instructions'],
    ['actions','Actions', row => actions(
      button('Edit', () => edit(rules.find(r => r.id === row.id))),
      button(row.enabled ? 'Pause' : 'Activate', () => confirmAction(
        row.enabled ? 'Pause directions?' : 'Activate directions?',
        'This affects future publications. Current duties stay unchanged.',
        row.enabled ? 'Pause' : 'Activate',
        () => persist(rules.map(r => r.id === row.id ? { ...r, enabled: !r.enabled } : r)))),
      button('Remove', () => confirmAction('Remove directions?', 'Earlier publications keep their instructions.',
        'Remove', () => persist(rules.filter(r => r.id !== row.id)))),
    )],
  ]);
}
