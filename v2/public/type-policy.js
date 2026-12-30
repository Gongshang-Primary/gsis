export const modes = { class: 'Class only', tg: 'TG only', both: 'Both' };

export function permitsSubject(plan, subjectId, target) {
  if (target !== 'class' && target !== 'tg') return false;
  const mode = plan.types.find((row) => row.id === subjectId)?.mode;
  return mode === 'both' || mode === target;
}
