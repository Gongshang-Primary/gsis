// aSc joins an explicit class and group with a middle dot. A single label
// from the combined editor field is ambiguous, so keep it in both views.
export function membership(lesson) {
  const label = (lesson.className || '').trim();
  const separator = label.indexOf(' · ');
  return separator < 0 ? [label, ''] :
    [label.slice(0, separator).trim(), label.slice(separator + 3).trim()];
}

// Recess belongs to the whole class, including each explicitly linked group.
export function classKey(lesson) {
  return membership(lesson)[0].normalize('NFKC').replace(/\s+/g,' ').toLowerCase();
}
export function matchesClass(lesson,label) {
  const target={className:label};
  return membership(target)[1] ? lesson.className===label : classKey(lesson)===classKey(target);
}
