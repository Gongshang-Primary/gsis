// Changes apply only to the V2 editor. Keep all Classic model validation
// and V2 conversion checks in the command path.
export function adaptEditorModel(model) {
  function change(anchor,value) {
    if(model.split(anchor).length!==2) throw Error('Review STAPLER model near '+anchor);
    model=model.replace(anchor,()=>value);
  }
  // Both outputs describe the same effective day. Resolve normalised class
  // names once per comparison, including the first match used by Classic.
  change('effective=new Map(effectiveDay(plan).teachers.map(t=>[t.staffId,t]));',
    'current=effectiveDay(plan),effective=new Map(current.teachers.map(t=>[t.staffId,t])),byName=new Map();'+
    'for(const row of plan.classes){const key=classKey(row.name);if(!byName.has(key))byName.set(key,row);}');
  change('const cls=plan.classes.find(c=>classKey(c.name)===classKey(name));if(cls)classIds.push(cls.id);',
    'const cls=byName.get(classKey(name));if(cls)classIds.push(cls.id);');
  change('after=slots(effectiveDay(plan))','after=slots(current)');
  // Each populated slot is already a canonical four string tuple.
  change('const c=canonicalCell(t.cells?.[p.period]);if(c.some(Boolean))',
    'const raw=t.cells?.[p.period];if(!raw)continue;const c=canonicalCell(raw);if(c.some(Boolean))');
  change('if(sameCell(b?.cell,a?.cell))continue;',
    'if(b&&a&&b.cell.every((value,i)=>value===a.cell[i]))continue;');
  // Rechecking a frozen history item against the V2 baseline must not
  // discard its immutable status. Mutable imports still need fresh proof.
  change('  return acceptStored(plan);',
    '  if(validated.get(plan)?.immutable)return plan;return options.localLesson?freezeValidated(plan):acceptStored(plan);');
  // A canonical model never reads its JSON proof. Untouched frozen values
  // may be shared across local history, never with a mutable import.
  change('freeze(plan);return acceptStored(plan,JSON.stringify(plan),true);',
    'freeze(plan);return acceptStored(plan,null,true);');
  change('function canonical(plan){validate(plan);const freeze=',
    'function canonical(plan){validate(plan);return validated.get(plan)?.immutable?plan:freezeValidated(plan);}\n'+
    ' function freezeValidated(plan){const freeze=');
  change('const next=clone(plan),type=command.type||command.operation,tile=',
    `const type=command.type||command.operation;
  const single=options.localLesson===true && validated.get(plan)?.immutable && Object.isFrozen(plan) &&
    (type==='move'||type==='pit') && plan.tiles.find(t=>t.id===command.tileId)?.kind==='lesson';
  const next=single ? {...plan,tiles:plan.tiles.map(t=>t.id===command.tileId?{...t}:t)} : clone(plan),tile=`);
  change('JSON.stringify(t)!==JSON.stringify(priorTiles.get(t.id))',
    't!==priorTiles.get(t.id)&&JSON.stringify(t)!==JSON.stringify(priorTiles.get(t.id))');
  change('validate(next,{baseline:plan.baseline,previous:options.previous||plan});return next;',
    'validate(next,{baseline:plan.baseline,previous:options.previous||plan,localLesson:single});return next;');
  change('if(expected&&JSON.stringify(plan.baseline)!==JSON.stringify(expected))',
    'if(expected&&plan.baseline!==expected&&JSON.stringify(plan.baseline)!==JSON.stringify(expected))');
  return model;
}
