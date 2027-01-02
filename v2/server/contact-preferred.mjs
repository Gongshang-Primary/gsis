import { Problem, string } from './classes.mjs';

export function preferredValue(raw) {
  const value = string(raw, 150);
  if (/[\x00-\x1f\x7f]/.test(value)) throw new Problem('Use one line for your preferred name.');
  return value;
}
