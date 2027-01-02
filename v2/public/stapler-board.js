import {recessLevel} from './stapler-cohorts.js';
import {guardCoverEdit,moveLinkedCover} from './stapler-review.js';
import {membership,plannerClassNames as classNames,sharesClass,legacyClassKey} from './roster-membership.js';
import {recessClassKeys,recessFormKey} from './roster-rules.js';
import {periods} from './suite-roster-policy.js';
import {planTime,planCount,minute} from './stapler-times.js';

const uid=()=>crypto.randomUUID();
const placed=r=>!r.pit && !r.suspended && !r.mat;
const shares=(a,b)=>a.teachers.some(id=>b.teachers.includes(id));
const recessKey=marker=>recessFormKey(marker.className);
const duringRecess=(marker,row)=>recessClassKeys(row).includes(recessKey(marker));
function checkRange(slots,count) {
  if (!Number.isInteger(count) || count<1 || count>40) throw Error('Check the number of periods.');
  if (slots.some(n=>!Number.isInteger(n) || n<0 || n>=count))
    throw Error('Use periods 0 to '+(count-1)+'.');
  return slots;
}
export function planPeriods(value,count=17) {
  return checkRange(periods(value,false),count);
}
function changedCard(card,patch) {
  const next={...card,...patch};
  // Only a drop onto a class explicitly links that class to the former TG.
  if (patch.className!==undefined) delete next.groupOnly;
  return next;
}
function split(row,selected,change,count) {
  const slots=planPeriods(row.periods,count);
  const rest=slots.filter(n=>!selected.includes(n));
  const part=changedCard(row,{periods:selected.join(','),...change});
  return rest.length ? [{...row,periods:rest.join(',')},{...part,id:uid()}] : [part];
}
export function moveCard(rows,card,from,teacher,target) {
  if (!rows.includes(card) || card.mat || card.recess) throw Error('This card has changed. Select it again.');
  const count=target.count ?? 17;
  const block=card.pit && !card.periods ? [0] : planPeriods(card.periods,count);
  const slots=card.pit ? block : [from];
  if (!slots.every(n=>block.includes(n))) throw Error('The period has changed.');
  const patch={pit:true};
  if (target.axis!=='pit') {
    const dest=slots.map(n=>target.period+n-slots[0]);
    checkRange(dest,count);
    patch.pit=false;
    patch.periods=dest.join(',');
    if (target.axis==='teacher') {
      if (!teacher && card.teachers.length>1 && !card.teachers.includes(target.key))
        throw Error('Choose a specific teacher card or edit the team first.');
      patch.teachers=card.teachers.map(id=>id===(teacher || card.teachers[0]) ? target.key : id);
      if (!teacher && card.teachers.includes(target.key)) patch.teachers=card.teachers;
      if (new Set(patch.teachers).size!==card.teachers.length) throw Error('That teacher is already on this card.');
    } else {
      const classes=classNames(card), group=membership(card)[1];
      const sameClass=classes.some(name=>legacyClassKey(name)===legacyClassKey(target.key));
      if (classes.length>1 && !sameClass)
        throw Error('Edit the shared lesson to change its class list.');
      patch.className=sameClass ? card.className : [target.key,group].filter(Boolean).join(' · ');
    }
    const next=changedCard(card,patch);
    if (placed(next)) for (const row of rows) {
      if (!placed(row) || !periods(row.periods).some(n=>dest.includes(n) && (row!==card || !slots.includes(n)))) continue;
      if (shares(row,next)) throw Error('A teacher already has a lesson at that time.');
      if (row.recess && duringRecess(row,next)) throw Error('This class has recess at that time.');
    }
    if (!card.pit && target.period===from && (target.axis==='teacher' ? card.teachers.includes(target.key) : card.className===patch.className)) return rows;
  }
  if (card.coverFor) return moveLinkedCover(rows,card,slots[0],patch);
  const next=card.pit ? rows.map(r=>r===card ? changedCard(card,patch) : r) :
    rows.flatMap(r=>r===card ? split(r,slots,patch,count) : [r]);
  guardCoverEdit(rows,next);
  return next;
}

export function freePeriods(rows,template,slots,count=17) {
  checkRange(slots,count);
  // A mat records a reason underneath a replacement lesson. It has no teacher duty.
  return slots.filter(n=>!rows.some(r=>!r.pit && !r.mat && (shares(r,template) ||
    (template.className && (r.recess ? duringRecess(r,template) : sharesClass(r,template)))) && periods(r.periods).includes(n)));
}
export function fillEmpty(rows,template,slots,count=17) {
  const free=freePeriods(rows,template,slots,count);
  if (!free.length) throw Error('No free periods match this selection.');
  return [...rows,...free.map(n=>({...template,id:uid(),periods:String(n)}))];
}
function clearRecessSlots(rows,markers,count) {
  const next=rows.flatMap(row=>{
    if (row.recess || !placed(row)) return [row];
    const blocked=markers.filter(m=>duringRecess(m,row)).flatMap(m=>periods(m.periods));
    const overlap=periods(row.periods).filter(n=>blocked.includes(n));
    return overlap.length ? split(row,overlap,{pit:true},count) : [row];
  });
  guardCoverEdit(rows,next);
  return next;
}
// Supervision ignores punctuation that may distinguish two planner rows.
// If the same supervision key points to different rows, do not guess which
// lessons should move. Ordinary form aliases still share one identity.
function recessScope(rows,markers) {
  const selected=new Map();
  for (const marker of markers) {
    const key=recessKey(marker);
    if (!key || classNames(marker).length!==1 || membership(marker)[1] || /[,;/]/.test(marker.className))
      throw Error('Choose one form for each recess.');
    selected.set(key,marker.className);
  }
  const seen=new Set();
  for (const row of rows) {
    for (const name of classNames(row)) {
      const key=recessFormKey(name), label=selected.get(key);
      if (!label) continue;
      if (legacyClassKey(label)!==legacyClassKey(name))
        throw Error('Ambiguous recess for '+label+' and '+name+'. Check the class names first.');
      if (row.recess) {
        if (seen.has(key)) throw Error('Duplicate recess for '+name+'. Keep one break per class.');
        seen.add(key);
      }
    }
  }
  return selected;
}
export function placeRecess(rows,classes,from,to,count=17) {
  if (!classes.length || from>to) throw Error('Choose classes and a valid period range.');
  const span=planPeriods(from+'-'+to,count).join(',');
  const markers=classes.map(className=>{
    if (rows.some(r=>r.recess && recessKey(r)===recessFormKey(className))) throw Error(className+' already has recess. Move it or remove it first.');
    return {id:uid(),recess:true,periods:span,defaultPeriods:span,className,subject:'Recess',venue:'',teachers:[],suspended:false};
  });
  recessScope([...rows,...markers],markers);
  return [...clearRecessSlots(rows,markers,count),...markers];
}
export function parkRecess(rows,card) {
  if (!card.recess || !rows.includes(card)) throw Error('The recess has changed.');
  if (card.pit) return rows;
  return rows.map(row=>row===card ? {...card,pit:true} : row);
}
function atRecess(card,periods) {
  const {pit,...marker}=card;
  return {...marker,periods};
}
export function resetRecess(rows,count=17) {
  const markers=rows.filter(r=>r.recess);
  recessScope(rows,markers);
  for (const row of markers) planPeriods(row.defaultPeriods,count);
  if (markers.every(r=>!r.pit && r.periods===r.defaultPeriods)) return rows;
  const next=rows.map(r=>r.recess ? atRecess(r,r.defaultPeriods) : r);
  return clearRecessSlots(next,next.filter(r=>r.recess),count);
}

// Dialog destinations are start periods. For a grid drop keep the grabbed
// tile anchored to the chosen cell, even at the end of a long timetable.
export function moveRecess(rows,card,target,cohort,starts,ends,{from,key,formLevels,customClasses}={}) {
  const initial=rows;
  if (!card.recess || !rows.includes(card)) throw Error('The recess has changed.');
  const count=planCount(starts), original=planPeriods(card.periods,count);
  if (original.at(-1)-original[0]+1!==original.length) throw Error('Choose one continuous recess block.');
  const offset=from==null ? 0 : original.indexOf(from);
  if (offset<0) throw Error('The recess period has changed. Select it again.');
  if (!Number.isInteger(target) || target<offset || target>=count || (!card.pit && target-offset+original.length>count))
    throw Error('Recess must fit within P0 to P'+(count-1)+'.');
  target-=offset;
  const level=recessLevel({formLevels,customClasses});
  const grade=level(card.className);
  const together=cohort && grade && !card.pit;
  const markers=rows.filter(r=>r===card || (together && r.recess && placed(r) &&
    level(r.className)===grade && periods(r.periods).join()===original.join()));
  const group=recessScope(rows,markers);
  if (key!==undefined && !markers.some(r=>legacyClassKey(r.className)===legacyClassKey(key)))
    throw Error('Move recess within its own class row.');
  if (!card.pit && target===original[0]) return rows;
  if (cohort && !together) throw Error('Choose Move one class for a parked break or a class without a level.');
  const duration=n=>{
    const [start,end]=planTime(n,starts,ends).map(minute);
    return end-start;
  };
  if (card.pit) {
    // A parked break has no vacated slot. Retain the exact original marker
    // and park overlapping teaching for review, just like a new break.
    const span=[];
    let remaining=original.reduce((n,p)=>n+duration(p),0);
    for (let p=target;p<count && remaining>0;p++) {
      if (ends && p>target && ends[p-1]!==starts[p])
        throw Error('Recess cannot span a gap between periods.');
      span.push(p);
      remaining-=duration(p);
    }
    if (remaining!==0) throw Error('Recess needs matching period lengths. Choose a start that fits the full break.');
    if (ends && span.length!==original.length && original.some((p,i)=>i && ends[p-1]!==starts[p]))
      throw Error('Recess cannot span a gap between periods.');
    const marker=atRecess(card,span.join(','));
    return clearRecessSlots(rows.map(r=>r===card ? marker : r),[marker],count);
  }
  const step=Math.sign(target-original[0]);
  for (let n=original[0];n!==target;n+=step) {
    const added=step>0 ? n+original.length : n-1;
    const removed=step>0 ? n : n+original.length-1;
    if (ends && original.length>1 && (step>0 ? ends[added-1]!==starts[added] : ends[added]!==starts[added+1]))
      throw Error('Recess cannot span a gap between periods.');
    if (duration(added)!==duration(removed)) throw Error('Recess needs matching period lengths.');
    const moved=new Set();
    rows=rows.flatMap(row=>{
      if (!placed(row) || !recessClassKeys(row).some(c=>group.has(c))) return [row];
      if (row.recess) return [{...row,periods:original.map((_,i)=>n+step+i).join(',')}];
      if (!periods(row.periods).includes(added)) return [row];
      if (together && recessClassKeys(row).some(c=>!group.has(c))) return split(row,[added],{pit:true},count);
      const result=split(row,[added],{periods:String(removed)},count);
      moved.add(result.at(-1));
      return result;
    });
    // A single class move carries the complete lesson, including its other
    // classes and teachers. Check the vacated slot after moving the cohort.
    rows=rows.map(row=>{
      if (!moved.has(row)) return row;
      const blocked=rows.find(other=>other!==row && placed(other) &&
        (other.recess ? duringRecess(other,row) : shares(row,other)) && periods(other.periods).includes(removed));
      if (!blocked) return row;
      if (blocked.recess) throw Error(blocked.className+' has recess in P'+removed+'. Move the breaks together or choose another time.');
      if (!together) throw Error('A teacher already has a lesson in P'+removed+'. Move that lesson first.');
      return {...row,pit:true,periods:String(added)};
    });
  }
  guardCoverEdit(initial,rows);
  return rows;
}
