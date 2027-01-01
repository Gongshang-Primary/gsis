// The source and the dated selection share an immutable import ID. This
// checksum catches accidental damage or crossed storage parts. Authorisation
// is checked by the caller. Receipts also compare the full reviewed source.
import {checkSource,sourceText} from '../public/roster-source-pattern.js';

export function sourceEvidence(id,base,text,slots) {
  let checksum=2166136261;
  function add(value) {
    for (let i=0;i<value.length;i++) checksum=Math.imul(checksum^value.charCodeAt(i),16777619);
  }
  const {staffIds,names,nameDate,weekParity,maxPeriod,days}=base;
  add(JSON.stringify([id,staffIds,names,nameDate,weekParity,maxPeriod]));
  for (const day of days) add(JSON.stringify(day));
  add(text);
  return {version:1,slots,units:text.length,checksum:checksum>>>0};
}

export function validateSavedPattern(id,base,source) {
  if (base.sourceEvidence===undefined && source===undefined) return; // Dated imports remain valid.
  const {names,staffIds,sourceEvidence:record}=base;
  if (!record || !source || !Array.isArray(names) || names.length!==staffIds.length ||
      names.some(name=>typeof name!=='string' || !name.trim()) || new Set(staffIds).size!==staffIds.length)
    throw Error('Missing source timetable or teacher links.');
  const text=sourceText(source);
  checkSource(source,base);
  const expected=sourceEvidence(id,base,text,source.slots.length);
  if (JSON.stringify(record)!==JSON.stringify(expected)) throw Error('Source timetable has changed.');
}
