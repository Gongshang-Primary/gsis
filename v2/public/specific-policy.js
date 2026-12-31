import { pd } from './development.js';
export const specificFields = {
  teaching: 'Teaching Subj?',
  specialist: 'Specialist',
  suffix: 'Append to name',
  offload: 'Offload',
  family: 'Specialist family',
  staffDevt: 'Staff Devt',
};
export const emptySpecific = { teaching: true, specialist: false, suffix: null, offload: null, family: null, staffDevt: false };
export const specificDefaults = subject => pd(subject) ? { ...emptySpecific, staffDevt: true, teaching: false } : emptySpecific;
export const isSpecificFlag = (key) => typeof emptySpecific[key] === 'boolean';
export function specificRows(plan) {
  return plan.subjects.map((s, i) => ({
    id: s.id,
    order: String(i + 1),
    label: s.short || s.name || 'Subject ' + (i + 1),
    name: s.name,
    ...specificDefaults(s),
    ...plan.specifics?.[s.id],
  }));
}
export function specificError(field, value) {
  if (isSpecificFlag(field)) return typeof value === 'boolean' ? '' : 'Choose Yes or No.';
  if (value === null) return '';
  if (typeof value !== 'string') return 'Enter a value.';
  if (field === 'family')
    return value.trim() && value.length <= 80 && !/[\0\r\n]/.test(value)
      ? ''
      : 'Enter a family name up to 80 characters.';
  if (field === 'suffix')
    return value.trim() && value.length <= 200 && !/[()\r\n\0]/.test(value)
      ? ''
      : 'Enter a suffix without parentheses, up to 200 characters.';
  if (/^\d+(?:\.\d+)?%$/.test(value) && Number(value.slice(0, -1)) <= 100) return '';
  if (/^\d+(?:\.(?:0|5)0*)? periods$/.test(value) && Number.isSafeInteger(parseFloat(value) * 2)) return '';
  return 'Enter 0 to 100 percent or a nonnegative weekly cap in whole or half periods.';
}
export function specificErrors(rows) {
  return rows.flatMap((row) =>
    Object.keys(specificFields).flatMap((key) => {
      const reason = specificError(key, row[key]);
      return reason ? [{ id: row.id, key, label: row.label + ' · ' + reason }] : [];
    }),
  );
}
export const suffixLabel = (value) => (value === null ? '' : '(' + value.trim() + ')');
