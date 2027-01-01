import {fromClassic} from './classic-plan.js';
import {classNames,legacyClassKey,membership,plannerClassNames} from './roster-membership.js';
import {periods} from './roster-periods.js';

// These V2 rows have no editable counterpart in Classic. Read the current
// validated draft so renames, imports and undo follow the visible plan.
export function classicMarkers(plan,state,model) {
  const {lessons}=fromClassic(plan,state,model);
  const mats=[], breaks=[];
  const classes=new Map(plan.classes.map(c=>[legacyClassKey(c.name),c.id]));
  const visibleBreaks=new Set(plan.tiles.filter(t=>t.kind==='recess').map(t=>t.classIds[0]));
  const visibleMats=new Set(plan.mats.map(m=>m.id));
  // A new Classic mat receives a different V2 lesson ID on save. Only
  // existing source markers can be missing from the Classic model.
  const source=plan.v2Import?.lessons ?? state.lessons;
  const sourceMats=new Set(source.filter(r=>r.mat).map(r=>r.id));
  function classIds(row) {
    // Earlier catalogues could store a literal slash or semicolon. Match
    // each whole comma token before expanding ordinary combined forms.
    return classNames(row).flatMap(name=>{
      const exact=classes.get(legacyClassKey(name));
      if (exact) return [exact];
      return plannerClassNames({className:name}).map(part=>{
        const id=classes.get(legacyClassKey(part));
        if (!id) throw Error('Review the classes for this marker in Plan management.');
        return id;
      });
    });
  }
  for (const row of lessons) {
    const {id}=row;
    if (row.mat && sourceMats.has(id) && !visibleMats.has(id)) {
      mats.push({id,target:row.mat,targetIds:row.mat==='teacher' ? row.teachers : classIds(row),
        periods:periods(row.periods,false),reason:row.subject,group:membership(row)[1]});
    } else if (row.recess) {
      const [classId]=classIds(row);
      if (!visibleBreaks.has(classId)) breaks.push({id,classId,periods:periods(row.periods,false),
        venue:row.venue || '',pit:!!row.pit,defaultPeriods:periods(row.defaultPeriods,false)});
    }
  }
  return {mats,breaks};
}
