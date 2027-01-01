import {planTiming} from './stapler-times.js';
import {periods} from './roster-periods.js';
import {legacyClassKey,membership,plannerClassNames} from './roster-membership.js';

function unavailable(issue) {
  return {comparisonAvailable:false,comparisonTiles:[],comparisonDifferences:[],comparisonIssues:[issue]};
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
    const key=(id,p)=>JSON.stringify([id,p]);
    const tiles=new Map(plan.v2ComparisonTiles.map(t=>[key(t.teacherId,t.period),t]));
    if (names.size!==data.staff.length || tiles.size!==plan.v2ComparisonTiles.length) throw Error();
    // The editor may retain its own copy of a source tile. Check it against
    // the dated V2 read before attributing it to a teacher or class.
    const rows=new Map();
    for (const lesson of data.startLessons) {
      if (lesson.recess || lesson.pit || lesson.suspended || lesson.mat) continue;
      const labels=plannerClassNames(lesson).map(name=>'form:'+legacyClassKey(name));
      if (labels.some(id=>!classes.has(id) || 'form:'+legacyClassKey(classes.get(id))!==id) ||
          !lesson.teachers.length) throw Error();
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
    const result=model.comparison(plan,day);
    return {comparisonAvailable:result.available,comparisonTiles:result.tiles,
      comparisonDifferences:result.differences,comparisonIssues:result.issues};
  } catch {
    return unavailable('The original lessons or current plan could not be verified. Refresh and review the day timetable.');
  }
}
