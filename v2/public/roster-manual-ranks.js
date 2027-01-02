import {subjectRules} from './roster-subjects.js';
import { manualLoad,resolveLayer } from './suite-roster-engine.js';
import { manualAvailability } from './roster-manual.js';

export function loadText(load,daily=false) {
  return [daily?'No R entitlement':'R '+(load.remaining ?? 'unverified'),
    load.total+' total',load.relief+' relief',load.consecutive+' consecutive',
    ...(load.weekly!=null ? [load.weekly+' this week'] : [])].join(' · ');
}
export function warningText(load) {
  const above=(key,label)=>label+' '+load[key]+' exceeds '+load.limits[key];
  return load.warnings.map(reason=>({
    'quota-exhausted':'R '+load.remaining+' below zero',
    'quota-unverified':'R unverified',
    'daily-total':above('total','Daily total'),
    'daily-relief':above('relief','Daily relief'),
    consecutive:above('consecutive','Consecutive periods'),
    'employment-cap':above('weekly','Weekly workload'),
    'employment-cap-unverified':'Weekly limit unverified',
    'layer-unverified':'No verified relief tier',
  }[reason] || reason)).join(' · ');
}

function compare(a,b) {
  for (let i=0;i<a.cost.length;i++) {
    const difference=a.cost[i]-b.cost[i];
    if (difference) return difference;
  }
  return a.order-b.order;
}

// Keep the original timetable order for equal costs. Rank from the day with
// the edited choice removed. A replacement neither double counts nor frees
// unrelated commitments. Daily teachers use workload, never a synthetic R.
export function manualRanks(day,state,demandId) {
  const demand=state.demands.find(d=>d.id===demandId);
  if (!demand) return [];
  const resolve=subjectRules(day.policy);
  const subjectKey=resolve(demand).key;
  const period=demand.period;
  const byStaff=new Map(),away=new Map(),policy=day.policy;
  const rotation=new Map(state.staff.map(p=>[p.staffId,p.rotation || 0]));
  let last=Math.max(0,...rotation.values());
  const periods=new Set(state.demands.filter(d=>!d.retainedOnly && !state.manualNoCover.includes(d.id) &&
    !state.manualBlank?.includes(d.id)).map(d=>d.period));
  for (const a of state.assignments) if (a.demandId!==demandId) {
    if (!byStaff.has(a.staffId)) byStaff.set(a.staffId,[]);
    byStaff.get(a.staffId).push(a);
    rotation.set(a.staffId,++last);
  }
  for (const a of [...state.absences,...state.peerReservations]) {
    if (!away.has(a.staffId)) away.set(a.staffId,new Set());
    for (const n of a.periods) away.get(a.staffId).add(n);
  }
  const peer=state.assignments.find(a=>a.demandId===demandId && a.origin==='peer');
  const list=[];
  for (const [order,p] of state.staff.entries()) {
    if (!p.eo || p.staffId===peer?.staffId) continue;
    const id=p.staffId;
    const tier=resolveLayer(p,policy);
    const layer=policy.layers.find(l=>l.id===tier);
    const own=byStaff.get(id) || [];
    const before=manualLoad(p,own,policy);
    const block=manualAvailability(day,state,demand,p);
    const combine=!peer && !!block && !manualAvailability(day,state,demand,p,true);
    const unavailable=!!block && !combine;
    const after=unavailable ? before : manualLoad(p,[...own,{staffId:id,period,charge:combine?0:1}],policy);
    const occupied=new Set(p.occupied.filter(o=>o.occupied!==false).map(o=>o.period));
    for (const a of own) occupied.add(a.period);
    const free=p.available.filter(n=>periods.has(n) && n!==period && !occupied.has(n) && !away.get(id)?.has(n)).length;
    const nearFree=[-2,-1,1,2].every(n=>!occupied.has(period+n));
    const between=occupied.has(period-1) && occupied.has(period+1);
    const fit=nearFree?0:between?2:1;
    const subjects=p.subjectKeys ?? p.subjects.map(subject=>resolve({subject}).key);
    const levels=demand.levels || [demand.level];
    const daily=!!p.dailyAdhoc;
    const room=[free];
    if (!daily && before.remaining!=null) room.push(before.remaining);
    if (layer?.maxTotal!=null) room.push(layer.maxTotal-before.total);
    if (layer?.maxRelief!=null) room.push(layer.maxRelief-before.relief);
    const terms={dailyCapacity:[before.total,-Math.max(0,Math.min(...room))],alternatives:free,weeklyRemaining:-(before.remaining ?? 0),
      rotation:rotation.get(id),subjectMatch:Number(!subjectKey || !subjects.includes(subjectKey)),
      levelMatch:Number(!levels.length || !levels.every(level=>level && p.levels.includes(level)))};
    const extra=(layer?.preferences || []).flatMap(key=>terms[key]);
    const priority=daily ? [before.relief,before.total,terms.rotation] :
      policy.ranking==='gap' ? [terms.weeklyRemaining,terms.rotation] : [layer?.spiral?before.relief:0];
    const category=unavailable?3:combine?2:after.warnings.length?1:0;
    const cost=[category,tier ?? Infinity,Number(before.total>=8),...priority,...extra,fit];
    let why=unavailable ? block : combine ? 'Keep the existing lesson and cover both classes' :
      daily ? 'Activated daily teacher' : nearFree ? 'Free within two periods on either side' :
        between ? 'Teaching immediately before and after' : 'Free for this period';
    if (!unavailable && before.total>=8) why+=' · At least eight periods already';
    list.push({id,tier,order,cost,category,daily,before,after,combine,unavailable,why});
  }
  return list.sort(compare);
}
