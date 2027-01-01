// aSc joins an explicit class and group with a middle dot. A single label
// from the combined editor field is ambiguous, so keep it in both views.
export function membership(lesson) {
  const label = (lesson.className || '').trim();
  const separator = label.indexOf(' · ');
  return separator < 0 ? [label, ''] :
    [label.slice(0, separator).trim(), label.slice(separator + 3).trim()];
}
