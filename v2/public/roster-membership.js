// aSc joins an explicit class and group with a middle dot. A standalone
// group needs groupOnly to distinguish it from a class with the same name.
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

// aSc timetable headings split commas, line breaks and semicolons. A slash
// can be part of a single source heading. Keep allocation identity separate.
export function timetableClasses(lesson) {
  return timetableHeadings(membership(lesson)[0]);
}
export function timetableHeadings(label) {
  return [...new Set(label.split(/[\n,;]+/).map(name=>name.trim()).filter(Boolean))];
}

// Imported Classic class fields accept commas, slashes and semicolons.
// Keep source labels intact in stored cards and published snapshots.
export function plannerClassNames(lesson) {
  if (lesson.tg || lesson.teachingGroup) return [];
  return membership(lesson)[0].split(/[\n,;/]+/).map(name=>name.trim()).filter(Boolean);
}
export const legacyClassKey=name=>name.trim().normalize('NFKC').toLowerCase()
  .replace(/^(?:primary|pri|p)\s*(?=[1-6])/,'').replace(/\s+/g,'');

// Resolve aliases only for planner views. Registered forms have priority,
// otherwise prefer the shortest observed spelling, independent of card order.
export function plannerClassMap(rows,known=[]) {
  const labels=new Map();
  for (const name of known) {
    const key=legacyClassKey(name);
    if (key && !labels.has(key)) labels.set(key,name);
  }
  const fixed=new Set(labels.keys());
  for (const row of rows) for (const name of plannerClassNames(row)) {
    const key=legacyClassKey(name), prior=labels.get(key);
    if (!fixed.has(key) && (!prior || name.length<prior.length || name.length===prior.length && name<prior))
      labels.set(key,name);
  }
  return labels;
}
export function plannerClasses(rows,known=[]) {
  return [...plannerClassMap(rows,known).values()].sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
}
export function resolvedClassNames(row,labels) {
  return [...new Set(plannerClassNames(row).map(name=>labels.get(legacyClassKey(name)) || name))];
}
export function plannerScope(row) {
  return JSON.stringify([plannerClassNames(row).map(legacyClassKey),membership(row)[1]]);
}

// Use the same timetable headings as Classic. A label alone does not
// establish group membership. Leave notice and class matching unchanged.
const groupOrder=new Intl.Collator('en',{numeric:true,sensitivity:'base'});
export function timetableGroup(lesson) {
  const [,group]=membership(lesson);
  return sourceGroup(lesson.subject,timetableClasses(lesson),group);
}
export function sourceGroup(subject,classes,group) {
  if (!group || /^(?:Form|PD|Duty|BLK|IMP)$/i.test(subject?.trim()) ||
      /^(?:EL|MA|SC|whole class|all|entire class|hall,?\s*class|\.)$/i.test(group)) return '';
  // Numbered language groups can draw from different classes on each day.
  if (/^(?:CL|ML|TL)\d+(?:\s|$)/i.test(group)) {
    const levels=new Set();
    for (const name of classes.flatMap(label=>label.split('/'))) {
      const match=/^(?:(?:primary|pri|p)\s*)?([1-6])(?=$|[^0-9])/i.exec(name.trim());
      if (match) levels.add('P'+match[1]);
    }
    if (levels.size) return [...levels].sort().join('/')+' · '+group;
  }
  const sorted=[...classes].sort((a,b)=>groupOrder.compare(a,b) || a.localeCompare(b,'en'));
  return (sorted.join('/') || 'Unspecified level')+' · '+group;
}

// Whitespace after a comma is optional. Keep the source spelling in
// recovery files but compare the actual members and group when matching.
export function classLabel(lesson,labels) {
  const members=labels ? resolvedClassNames(lesson,labels) : plannerClassNames(lesson);
  return [members.join(', '),membership(lesson)[1]].filter(Boolean).join(' · ');
}
// Native STAPLER stores the class list and teaching group separately.
export const lessonTextLimit=500;
export const classListLimit=120;
export const combinedLabelLimit=classListLimit+' · '.length+lessonTextLimit;
export function fitsMembership(row) {
  if (typeof row.className!=='string' || row.className.length>combinedLabelLimit) return false;
  const [classes,group]=membership(row);
  return classes.length<=classListLimit && group.length<=lessonTextLimit;
}
export function validMembership(row) {
  if (!fitsMembership(row)) return false;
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
  const names=new Set(plannerClassNames(a).map(legacyClassKey));
  return plannerClassNames(b).some(name=>names.has(legacyClassKey(name)));
}

// Recess belongs to the whole class, including each explicitly linked group.
export function classKey(lesson) {
  return membership(lesson)[0].normalize('NFKC').replace(/\s+/g,' ').toLowerCase();
}
export function matchesClass(lesson,label) {
  if (lesson.groupOnly) return false;
  const target={className:label};
  return membership(target)[1] || plannerClassNames(target).length>1 ? plannerScope(lesson)===plannerScope(target) : sharesClass(lesson,target);
}
