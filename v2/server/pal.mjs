import { Problem } from './classes.mjs';
export function requirePalAdmin(user) {
  if (user.role !== 'admin') throw new Problem('Administrator access required for PAL.', 403);
}
// Form teachers are derived, so removing a form assignment cannot leave a stale PAL entry.
export function palTeachers(plan, level, formTeachers, assigned = []) {
  const include = plan.palFormTeachers && ['P1', 'P2'].includes(level);
  return [...new Set([...assigned, ...(include ? formTeachers : [])].filter(Boolean))];
}
