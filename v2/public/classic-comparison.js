import {planTiming} from './stapler-times.js';
import {periods} from './roster-periods.js';
import {classNames,legacyClassKey,membership,plannerClassNames} from './roster-membership.js';
import {validClasses} from './stapler-classes.js';
import {fromClassic} from './classic-plan.js';

function unavailable(issue) {
  return {comparisonAvailable:false,comparisonTiles:[],comparisonGhosts:[],comparisonDifferences:[],comparisonIssues:[issue]};
}

const classId=name=>'form:'+legacyClassKey(name);

// Classic splits display names at / and ;. Only for affected plans, give
// its comparison a detached catalogue of unambiguous names. Keep the real
// IDs for grid placement. Never draw an old label on a renamed class row.
function compareLabels(plan,day,model) {
  model.validate(plan);
  const aliases=new Map(), names=new Map(), retired=new Set();
  const encode=name=>{
    if (!aliases.has(name)) {
      const token='C'+aliases.size;
      aliases.set(name,token);
      names.set(token,name);
    }
    return aliases.get(name);
  };
  const mask=c=>({...c,name:encode(c.name)});
  const classes=plan.classes.map(mask);
  for (const cell of new Set(day.teachers.flatMap(t=>t.cells))) {
    if (!cell?.[1]) continue;
    cell[1]=cell[1].split(', ').map(name=>{
      if (!aliases.has(name)) {
        const id='prior:'+aliases.size;
        retired.add(id);
        classes.push({id,name:encode(name),adhoc:true});
      }
      return encode(name);
    }).join(', ');
  }
  const baseline={...plan.baseline,classes:plan.baseline.classes.map(mask)};
  const result=model.comparison({...plan,classes,baseline},day);
  for (const {before,after} of result.differences) for (const cell of [before,after])
    if (cell[1]) cell[1]=cell[1].split(', ').map(token=>names.get(token)).join(', ');
  if (retired.size) {
    result.tiles=result.tiles.filter(tile=>!tile.classIds.some(id=>retired.has(id)));
    result.issues.push('Check renamed classes in Cell differences. Their original cards are hidden until you save the new names.');
  }
  // The Classic ghost filter otherwise treats one literal "Music/Theatre"
  // and two separate memberships "Music, Theatre" as the same cell.
  const slot=t=>JSON.stringify([t.teacherId,t.period]);
  const current=new Map(plan.tiles.filter(t=>t.kind==='lesson' && t.location==='grid')
    .map(t=>[slot(t),t.classIds]));
  for (const tile of result.tiles) {
    const ids=current.get(slot(tile));
    if (ids && (ids.length!==tile.classIds.length || ids.some((id,i)=>tile.classIds[i]!==id)))
      tile.changedMembership=true;
  }
  return result;
}

// Only version zero copied from this date is a starting timetable. A blank
// plan, independent copy or edited grid cannot stand in for that snapshot.
export function classicComparison(data,plan,model) {
  if (data?.initialised!==true || data.fromDayTimetable!==true || !plan || plan.date!==data.date ||
      !Number.isFinite(Date.parse(data.date)) || new Date(data.date).toISOString().slice(0,10)!==data.date ||
      !Array.isArray(data.startLessons) || !data.startLessons.length)
    return unavailable('No starting day timetable was recorded for this plan.');
  if (data.startLinksVerified!==true || !Array.isArray(plan.v2ComparisonTiles) ||
      !Number.isSafeInteger(data.version) || data.version<0 || data.version!==plan.v2Version)
    return unavailable('Refresh the plan and verify its original teacher links before comparing.');
  let timing;
  try {
    timing=planTiming(data.initialTiming);
    if (!Array.isArray(plan.periods) || !plan.periods.length ||
        !Number.isInteger(plan.endOfDayMinutes) || plan.endOfDayMinutes<plan.periods.at(-1).endMinutes ||
        plan.endOfDayMinutes>1440 ||
        plan.periods.some((p,i)=>p.period!==i || (i && p.startMinutes<plan.periods[i-1].endMinutes)))
      throw Error();
  } catch {
    return unavailable('The original or current period intervals could not be verified.');
  }
  try {
    const names=new Map(data.staff.map(p=>[p.id,p.name.trim()]));
    const teachers=new Map(plan.teachers.map(t=>[t.staffId,t.name]));
    const classes=new Map(plan.classes.map(c=>[c.id,c.name]));
    if (data.initialClasses!==undefined && !validClasses(data.initialClasses,1000)) throw Error();
    const registered=new Set((data.initialClasses || []).map(classId));
    const renamed=plan.classes.filter(c=>c.id.startsWith('form:') && classId(c.name)!==c.id);
    if (renamed.length) {
      // Validate the very same manager operation and source class as Save.
      const edits=fromClassic(plan,data,model).setup?.classChanges || [];
      for (const c of renamed) {
        const change=edits.find(e=>e.action==='rename' && classId(e.name)===c.id && e.next===c.name);
        if (!change || !c.adhoc || !data.canApply) throw Error();
        classes.set(c.id,change.name);
      }
    }
    const key=(id,p)=>JSON.stringify([id,p]);
    const tiles=new Map(plan.v2ComparisonTiles.map(t=>[key(t.teacherId,t.period),t]));
    if (names.size!==data.staff.length || tiles.size!==plan.v2ComparisonTiles.length) throw Error();
    // The editor may retain its own copy of a source tile. Check it against
    // the dated V2 read before attributing it to a teacher or class.
    const rows=new Map();
    for (const lesson of data.startLessons) {
      if (lesson.recess || lesson.pit || lesson.suspended || lesson.mat) continue;
      const labels=classNames(lesson).flatMap(name=>{
        if (!/[;/]/.test(name) || registered.has(classId(name))) return [classId(name)];
        const members=plannerClassNames({className:name}).map(legacyClassKey);
        // Older reads do not distinguish a retired literal from a list.
        if (!data.initialClasses && members.some(n=>!/^[1-6][a-z]+$/.test(n))) throw Error();
        return members.map(n=>'form:'+n);
      });
      if (labels.some(id=>!classes.has(id)) || !lesson.teachers.length) throw Error();
      const cell=[lesson.subject,labels.map(id=>classes.get(id)).join(', '),lesson.venue || '',membership(lesson)[1]];
      for (const id of lesson.teachers) {
        const name=names.get(id);
        if (!name || teachers.get(id)!==name) throw Error();
        if (!rows.has(id)) rows.set(id,{staffId:id,name,cells:[]});
        const {cells}=rows.get(id);
        for (const p of periods(lesson.periods,false)) {
          if (!timing.periods[p] || cells[p]) throw Error();
          const slot=key(id,p), tile=tiles.get(slot);
          // The bridge omits cells beyond a shortened grid. The verified
          // source still proves the removal. Never invent a destination.
          if (tile || plan.periods[p]) {
            if (tile?.kind!=='lesson' || tile.location!=='grid' ||
                JSON.stringify(tile.classIds)!==JSON.stringify(labels) ||
                !model.sameCell(cell,[tile.subject,cell[1],tile.venue,tile.group])) throw Error();
            tiles.delete(slot);
          }
          cells[p]=cell;
        }
      }
    }
    if (tiles.size || !rows.size) throw Error();
    // Classic compares both interval boundaries, draws ghosts only where
    // both match and reports unmatched cells separately as additions/removals.
    const day={id:'start:'+data.date,date:data.date,...timing,teachers:[...rows.values()]};
    const special=renamed.length || plan.classes.some(c=>/[;/]/.test(c.name));
    const result=special ? compareLabels(plan,day,model) : model.comparison(plan,day);
    return {comparisonAvailable:result.available,comparisonTiles:result.tiles,
      // Only literal or retired labels need the second membership comparison.
      comparisonGhosts:special ? null : result.ghosts,
      comparisonDifferences:result.differences,comparisonIssues:result.issues};
  } catch {
    return unavailable('The original lessons or current plan could not be verified. Refresh and review the day timetable.');
  }
}
