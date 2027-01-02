// Both offline entry points need the same dated evidence. Select display
// fields explicitly. No planning notes, teacher links or workbook data.
import {validateBaselineRecess} from './roster-rules.js';
import {planTiming} from './stapler-times.js';

const levels=value=>structuredClone(validateBaselineRecess(value));
const form=({name,level,venue,suffix})=>({name,level,venue,suffix});
export function recessSnapshot(day) {
  const result={};
  if (day.baselineRecess) result.baselineRecess=levels(day.baselineRecess);
  if (day.appliedRecess && day.staplerDate===day.date) {
    const {version,forms,breaks,defaults,periodStarts}=day.appliedRecess;
    result.appliedRecess={version,forms:forms.map(form),
      breaks:breaks.map(({className,periods,defaultPeriods})=>({className,periods,defaultPeriods})),
      ...(defaults ? {defaults:levels(defaults)} : {})};
    if (breaks.some(b=>b.periods.length!==b.defaultPeriods.length)) {
      const starts=Array.from({length:17},(_,p)=>periodStarts?.[p]);
      planTiming({starts});
      result.appliedRecess.periodStarts=starts;
    }
  }
  return result;
}
