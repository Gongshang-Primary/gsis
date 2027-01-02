import { periods, schedule } from '../public/suite-roster-policy.js';

// A demand ID is stable across different absences. For each participant,
// retain the actual confirmed absences that formed this block, privately.
export function absenceBindings(day) {
  const byPeriod=new Map();
  for (const absence of day.absences) for (const period of periods(absence.periods)) {
    const key=absence.staff+':'+period;
    if (!byPeriod.has(key)) byPeriod.set(key,[]);
    byPeriod.get(key).push(absence.id);
  }
  return demand=>[...demand.absentStaffIds].sort().map(staff=>
    [staff,(byPeriod.get(staff+':'+demand.period) || []).sort()]);
}

export function boundTo(item,block) {
  if (!block || item.retiredAt) return false;
  if (item.absenceId && !block.bindings.some(([id,ids])=>id===item.from && ids.includes(item.absenceId)))
    return false;
  // Legacy items with no binding can continue only on their original block.
  // Release explicitly retires them before a block key can be reused.
  if (!item.bindings) return item.block===block.id;
  return item.bindings.length===block.bindings.length && item.bindings.every(([staff,ids],i)=>
    block.bindings[i][0]===staff && ids.some(id=>block.bindings[i][1].includes(id)));
}

export const sameBlock=(item,block)=>item.block===block.id && boundTo(item,block);

// Retain the actual period numbers while the dated draft is available.
// Historical staff views omit that draft. A second release can only
// subtract from the already retained commitments.
export function retainedAgreement(item,retainedRows,retiredAt,periods) {
  return {...item,status:'replaced',retiredAt:item.retiredAt || retiredAt,retainedRows,
    retainedPeriods:retainedRows.map(id=>periods.get(id))};
}

export const demandPeriods=state=>new Map(state.demands.map(d=>[d.id,d.period]));

// The request concerns one exact block and must never shrink silently. A
// teaching note can continue on untouched periods of the original lesson.
// New note IDs also invalidate queued messages listing a released period.
export function retireLessons(exchange, prior, revised, removed, selected, affected, now, blocks) {
  if (!exchange) return exchange;
  const {date}=prior;
  const retiredAt=new Date(now).toISOString();
  const priorBlocks=new Map(), currentBlocks=new Map();
  function find(cache,day,staff) {
    if (!cache.has(staff)) cache.set(staff,blocks(day,staff));
    return cache.get(staff);
  }
  const touches = item => item.date===date && !item.retiredAt && (
    item.rows.some(id=>affected.has(id)) ||
    ((item.from===removed.staff || item.bindings?.some(([id])=>id===removed.staff)) &&
      item.rows.some(id=>selected.has(Number(/_(\d+):/.exec(id)?.[1])))));
  const proposals=exchange.proposals?.map(item=>{
    if (item.date!==date || item.retiredAt || !selected.has(item.period) ||
        (item.absenceId!==removed.id && !affected.has(item.demandId))) return item;
    return {...item,retiredAt};
  });
  const retired=new Set(proposals?.filter(p=>p.retiredAt).map(p=>p.id));
  let numbers;
  const keep=(item,rows)=>retainedAgreement(item,rows,retiredAt,numbers ??= demandPeriods(schedule(prior)));
  const requests=exchange.requests?.map(item=>{
    if (item.date!==date) return item;
    if (item.retainedRows?.some(id=>affected.has(id)))
      return keep(item,item.retainedRows.filter(id=>!affected.has(id)));
    if (!['pending','accepted'].includes(item.status) || !touches(item)) return item;
    const same=item.bindings && find(currentBlocks,revised,item.from).some(b=>sameBlock(item,b));
    if (same && !retired.has(item.proposalId) && !item.rows.some(id=>affected.has(id))) return item;
    if (item.status==='pending') return {...item,retiredAt,status:'expired'};
    const retainedRows=item.rows.filter(id=>revised.assignments.some(a=>
      a.origin==='peer' && a.staffId===item.to && a.demandId===id));
    return keep(item,retainedRows);
  });
  const confirmations=exchange.confirmations?.map(c=>c.date===date && c.absenceId===removed.id && c.waiting
    ? {...c,waiting:c.waiting.filter(w=>!selected.has(w.period))} : c);
  const omissions=exchange.omissions?.flatMap(choice=>{
    if (choice.date!==date || choice.absenceId!==removed.id) return [choice];
    const periods=choice.periods.filter(p=>!selected.has(p));
    return periods.length ? [{...choice,periods}] : [];
  });
  const {notes,retiredNotes}=continueNotes(exchange,touches,affected,retiredAt,
    id=>find(priorBlocks,prior,id),id=>find(currentBlocks,revised,id));
  return {...exchange,...(confirmations && {confirmations}),...(requests && {requests}),...(notes && {notes}),...(proposals && {proposals}),
    ...(omissions && {omissions}),...(retiredNotes.length ? {retiredNotes} : {})};
}

// A timetable change can split a block without ending an absence. Keep
// only complete, still bound subsets of the original teaching periods.
export function continueNotes(exchange,touches,affected,retiredAt,before,after) {
  const retiredNotes=[...(exchange.retiredNotes || [])];
  const notes=exchange.notes?.flatMap(note=>{
    if (!touches(note)) return [note];
    const current=after(note.from);
    if (note.bindings && current.some(block=>sameBlock(note,block)) && !note.rows.some(id=>affected.has(id))) return [note];
    const original=before(note.from).find(b=>sameBlock(note,b));
    // Keep audit references without duplicating withdrawn text.
    const {text,...audit}=note;
    retiredNotes.push({...audit,retiredAt});
    if (!original || !note.bindings) return [];
    return current.filter(b=>boundTo(note,b) &&
      b.rows.every(row=>note.rows.includes(row.id) && !affected.has(row.id))).map(b=>({
      ...note,id:crypto.randomUUID(),continuedFrom:note.id,block:b.id,label:b.label,
      rows:b.rows.map(row=>row.id),bindings:b.bindings,
    }));
  });
  return {notes,retiredNotes};
}
