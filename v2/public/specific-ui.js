import { specificFields, isSpecificFlag, specificErrors, suffixLabel } from './specific-policy.js';
import { el } from './ui.js';

export function specificColumns() {
  return [
    { key: 'order', label: 'Order', value: (r) => r.order },
    {
      key: 'label',
      label: 'Subject',
      pin: true,
      value: (r) => r.label,
      render(row) {
        const span = el('span', row.label);
        span.title = row.name;
        return span;
      },
    },
    ...Object.entries(specificFields).map(([key, label]) => ({
      key,
      label,
      tooltip:
        key === 'family'
          ? 'Use the same name to combine specialist subjects. Select at least one family member as Specialist and tag teachers manually.'
          : key === 'staffDevt'
            ? 'Counts assigned periods toward occupancy only. Turns Teaching Subj off. Excluded from school demand like PD.'
            : undefined,
      value: (r) =>
        key === 'family'
          ? (r.family ?? '')
          : isSpecificFlag(key)
            ? r[key]
              ? 'Yes'
              : 'No'
            : key === 'suffix'
              ? suffixLabel(r.suffix)
              : (r.offload ?? ''),
      render(row) {
        const box = el('div', null, 'class-editor specific-choice');
        if (key === 'family') {
          const input = el('input');
          input.type = 'text';
          input.setAttribute('aria-label', label + ' for ' + row.label);
          box.append(input);
          box.sync = (value, disabled) => {
            input.disabled = disabled;
            if (input.value !== (value ?? '')) input.value = value ?? '';
          };
          return box;
        }
        const toggle = el('input');
        toggle.type = 'checkbox';
        toggle.setAttribute('role', 'switch');
        toggle.setAttribute('aria-label', label + ' for ' + row.label);
        box.append(toggle, el('small'));
        if (!isSpecificFlag(key)) {
          const detail = el('div', null, 'specific-detail');
          if (key === 'offload') {
            const select = el('select');
            select.setAttribute('aria-label', 'Offload method for ' + row.label);
            select.add(new Option('Percentage', '%'));
            select.add(new Option('Max weekly TTB periods', ' periods'));
            detail.append(select);
          }
          const input = el('input');
          input.type = 'text';
          input.setAttribute(
            'aria-label',
            (key === 'suffix' ? 'Suffix' : 'Offload value') + ' for ' + row.label,
          );
          if (key === 'suffix') {
            input.placeholder = 'MTL';
            detail.append('(', input, ')');
          } else {
            input.inputMode = 'decimal';
            detail.append(input, el('span'));
          }
          box.append(detail);
        }
        syncSpecific(box, row[key], false);
        return box;
      },
    })),
  ];
}
export function readSpecific(box, key) {
  if (key === 'family') return box.firstElementChild.value || null;
  const enabled = box.firstElementChild.checked;
  if (isSpecificFlag(key)) return enabled;
  if (!enabled) return null;
  const input = box.querySelector('input[type=text]');
  return key === 'suffix'
    ? input.value.replace(/^\(([^()]*)\)$/, '$1')
    : input.value + box.querySelector('select').value;
}
export function syncSpecific(box, value, disabled) {
  const [toggle, status, detail] = box.children;
  const enabled = detail ? value !== null : value;
  toggle.checked = enabled;
  toggle.disabled = disabled;
  status.textContent = enabled ? 'Yes' : 'No';
  if (!detail) return;
  detail.hidden = !enabled;
  const select = detail.querySelector('select');
  let raw = value ?? '';
  if (select) {
    select.disabled = disabled;
    select.value = raw.endsWith(' periods') ? ' periods' : '%';
    detail.lastElementChild.textContent = select.value === '%' ? '%' : '';
    raw = raw.slice(0, -select.value.length);
  }
  const input = detail.querySelector('input');
  input.disabled = disabled;
  if (input.value !== raw) input.value = raw;
}
export function importSpecifics(matrix, rows, other) {
  const next = rows.slice(),
    seen = new Set();
  for (const [order, label, teaching, flag, suffix, offload, family, devt = ''] of matrix) {
    const row = rows[Number(order) - 1];
    if (!row || row.order !== order || row.label !== label || seen.has(order))
      throw Error('Match each Order and Subject once.');
    seen.add(order);
    if (!/^(yes|no)?$/i.test(teaching)) throw Error('Use Yes or No for Teaching Subj?');
    if (!/^(yes|no)?$/i.test(flag)) throw Error('Use Yes or No for Specialist.');
    if (!/^(yes|no)?$/i.test(devt)) throw Error('Use Yes or No for Staff Devt.');
    const staffDevt = devt ? devt.toLowerCase() === 'yes' : row.staffDevt;
    const result = {
      ...row,
      staffDevt,
      teaching: staffDevt ? false : teaching ? teaching.toLowerCase() === 'yes' : row.teaching,
      specialist: flag.toLowerCase() === 'yes',
      suffix: suffix ? suffix.replace(/^\(([^()]*)\)$/, '$1') : null,
      offload: offload.toLowerCase() || null,
      family: family || null,
    };
    const [issue] = specificErrors([result]);
    if (issue) throw Error(issue.label);
    for (const key of Object.keys(specificFields))
      if (row[key] !== result[key] && other(row.id, key)) throw Error(label + ' is being edited.');
    next[Number(order) - 1] = result;
  }
  return next;
}
