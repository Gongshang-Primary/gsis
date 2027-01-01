import {guardCoverEdit,moveLinkedCover} from './stapler-review.js';
import {membership,plannerClassNames as classNames,sharesClass} from './roster-membership.js';
import {recessClassKeys,recessFormKey} from './roster-rules.js';
import {periods} from './suite-roster-policy.js';
import {periodTime} from './roster-period-time.js';

const uid=()=>crypto.randomUUID();
const placed=r=>!r.pit && !r.suspended && !r.mat;
const shares=(a,b)=>a.teachers.some(id=>b.teachers.includes(id));
const level=name=>name.trim().match(/^(?:P(?:ri(?:mary)?)?\s*)?([1-6])(?=\D|$)/i)?.[1];
const recessKey=marker=>recessFormKey(marker.className);
const duringRecess=(marker,row)=>recessClassKeys(row).includes(recessKey(marker));
export function planPeriods(value) {
  const slots=periods(value,false);
  if (slots.some(n=>n>16)) throw Error('Use periods 0 to 16.');
  return slots;
}
function changedCard(card,patch) {
  const next={...card,...patch};
  // Only a drop onto a class explicitly links that class to the former TG.
  if (patch.className!==undefined) delete next.groupOnly;
  return next;
}
function split(row,selected,change) {
  const slots=planPeriods(row.periods);
  const rest=slots.filter(n=>!selected.includes(n));
  const part=changedCard(row,{periods:selected.join(','),...change});
  return rest.length ? [{...row,periods:rest.join(',')},{...part,id:uid()}] : [part];
}
export function moveCard(rows,card,from,teacher,target) {
  if (!rows.includes(card) || card.mat || card.recess) throw Error('This card has changed. Select it again.');
  const block=card.pit && !card.periods ? [0] : planPeriods(card.periods);
  const slots=card.pit ? block : [from];
  if (!slots.every(n=>block.includes(n))) throw Error('The period has changed.');
  const patch={pit:true};
  if (target.axis!=='pit') {
    const dest=slots.map(n=>target.period+n-slots[0]);
    if (!dest.every(n=>Number.isInteger(n) && n>=0 && n<=16)) throw Error('Choose a start that fits P0 to P16.');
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
      if (classes.length>1 && !classes.includes(target.key))
        throw Error('Edit the shared lesson to change its class list.');
      patch.className=classes.includes(target.key) ? card.className : [target.key,group].filter(Boolean).join(' · ');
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
    rows.flatMap(r=>r===card ? split(r,slots,patch) : [r]);
  guardCoverEdit(rows,next);
  return next;
}

export function freePeriods(rows,template,slots) {
  // A mat records a reason underneath a replacement lesson. It has no teacher duty.
  return slots.filter(n=>!rows.some(r=>!r.pit && !r.mat && (shares(r,template) ||
    (template.className && (r.recess ? duringRecess(r,template) : sharesClass(r,template)))) && periods(r.periods).includes(n)));
}
export function fillEmpty(rows,template,slots) {
  const free=freePeriods(rows,template,slots);
  if (!free.length) throw Error('No free periods match this selection.');
  return [...rows,...free.map(n=>({...template,id:uid(),periods:String(n)}))];
}
function clearRecessSlots(rows,markers) {
  const next=rows.flatMap(row=>{
    if (row.recess || !placed(row)) return [row];
    const blocked=markers.filter(m=>duringRecess(m,row)).flatMap(m=>periods(m.periods));
    const overlap=periods(row.periods).filter(n=>blocked.includes(n));
    return overlap.length ? split(row,overlap,{pit:true}) : [row];
  });
  guardCoverEdit(rows,next);
  return next;
}
export function placeRecess(rows,classes,from,to) {
  if (!classes.length || from>to) throw Error('Choose classes and a valid period range.');
  const span=planPeriods(from+'-'+to).join(',');
  const selected=new Map(classes.map(className=>membership({className})[0]).map(name=>[recessFormKey(name),name]));
  const markers=[...selected.values()].map(className=>{
    if (rows.some(r=>r.recess && recessKey(r)===recessFormKey(className))) throw Error(className+' already has recess. Move it or remove it first.');
    return {id:uid(),recess:true,periods:span,defaultPeriods:span,className,subject:'Recess',venue:'',teachers:[],suspended:false};
  });
  return [...clearRecessSlots(rows,markers),...markers];
}
export function resetRecess(rows) {
  const next=rows.map(r=>r.recess?{...r,periods:r.defaultPeriods}:r);
  return clearRecessSlots(next,next.filter(r=>r.recess));
}

// Shift the whole cohort before testing teacher clashes. Never mutate the saved board.
export function moveRecess(rows,card,target,cohort,starts) {
  const initial=rows;
  if (!card.recess || !rows.includes(card)) throw Error('The recess has changed.');
  const original=planPeriods(card.periods);
  const grade=level(card.className);
  const group=new Set(rows.filter(r=>r===card || (cohort && grade && r.recess &&
    level(r.className)===grade && periods(r.periods).join()===original.join())).map(recessKey));
  const duration=n=>{
    const [start,end]=periodTime(n,starts).map(time=>{
      const [h,m]=time.split(':').map(Number);
      return h*60+m;
    });
    return end-start;
  };
  if (!Number.isInteger(target) || target<0 || target+original.length>17) throw Error('Recess must fit within P0 to P16.');
  const step=Math.sign(target-original[0]);
  for (let n=original[0];n!==target;n+=step) {
    const added=step>0 ? n+original.length : n-1;
    const removed=step>0 ? n : n+original.length-1;
    if (duration(added)!==duration(removed)) throw Error('Recess needs matching period lengths.');
    const moved=new Set();
    rows=rows.flatMap(row=>{
      if (!placed(row) || !recessClassKeys(row).some(c=>group.has(c))) return [row];
      if (row.recess) return [{...row,periods:original.map((_,i)=>n+step+i).join(',')}];
      if (!periods(row.periods).includes(added)) return [row];
      if (recessClassKeys(row).some(c=>!group.has(c))) return split(row,[added],{pit:true});
      const result=split(row,[added],{periods:String(removed)});
      moved.add(result.at(-1));
      return result;
    });
    rows=rows.map(row=>{
      if (!moved.has(row) || !rows.some(other=>other!==row && placed(other) && shares(row,other) &&
        periods(other.periods).includes(removed))) return row;
      if (!cohort) throw Error('A teacher already has a lesson in P'+removed+'. Move that lesson first.');
      return {...row,pit:true,periods:String(added)};
    });
  }
  guardCoverEdit(initial,rows);
  return rows;
}
