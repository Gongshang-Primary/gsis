// aSc joins an explicit class and group with a middle dot. A single label
// from the combined editor field is ambiguous, so keep it in both views.
export function membership(lesson) {
  const label = (lesson.className || '').trim();
  if (lesson.groupOnly === true) return ['', label];
  const separator = label.indexOf(' · ');
  return separator < 0 ? [label, ''] :
    [label.slice(0, separator).trim(), label.slice(separator + 3).trim()];
}

// The Class / TG field keeps legacy memberships in order before the
// teaching group. A comma inside the group does not create a class.
export function classNames(lesson) {
  return membership(lesson)[0].split(',').map(s=>s.trim()).filter(Boolean);
}
// Whitespace after a comma is optional. Keep the source spelling in
// recovery files but compare the actual members and group when matching.
export function classLabel(lesson) {
  return [classNames(lesson).join(', '),membership(lesson)[1]].filter(Boolean).join(' · ');
}
export function validMembership(row) {
  if (typeof row.className!=='string' || row.className.length>120) return false;
  if (row.groupOnly!==undefined)
    return row.groupOnly===true && !row.mat && !row.recess && !!row.className.trim() &&
      row.className===row.className.trim() && !row.className.includes(' · ');
  if (!row.className) return !row.recess && row.mat!=='class';
  const [base,group]=membership(row), members=base.split(',').map(s=>s.trim());
  return members.every(Boolean) && !group.includes(' · ') &&
    new Set(classKeys(row)).size===members.length &&
    (!row.recess || members.length===1 && !group);
}
export function classKeys(lesson) {
  return classNames(lesson).map(className=>classKey({className}));
}
export function sharesClass(a,b) {
  const names=classKeys(a);
  return classKeys(b).some(name=>names.includes(name));
}

// Recess belongs to the whole class, including each explicitly linked group.
export function classKey(lesson) {
  return membership(lesson)[0].normalize('NFKC').replace(/\s+/g,' ').toLowerCase();
}
export function matchesClass(lesson,label) {
  if (lesson.groupOnly) return false;
  const target={className:label};
  return membership(target)[1] || classNames(target).length>1 ? classLabel(lesson)===classLabel(target) : sharesClass(lesson,target);
}
