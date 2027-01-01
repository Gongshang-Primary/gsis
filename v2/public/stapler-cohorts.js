// These labels belong to the plan. They never establish an operational
// form, supervision slot, class room or staffing requirement.
import {legacyClassKey,validClasses} from './stapler-classes.js';

export function validFormLevels(forms,custom=[]) {
  if (!Array.isArray(forms) || forms.length>1000) return false;
  const excluded=new Set(custom.map(legacyClassKey));
  return forms.every(f=>f && Number.isInteger(f.level) && f.level>=1 && f.level<=6 &&
    Object.keys(f).every(k=>k==='name' || k==='level') &&
    typeof f.name==='string' && !/[;/]/.test(f.name) && !excluded.has(legacyClassKey(f.name))) &&
    validClasses(forms.map(f=>f.name),1000);
}

// An explicit empty list is evidence too. Only older plans with no
// catalogue can fall back to compact labels such as Pri 4A and P4B.
export function recessLevel({formLevels,customClasses=[]}={}) {
  const excluded=new Set(customClasses.map(legacyClassKey));
  const known=formLevels && new Map(formLevels.map(f=>[legacyClassKey(f.name),f.level]));
  return name=>{
    const key=legacyClassKey(name);
    if (excluded.has(key)) return;
    if (known) return known.get(key);
    const match=/^(?:(?:primary|pri|p)\s*)?([1-6])\s*[a-z]{1,2}$/i.exec(name.trim());
    if (match && !key.endsWith('tg')) return Number(match[1]);
  };
}

// Importing a timetable can add planning forms. It cannot relabel any
// established form or turn an existing custom class into a form.
export function combinedForms(current,incoming,custom,represented) {
  if (incoming===undefined) return current;
  const indexed=new Map((current || []).map(f=>[legacyClassKey(f.name),f]));
  const supplied=new Set(incoming.map(f=>legacyClassKey(f.name)));
  for (const [key,form] of indexed) if (represented.has(key) && !supplied.has(key))
    throw Error('This file omits the form level for '+form.name+'. Review the class list before importing.');
  for (const form of incoming) {
    const key=legacyClassKey(form.name);
    const existing=indexed.get(key);
    if (existing && existing.level!==form.level)
      throw Error('The form level for '+existing.name+' differs from this plan. Review the file before importing.');
    if (!existing) indexed.set(key,form);
  }
  const forms=[...indexed.values()];
  if (!validFormLevels(forms,custom)) throw Error('Check the form levels and custom class names before importing.');
  return forms;
}
