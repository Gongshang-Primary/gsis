// Classic edits one teacher and period per tile. V2 saves the reviewed
// day in blocks. Derive the correspondence from the authorised read,
// never from an edited file's grouping index or a teacher display name.
import {nativePlan} from './roster-stapler-native.js';
import {guardCoverEdit} from './stapler-review.js';
import {clock,planTiming} from './stapler-times.js';
import {periods} from './roster-periods.js';
import {membership,classNames,plannerClassNames,plannerClassMap,legacyClassKey,validMembership} from './roster-membership.js';
import {changeClass,validClasses} from './stapler-classes.js';
import {validFormLevels} from './stapler-cohorts.js';

const check=(ok,message)=>{if (!ok) throw Error(message);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const clone=value=>structuredClone(value);
const stale='This plan has changed. Refresh the date before editing.';
const setupIssue='Review the teacher and class setup in V2 before continuing.';
const guestId=id=>typeof id==='string' && /^guest_[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id);
const classId=name=>'form:'+legacyClassKey(name);
// Match the class repair policy for labels accepted by earlier V2 builds.
function namesIn(row,classes) {
  return classNames(row).flatMap(name=>classes.has(classId(name)) ? [name] : plannerClassNames({className:name}));
}
const active=row=>!row.pit && !row.mat && !row.recess && !row.suspended;
const splitId=(date,index,member,period)=>'classic_split_'+date+'_'+index+'_'+member+'_'+period;

const slotKey=(teacherId,period)=>teacherId+'|'+period;
const slot=t=>slotKey(t.teacherId,t.period);

// An untouched parked block must include its own anchor. Never infer
// membership from a matching subject or a teacher name alone.
function parkedPeers(row,index,slots,date,groups,tiles,initialIds) {
  const parked=new Map(), team=new Set(row.teachers);
  for (const [member,teacherId] of row.teachers.entries()) for (const period of slots) {
    const id=splitId(date,index,member,period), split=groups.get(id);
    if (!split || initialIds.has(id)) continue;
    const peers=split.map(key=>tiles.get(key));
    if (!peers.some(t=>t.teacherId===teacherId && t.source.period===period) ||
        !peers.every(t=>t.location==='pit' && !t.v2CoverFor && !t.v2CoverRef &&
          team.has(t.teacherId) && slots.includes(t.source.period))) continue;
    for (const tile of peers) {
      const key=slot(tile.source);
      parked.set(key,parked.has(key) ? null : tile);
    }
  }
  return parked;
}

// A second edit can split one member from a team that has already moved.
// Resolve the complete set of identified periods before looking at current
// grid positions. A matching destination may be another card's source.
function placedTeam(row,index,slots,date,cards,groups,tiles,initialIds) {
  const available=new Map(), assigned=new Map();
  for (const teacher of row.teachers) for (const p of slots) available.set(slotKey(teacher,p),p);
  const placed=t=>t.location==='grid' && !t.v2CoverFor && !t.v2CoverRef;
  function assign(source,tile) {
    if (!available.delete(source)) return false;
    assigned.set(source,tile);
    return true;
  }
  for (const [member,teacher] of row.teachers.entries()) for (const p of slots) {
    const id=splitId(date,index,member,p), split=groups.get(id);
    if (!split || initialIds.has(id)) continue;
    const team=split.map(id=>tiles.get(id));
    if (!team.every(placed)) return;
    if (team.length===1) {
      if (!assign(slotKey(teacher,p),team[0])) return;
    } else {
      if (!team.some(t=>t.teacherId===teacher) || !team.every(t=>t.period===team[0].period)) return;
      for (const t of team) if (!assign(slotKey(t.teacherId,p),t)) return;
    }
  }
  if (!assigned.size || available.size!==cards.length) return;
  if (cards.every(t=>t.location==='pit' && !t.v2CoverFor && !t.v2CoverRef)) {
    for (const t of cards) if (!assign(slot(t.source),t)) return;
    return assigned;
  }
  if (!cards.every(placed)) return;
  // The original block ID must account for exactly the remaining period.
  const [[source,period]]=available;
  if (!cards.every(t=>t.period===cards[0].period)) return;
  if (cards.length===1) assign(source,cards[0]);
  else for (const t of cards) if (!assign(slotKey(t.teacherId,period),t)) return;
  return assigned;
}

// A lesson removed from V2 has no Classic tile to retain in the Pit.
// Keep its original cell for comparison without inventing an assignment.
function reference(plan,groups,data) {
  const starts=data.startLinksVerified===false ? [] : data.startLessons ?? data.lessons;
  const classes=data.startLinksVerified===true && validClasses(data.initialClasses,1000)
    ? new Set(data.initialClasses.map(classId)) : new Set(plan.classes.map(c=>c.id));
  const staff=new Set(plan.teachers.map(t=>t.staffId));
  const tiles=new Map(plan.tiles.map(t=>[t.id,t]));
  const activeSlots=new Map(plan.tiles.filter(t=>t.kind==='lesson' && t.location==='grid').map(t=>[slot(t),t]));
  const retained=[], comparison=[], used=new Set(), pending=[];
  const verified=data.startLinksVerified===true;
  const hasSplits=verified && data.lessons.some(r=>r.id.startsWith('classic_split_'));
  const hasParkedSplits=hasSplits && data.lessons.some(r=>r.pit && r.id.startsWith('classic_split_'));
  const initialIds=new Set(starts.map(r=>r.id)), splitIds=new Map();
  const matches=(a,b)=>a.subject===b.subject && a.group===b.group && a.venue===b.venue && same(a.classIds,b.classIds);
  let missing=false, clockChanged=false;
  let initial=plan.periods;
  if (data.initialTiming) {
    try { initial=planTiming(data.initialTiming).periods; }
    catch { initial=[]; }
  }
  function link(original,tile) {
    used.add(tile.id);
    original.id=tile.id;
    tile.source=clone(original.source);
    tile.baselineId=plan.baselineId;
    retained.push(original);
  }
  for (const [index,row] of starts.entries()) {
    if (!active(row)) continue;
    const cards=(groups.get(row.id) || []).map(id=>tiles.get(id));
    const exact=new Map(cards.map(t=>[slot(t.source),t]));
    const classIds=namesIn(row,classes).map(classId);
    const unmatched=[], slots=periods(row.periods);
    const fields={classIds,subject:row.subject,venue:row.venue || '',group:membership(row)[1]};
    const team=hasSplits && cards.length && !row.coverFor && row.teachers.length>1 &&
      cards.every(t=>matches(t,fields))
      ? placedTeam(row,index,slots,data.date,cards,groups,tiles,initialIds) : null;
    const peers=!team && hasParkedSplits && cards.length && !row.coverFor && slots.length*row.teachers.length>1
      ? parkedPeers(row,index,slots,data.date,groups,tiles,initialIds) : null;
    let unchanged=0, retainedHere=0;
    for (const [member,teacherId] of row.teachers.entries()) for (const period of slots) {
      const current=plan.periods[period], prior=initial[period];
      if (!staff.has(teacherId) || !current) {missing=true;continue;}
      const source={teacherId,period,...fields};
      const original={...source,id:'start:'+comparison.length,kind:'lesson',
        location:'grid',baselineId:plan.baselineId,source};
      comparison.push(original);
      if (current.startMinutes!==prior?.startMinutes || current.endMinutes!==prior.endMinutes) {
        clockChanged=true;
        continue;
      }
      // A split may have given an unchanged teammate a new V2 lesson ID.
      // Reserve those exact cells before matching any moved cards.
      const key=slot(source), placed=activeSlots.get(key);
      // The dated source row, team position and period identify one cell.
      // Never persist a private staff ID, or trust the ID without the
      // unchanged remainder and matching lesson content on both sides.
      if (verified && !row.coverFor) splitIds.set(original,splitId(data.date,index,member,period));
      if (team) {
        const tile=team.get(key);
        if (!used.has(tile.id) && matches(tile,source)) link(original,tile);
        continue;
      }
      const intact=placed && matches(placed,source);
      const sameRow=exact.get(key), peer=peers?.get(key);
      const match=intact ? placed : sameRow ?? (peer && matches(peer,source) ? peer : null);
      const inPit=match?.location==='pit' && !match.v2CoverFor && !match.v2CoverRef && matches(match,source);
      if ((intact || inPit) && !used.has(match.id)) {
        unchanged++;
        if (sameRow===match) retainedHere++;
      }
      if (match && !used.has(match.id)) link(original,match);
      else unmatched.push(original);
    }
    if (unmatched.length && unchanged+unmatched.length===slots.length*row.teachers.length)
      pending.push({cards,unmatched,retainedHere});
  }
  for (const {cards,unmatched,retainedHere} of pending) {
    if (!cards.length) continue;
    const rest=cards.filter(t=>!used.has(t.id));
    const compatible=t=>!t.v2CoverFor && !t.v2CoverRef && matches(t,unmatched[0]);
    if (!cards.every(compatible) || retainedHere+rest.length!==cards.length) continue;
    // Resolve proven split transfers first. The last parked card can
    // move too, carrying the original row ID alongside earlier splits.
    const transfers=new Map(), bySlot=new Map(unmatched.map(o=>[slot(o),o]));
    let ambiguous=false;
    for (const original of unmatched) {
      const id=splitIds.get(original), split=groups.get(id);
      if (!split || initialIds.has(id)) continue;
      const members=split.map(key=>tiles.get(key));
      const free=members.filter(t=>!used.has(t.id));
      if (!free.length || !members.every(compatible) || free.some(t=>t.location!=='grid')) continue;
      if (free.length===1) {
        transfers.set(original,free[0]);
        continue;
      }
      // A placed team shares one original period and one destination.
      // Every member must still own its exact slot, with no competing ID.
      const sources=free.map(t=>bySlot.get(slotKey(t.teacherId,original.period)));
      if (sources.includes(original) && free.every(t=>t.period===free[0].period) &&
          sources.every(o=>o && (o===original || !groups.has(splitIds.get(o))))) {
        if (sources.some(o=>transfers.has(o))) ambiguous=true;
        sources.forEach((o,i)=>transfers.set(o,free[i]));
      }
    }
    if (ambiguous) continue;
    const remaining=unmatched.filter(o=>!transfers.has(o));
    // Reject a duplicate or incomplete claim. Never assign by list order.
    if (rest.length && (remaining.length!==rest.length || remaining.some(o=>groups.has(splitIds.get(o))))) continue;
    for (const [original,tile] of transfers) link(original,tile);
    if (rest.length===1) {
      const [original]=remaining, [tile]=rest;
      if (tile.teacherId===original.teacherId || splitIds.has(original)) link(original,tile);
    } else if (rest.length) {
      // An intact team can move together. One destination for each
      // original teacher is unambiguous, multiple periods are not.
      const byTeacher=new Map(rest.map(t=>[t.teacherId,t]));
      if (byTeacher.size===rest.length && new Set(remaining.map(o=>o.teacherId)).size===rest.length)
        for (const original of remaining) {
          const tile=byTeacher.get(original.teacherId);
          if (tile) link(original,tile);
        }
    }
  }
  if (clockChanged) plan.warnings.push('Period times changed. Use Compare to review the original hours.');
  if (missing) plan.warnings.push('Some original periods or teachers are unavailable. Check Day start in V2.');
  if (!clockChanged && comparison.length!==retained.length)
    plan.warnings.push('Some original cards no longer match the saved blocks. Use Compare to review their original cells.');
  plan.baseline.tiles=retained;
  plan.v2ComparisonTiles=comparison;
  return new Map(retained.map(t=>[t.id,splitIds.get(t)]));
}

// File interchange forbids ambiguous labels. A saved V2 catalogue can
// identify them exactly. Substitute only known whole comma tokens while
// constructing the grid and restore the labels before exposing the plan.
function native(data) {
  const {customClasses=[],emptyClasses=[],lessons,startLessons=[]}=data;
  const catalogue=[...customClasses,...emptyClasses];
  // A retired literal may now describe two current classes, or vice versa.
  // Resolve each snapshot against its own registered names.
  const initial=data.startLinksVerified===true && validClasses(data.initialClasses,1000)
    ? data.initialClasses : catalogue;
  const literal=names=>new Set(names.filter(n=>/[;/]/.test(n)).map(legacyClassKey));
  const current=literal(catalogue), prior=literal(initial);
  if (!current.size && !prior.size) return nativeGrid(data);
  check(validClasses(catalogue,1000),setupIssue);
  const known=plannerClassMap([...startLessons,...lessons],catalogue);
  const aliases=new Map(), labels=new Map();
  let serial=0;
  for (const name of [...catalogue,...initial]) {
    if (!/[;/]/.test(name) || aliases.has(legacyClassKey(name))) continue;
    let alias;
    do { alias='~'+(++serial).toString(36); } while (known.has(legacyClassKey(alias)));
    aliases.set(legacyClassKey(name),alias);
    labels.set(alias,name);
  }
  const substitute=name=>aliases.get(legacyClassKey(name)) ?? name;
  function rewrite(row,registered) {
    const members=classNames(row);
    if (!members.some(n=>registered.has(legacyClassKey(n)))) return row;
    check(validMembership(row),setupIssue);
    return {...row,className:[members.map(n=>registered.has(legacyClassKey(n)) ? substitute(n) : n).join(','),
      membership(row)[1]].filter(Boolean).join(' · ')};
  }
  const plan=nativeGrid({...data,customClasses:customClasses.map(substitute),emptyClasses:emptyClasses.map(substitute),
    lessons:lessons.map(r=>rewrite(r,current)),startLessons:startLessons.map(r=>rewrite(r,prior))});
  for (const c of plan.classes) c.name=labels.get(c.name) ?? c.name;
  if (current.size) plan.warnings.push('Earlier class names contain a slash or semicolon. Rename them before transferring to a Classic file.');
  return plan;
}

function nativeGrid(data) {
  const {date,staff,lessons,emptyClasses=[],customClasses=[],formLevels}=data;
  check(Array.isArray(staff) && Array.isArray(lessons) && new Set(staff.map(t=>t.id)).size===staff.length,stale);
  const times=planTiming({...data,starts:data.starts ?? data.schoolPeriodStarts});
  const known=plannerClassMap(data.startLessons || [],[...customClasses,...emptyClasses]);
  const options={date,staff,lessons,customClasses,formLevels,emptyClasses:[...known.values()].slice(customClasses.length),
    starts:times.periods.map(p=>clock(p.startMinutes)),ends:times.periods.map(p=>clock(p.endMinutes)),
    endOfDayMinutes:times.endOfDayMinutes};
  return nativePlan(options,{separateIncomplete:true});
}

function projection(data,model) {
  const {staff,lessons}=data;
  const plan=native(data);
  const teachers=new Map(plan.teachers.map((t,i)=>[t.staffId,staff[i].id]));
  const classes=new Map(plan.classes.map(c=>[c.id,classId(c.name)]));
  for (const teacher of plan.teachers) teacher.staffId=teachers.get(teacher.staffId);
  for (const c of plan.classes) c.id=classes.get(c.id);
  const groups=new Map(), tileIds=new Map();
  for (const group of plan.v2Groups) {
    const cards=group.cards.map((id,i)=>{
      const key='block:'+group.id+':'+i;
      tileIds.set(id,key);
      return key;
    });
    groups.set(group.id,cards);
  }
  for (const tile of plan.tiles) {
    const recess=tile.kind==='recess';
    tile.classIds=tile.classIds.map(id=>classes.get(id));
    tile.teacherId=recess ? null : teachers.get(tile.teacherId);
    tile.id=recess ? 'recess:'+encodeURIComponent(tile.classIds[0]) : tileIds.get(tile.id);
    tile.source={...tile.source,teacherId:tile.teacherId,classIds:tile.classIds.slice()};
    if (tile.v2CoverFor) tile.v2CoverFor=teachers.get(tile.v2CoverFor);
  }
  for (const mat of plan.mats)
    mat.targetId=(mat.target==='teacher' ? teachers : classes).get(mat.targetId);
  plan.revision=plan.v2Version=data.version ?? 0;
  plan.status=data.confirmedVersion===plan.v2Version ? 'confirmed' : 'draft';
  plan.parity=data.parity || null;
  for (const p of plan.periods) {
    p.start=clock(p.startMinutes);
    p.end=clock(p.endMinutes);
  }
  plan.baseline={...plan.baseline,parity:plan.parity,teachers:clone(plan.teachers.filter(t=>!t.adhoc)),
    classes:clone(plan.classes.filter(c=>!c.adhoc))};
  if (plan.v2Recesses?.length || plan.v2Mats?.length) {
    plan.v2Supplementary=true;
    plan.warnings.push('V2 keeps '+(plan.v2Recesses?.length || 0)+' individual breaks and '+
      (plan.v2Mats?.length || 0)+' special suspension markers. Use Manage recess or Manage suspensions to review them.');
  }
  if (plan.v2Recesses?.length && data.customClasses?.length)
    plan.warnings.push('Deleting a custom class also removes its individual break in V2.');
  if (lessons.some(row=>row.coverFor)) plan.warnings.push('Use Review existing relief in V2 to change linked cover.');
  if (lessons.some(row=>row.suspended && !row.mat))
    plan.warnings.push('Suspended lessons are shown in the Card Pit. Placing a suspended card restores it to the timetable.');
  // Native recovery indexes describe an unedited file only. Regenerate
  // recovery JSON from the checked V2 rows after making Classic edits.
  for (const key of ['v2Groups','v2FormRows','v2ClassRows','v2Recesses','v2Mats']) delete plan[key];
  const splitIds=reference(plan,groups,data);
  model.validate(plan);
  return {plan,groups,splitIds};
}

export function toClassic(data,model) {
  return projection(data,model).plan;
}

// Only an explicit manager edit can retire a previously saved label.
// File imports still cannot implicitly remove or replace a custom class.
function checkClassChanges(data,{customClasses,emptyClasses,classChanges},lessons) {
  const original=data.customClasses || [];
  if (classChanges===undefined) {
    check(original.every(name=>customClasses.includes(name)),setupIssue);
    return;
  }
  check(Array.isArray(classChanges) && classChanges.length && classChanges.length<=original.length,setupIssue);
  const edited=new Map(), retired=new Set();
  for (const change of classChanges) {
    const {name,next,action}=change || {};
    const rename=action==='rename';
    check(original.includes(name) && !edited.has(name) && (rename || action==='delete') &&
      Object.keys(change).every(k=>k==='action' || k==='name' || (rename && k==='next')) &&
      (!rename || validClasses([next]) && next!==name && !/[;/]/.test(next)),setupIssue);
    if (!rename || legacyClassKey(name)!==legacyClassKey(next)) retired.add(legacyClassKey(name));
    edited.set(name,change);
  }
  const expected=original.flatMap(name=>edited.get(name)?.action==='delete' ? [] : [edited.get(name)?.next ?? name]);
  check(expected.every((name,i)=>customClasses[i]===name),setupIssue);
  check(![...customClasses,...emptyClasses,...lessons.flatMap(r=>[...classNames(r),...plannerClassNames(r)])].some(name=>retired.has(legacyClassKey(name))),
    'This edit reuses a removed class name. Save the class change separately first.');
}

function reviewed(data,{lessons,setup}) {
  if (!setup) return {...data,lessons};
  const {customClasses,emptyClasses,guests=[],formLevels=data.formLevels}=setup;
  check(data.canApply && validClasses(customClasses) && validClasses(emptyClasses,1000) &&
    validClasses([...customClasses,...emptyClasses],1000) &&
    customClasses.every(n=>!/[;/]/.test(n) || data.customClasses?.includes(n)) &&
    emptyClasses.every(n=>!/[;/]/.test(n) || data.emptyClasses?.includes(n)) &&
    (data.emptyClasses || []).every(n=>emptyClasses.includes(n)) &&
    (formLevels===undefined || validFormLevels(formLevels,customClasses) && formLevels.every(f=>emptyClasses.includes(f.name))) &&
    (data.formLevels || []).every(f=>formLevels.some(n=>n.name===f.name && n.level===f.level)),setupIssue);
  checkClassChanges(data,setup,lessons);
  check(Object.keys(setup).every(key=>['customClasses','emptyClasses','formLevels','classChanges','guests','starts','ends','endOfDayMinutes'].includes(key)) &&
    Array.isArray(guests) && guests.every(g=>guestId(g.id) && typeof g.name==='string' && g.name.trim() &&
    g.name.length<=100 && Object.keys(g).every(k=>k==='id'||k==='name')) && data.staff.length+guests.length<=400,setupIssue);
  return {...data,...setup,lessons,staff:[...data.staff,...guests.map(g=>({...g,guest:true}))]};
}

// Only the locally reviewed V2 interchange candidate is attached to the
// undoable plan. An uploaded Classic envelope is never a save authority.
export function importClassic(data,model,lessons,classImport) {
  const candidate=clone({lessons,...(classImport ? {setup:classImport} : {})});
  const plan=toClassic(reviewed(data,candidate),model);
  plan.v2Import=candidate;
  return plan;
}

// Retaining a draft runs after every click. Reuse a private projection of
// the exact input, never the editable plan or a projection from another tab.
const bases=new WeakMap();
function baseFor(data,source,model) {
  const fingerprint=JSON.stringify([source.date,source.version,source.staff,source.lessons,
    source.startLessons,source.initialTiming,source.initialClasses,source.startLinksVerified,source.starts ?? source.schoolPeriodStarts,
    source.ends,source.endOfDayMinutes,source.parity,source.customClasses,source.emptyClasses,source.formLevels]);
  const saved=bases.get(data.lessons);
  if (saved?.model===model && saved.fingerprint===fingerprint) return saved.base;
  const base=projection(source,model);
  // The private source for subsequent baseline checks is never edited.
  model.canonical(base.plan);
  bases.set(data.lessons,{model,fingerprint,base});
  return base;
}

function editedSetup(data,source,base,plan) {
  const pending=plan.v2Import?.setup;
  const known=new Map(base.classes.map(c=>[c.id,c]));
  const current=new Map(plan.classes.map(c=>[c.id,c]));
  let edited=source;
  for (const c of known.values()) {
    const value=current.get(c.id);
    if (same(c,value)) continue;
    check(data.canApply && c.adhoc && (!value || same({...c,name:value.name},value)),setupIssue);
    const command=value ? {action:'rename',name:c.name,next:value.name} : {action:'delete',name:c.name};
    if (!value) {
      // A special V2 marker can refer to several forms. It is invisible
      // to Classic, so deleting a class must not silently drop that mat.
      const visible=new Set(base.mats.map(m=>m.id));
      check(!edited.lessons.some(r=>r.mat && !visible.has(r.id) &&
        namesIn(r,known).some(n=>classId(n)===c.id)),
        'Review the shared suspension marker in V2 before deleting this class.');
    }
    edited=changeClass(edited,command);
  }
  const extra=plan.classes.filter(c=>!known.has(c.id));
  check(extra.every(c=>c.adhoc && !c.traditional && !c.level && !c.venue && !/[;/]/.test(c.name)),setupIssue);
  const existing=new Set(base.teachers.map(t=>t.staffId));
  const guests=plan.teachers.filter(t=>!existing.has(t.staffId)).map(t=>{
    check(t.adhoc && t.name===t.timetableName && guestId(t.staffId),setupIssue);
    return {id:t.staffId,name:t.name};
  });
  if (edited===source && !extra.length && !guests.length) return {edited,setup:pending};
  // Compose retained edits by the original class identity. A rename
  // followed by deletion is one deletion. Undo never leaves an operation.
  const {classChanges:prior=[],...rest}=pending || {};
  const previous=new Map(prior.map(change=>[change.name,change]));
  const classChanges=[];
  for (const name of data.customClasses || []) {
    const old=previous.get(name);
    const next=old?.action==='delete' ? undefined : current.get(classId(old?.next ?? name))?.name;
    if (!next) classChanges.push({action:'delete',name});
    else if (next!==name) classChanges.push({action:'rename',name,next});
  }
  const customClasses=[...(edited.customClasses || []),...extra.map(c=>c.name)];
  const all=[...(pending?.guests || []),...guests];
  const setup={...rest,customClasses,emptyClasses:source.emptyClasses || [],
    ...(classChanges.length ? {classChanges} : {}),...(all.length ? {guests:all} : {})};
  if (!all.length && !classChanges.length && !setup.starts &&
      same(setup.formLevels ?? data.formLevels,data.formLevels) &&
      same(customClasses,data.customClasses || []) && same(setup.emptyClasses,data.emptyClasses || [])) return {edited};
  return {edited,setup};
}

function content(tile,classes,row,before) {
  const {subject,venue,group}=tile;
  check(!group.includes(' · ') && group===group.trim(),'Use a single teaching group for each tile.');
  const sameClasses=before && same(namesIn(row,new Set(before.classIds)).map(legacyClassKey),
    tile.classIds.map(id=>legacyClassKey(classes.get(id))));
  const label=sameClasses ? membership(row)[0] : tile.classIds.map(id=>classes.get(id)).join(', ');
  const className=sameClasses && before.group===group ? row.className : [label,group].filter(Boolean).join(' · ');
  return {className,...(!label && group ? {groupOnly:true} : {}),subject,venue};
}

// Partition a block by the resulting teacher team and content. Moving
// one cell must not duplicate its former team, periods or suspension.
function rebuild(row,ids,before,after,classes,nextId,splitIds) {
  const unchanged=(old,tile)=>old.teacherId===tile.teacherId && old.period===tile.period &&
    old.location===tile.location && old.subject===tile.subject && old.venue===tile.venue &&
    old.group===tile.group && same(old.classIds,tile.classIds);
  if (ids.every(id=>unchanged(before.get(id),after.get(id)))) return [row];
  const slots=periods(row.periods);
  if (!slots.length) slots.push(null);
  const teams=new Map();
  let hasRemainder=false;
  for (const [index,id] of ids.entries()) {
    const tile=after.get(id), old=before.get(id);
    const pit=tile.location==='pit', suspended=pit && !!row.suspended;
    const original=slots[index%slots.length], period=pit ? original : tile.period;
    const fields={...content(tile,classes,row,old),suspended,
      ...(pit && (!suspended || row.pit) ? {pit:true} : {})};
    const key=JSON.stringify([original,period,fields]);
    const entries=teams.get(key) || [];
    let team=entries.find(item=>!item.fields.teachers.includes(tile.teacherId));
    if (!team) entries.push(team={fields:{...fields,teachers:[]},period,changed:[],transfer:false,anchor:id});
    if (splitIds.get(id)===row.id) team.anchor=id;
    team.fields.teachers.push(tile.teacherId);
    if (unchanged(old,tile)) hasRemainder=true;
    else team.changed.push(id);
    team.transfer ||= tile.teacherId!==old.teacherId;
    teams.set(key,entries);
  }
  const blocks=[];
  for (const entries of teams.values()) for (const {fields,period,changed,transfer,anchor} of entries) {
    // Two transferred slots may arrive in reverse order. Keep their
    // source IDs distinct while preserving each simultaneous team.
    const placed=row.pit && !fields.pit && splitIds.has(anchor);
    const key=JSON.stringify([fields,placed || (hasRemainder && transfer) ? period : null]);
    let block=blocks.find(b=>b.key===key && !b.slots.includes(period));
    if (!block) blocks.push(block={key,fields,slots:[],changed:[],anchor});
    if (splitIds.get(anchor)===row.id) block.anchor=anchor;
    block.slots.push(period);
    block.changed.push(...changed);
  }
  const retained=blocks.find(b=>splitIds.get(b.anchor)===row.id) || blocks.find(b=>!b.changed.length) || blocks[0];
  return blocks.map(b=>{
    const parked=row.pit || (!b.changed.length && b.fields.pit);
    // When the anchor moves, the teammate staying behind still owns
    // its original slot. Give that single period its own source ID.
    const anchor=b.changed.length===1 ? b.changed[0] : (parked || b.slots.length===1) ? b.anchor : null;
    return {id:b===retained ? row.id : nextId(anchor),...b.fields,
      periods:same(b.slots.sort((a,c)=>a-c),slots) ? row.periods : b.slots.join(',')};
  });
}

function breakRow(row,tile,model,plan) {
  if (!tile) return clone(row); // An individual break edited by V2.
  if (tile.location==='pit') return {...row,pit:true};
  const slots=model.tilePeriods(plan,tile);
  const result={...row,periods:same(periods(row.periods),slots) ? row.periods : slots.join(',')};
  delete result.pit;
  return result;
}

export function fromClassic(plan,data,model) {
  check(plan?.date===data.date && plan.v2Version===(data.version ?? 0),stale);
  const source=plan.v2Import ? reviewed(data,plan.v2Import) : data;
  const {plan:base,groups,splitIds}=baseFor(data,source,model);
  check(plan.baselineId===base.baselineId,stale);
  model.validate(plan,{baseline:base.baseline,previous:base});
  const {setup,edited}=editedSetup(data,source,base,plan);
  const classes=new Map(plan.classes.map(c=>[c.id,c.name]));
  const before=new Map(base.tiles.map(t=>[t.id,t])), after=new Map(plan.tiles.map(t=>[t.id,t]));
  for (const [id,prior] of before) {
    const tile=after.get(id);
    check(tile?.kind===prior.kind,stale);
    check(!tile.offlineSource && !tile.importedRelief && tile.v2CoverFor===prior.v2CoverFor &&
      same(tile.v2CoverRef,prior.v2CoverRef),'Use Review existing relief in V2 to change linked cover.');
  }
  const reserved=new Set([...source.lessons,...(source.startLessons || [])].map(r=>r.id));
  let serial=0;
  function nextId(tileId) {
    let id=splitIds.get(tileId);
    while (!id || reserved.has(id)) id='classic_'+(++serial);
    reserved.add(id);
    return id;
  }
  const breaks=new Map(base.tiles.filter(t=>t.kind==='recess').map(t=>[t.v2Id,t.id]));
  const markers=new Map(plan.mats.map(m=>[m.id,m]));
  const originalMats=new Map(base.mats.map(m=>[m.id,m]));
  check(markers.size===plan.mats.length,'Check duplicate suspension markers.');
  const lessons=[];
  for (const row of edited.lessons) {
    if (row.mat) {
      const prior=originalMats.get(row.id), mat=markers.get(row.id);
      if (!prior) lessons.push(clone(row));
      else if (mat) {
        check(same({...prior,reason:mat.reason},mat),'Remove the suspension marker before changing its scope.');
        lessons.push({...row,subject:mat.reason});
      }
    } else if (row.recess) lessons.push(breakRow(row,after.get(breaks.get(row.id)),model,plan));
    else lessons.push(...rebuild(row,groups.get(row.id),before,after,classes,nextId,splitIds));
  }
  for (const tile of plan.tiles) if (!before.has(tile.id)) {
    check(tile.kind==='lesson' && !tile.importedRelief && !tile.offlineSource && !tile.v2CoverFor,
      'Use V2 to import and review existing relief.');
    const pit=tile.location==='pit';
    lessons.push({id:nextId(),...content(tile,classes),teachers:[tile.teacherId],
      periods:String((pit ? tile.source.period : tile.period) ?? ''),suspended:false,...(pit ? {pit:true} : {})});
  }
  for (const mat of plan.mats) if (!originalMats.has(mat.id)) {
    const teacher=mat.target==='teacher';
    lessons.push({id:nextId(),mat:mat.target,subject:mat.reason,
      periods:mat.fromPeriod===mat.toPeriod ? String(mat.fromPeriod) : mat.fromPeriod+'-'+mat.toPeriod,
      teachers:teacher ? [mat.targetId] : [],className:teacher ? '' : classes.get(mat.targetId),venue:'',suspended:true});
  }
  guardCoverEdit(source.lessons,lessons);
  const result={lessons,...(setup ? {setup:clone(setup)} : {})};
  // Recheck V2 field lengths, unique names, linked records and collisions
  // with breaks that Classic cannot display. The server still validates.
  native(reviewed(data,result));
  return clone(result);
}
