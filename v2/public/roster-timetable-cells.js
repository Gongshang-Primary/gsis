// The screens, print and Excel share presentation cells. These projections
// never change the stored teacher duties or the allocation model.
import {membership,timetableHeadings,sourceGroup} from './roster-membership.js';
import {recessFormKey} from './roster-rules.js';
import {periods} from './roster-periods.js';

const order=new Intl.Collator('en',{numeric:true});

export function recordedClasses(day) {
  return day.appliedRecess?.forms?.map(form=>form.name) ||
    day.formClasses?.map(form=>form.name) || day.classLabels || day.classBreaks?.map(row=>row.className) || [];
}

// Project only the break for a requested class. Do not infer a form from
// a class shaped group, or a break from a missing pre-application snapshot.
export function classBreaks(day,allowed) {
  if (day.classBreaks) return day.classBreaks.filter(row=>allowed.has(row.className))
    .map(({className,periods})=>({className,periods:[...periods]}));
  const applied=day.appliedRecess;
  if ((day.staplerDate || applied) && (day.staplerDate!==day.date ||
      !Number.isSafeInteger(applied?.version) || applied.version<1 ||
      !Array.isArray(applied.forms) || !Array.isArray(applied.breaks))) return [];
  const forms=applied?.forms || day.formClasses || [];
  const defaults=applied ? applied.defaults : day.baselineRecess;
  const levels=new Map(forms.map(form=>[recessFormKey(form.name),form.level]));
  const placed=new Map((applied?.breaks || []).map(row=>[recessFormKey(row.className),row.periods]));
  const rows=[];
  for (const className of allowed) {
    const key=recessFormKey(className);
    if (!levels.has(key)) continue;
    const slots=placed.get(key) ?? defaults?.[levels.get(key)];
    if (slots?.length) rows.push({className,periods:[...slots]});
  }
  return rows;
}

export const fields=type=>type==='teacher' ?
  [['subject','Subject'],['className','Class'],['venue','Venue'],['group','Group']] :
  type==='class' ?
    [['subject','Subject'],['teachers','Teachers'],['group','TG'],['venue','Venue'],
      ['shared','Shared classes'],['tgTeachers','Teachers in TG lessons']] :
    [['subject','Subject'],['teachers','Teachers'],['sourceClass','Class'],['venue','Venue'],['group','Group']];

export function visibleFields(type,hidden) {
  return fields(type).filter(([key])=>!hidden?.has(key) && !(key==='tgTeachers' && hidden?.has('teachers')));
}
export function cardLines(card,visible,type) {
  if (card.recess) return ['Recess'];
  const hideTeam=type==='class' && card.tg &&
    !visible.some(([key])=>key==='tgTeachers');
  const content=visible.map(([key])=>key==='teachers' && hideTeam ? '' : card[key]).filter(Boolean);
  if (!content.length) content.push('Lesson');
  if (card.suspended) content.push('Suspended');
  return content;
}

// Combine only identical source cards before applying display preferences.
// Different rooms stay separate even if the user hides the venue field.
function teamCards(cells) {
  for (const slots of cells.values()) for (const [p,cards] of slots) {
    if (cards.length<2) continue;
    // Collect a whole team before sorting. Large shared lessons can
    // repeat for hundreds of teachers across both complete weeks.
    const byCard=new Map();
    for (const card of cards) {
      const key=JSON.stringify([card.subject,card.className,card.group,card.venue || '',!!card.suspended]);
      const team=byCard.get(key);
      if (!team) { byCard.set(key,{card}); continue; }
      team.people ??= new Set(team.card.people);
      for (const name of card.people) team.people.add(name);
    }
    slots.set(p,[...byCard.values()].map(team=>{
      if (!team.people) return team.card;
      const people=[...team.people].sort(order.compare);
      return {...team.card,people,teachers:people.join(', ')};
    }));
  }
}

export function indexDay(day) {
  return index(day,membership);
}

// The complete import keeps the class and group in separate original
// columns. A literal middle dot in either column is part of the label.
export function indexSourceDay(day,scope) {
  return index(day,row=>[row.label,row.group],scope);
}

function index(day,labels,scope) {
  // Source sheets may span 400 teachers and 40 periods per weekday.
  // Build only the requested sheets, retaining the full team on each.
  const visible=(type,name)=>!scope || scope.type===type && scope.names.has(name);
  const names=new Map(day.staff.map(row=>[row.id,row.name]));
  const teachers=new Map(), ambiguous=new Set();
  for (const {name} of day.staff) {
    if (!name || !visible('teacher',name)) continue;
    if (teachers.has(name)) ambiguous.add(name);
    teachers.set(name,new Map());
  }
  for (const name of ambiguous) teachers.delete(name);
  const classes=new Map(recordedClasses(day).filter(name=>visible('class',name)).map(name=>[name,new Map()]));
  const groups=new Map();
  let last=0;
  for (const lesson of day.lessons) {
    if (scope?.type==='teacher' && !lesson.teachers.some(id=>teachers.has(names.get(id)))) continue;
    const [className,group]=labels(lesson);
    const linked=timetableHeadings(className), tg=sourceGroup(lesson.subject,linked,group);
    if (scope?.type==='class' && !linked.some(name=>scope.names.has(name))) continue;
    if (scope?.type==='tg' && !scope.names.has(tg)) continue;
    for (const name of linked) if (visible('class',name) && !classes.has(name)) classes.set(name,new Map());
    if (tg && visible('tg',tg) && !groups.has(tg)) groups.set(tg,new Map());
    const people=lesson.teachers.map(id=>names.get(id)).sort(order.compare);
    const card={
      subject:lesson.subject,className,sourceClass:className,
      shared:linked.length>1 ? 'Classes: '+className : '',
      group:lesson.groupOnly ? 'TG '+group : group,tg,
      classes:[...linked].sort(),people,teachers:people.join(', '),
      venue:lesson.venue,suspended:lesson.suspended,
    };
    const targets=[...linked.map(name=>classes.get(name)),groups.get(tg),
      ...people.map(name=>teachers.get(name))].filter(Boolean);
    for (const p of periods(lesson.periods)) {
      last=Math.max(last,p);
      for (const slots of targets) {
        if (!slots.has(p)) slots.set(p,[]);
        slots.get(p).push(card);
      }
    }
  }
  teamCards(classes);
  teamCards(groups);
  for (const {className,periods:slots} of classBreaks(day,new Set(classes.keys()))) {
    const cells=classes.get(className);
    for (const p of slots) {
      const marker={recess:true,subject:'Recess',classes:[className],people:[]};
      cells.set(p,[marker,...(cells.get(p) || [])]);
      last=Math.max(last,p);
    }
  }
  return {teacher:teachers,class:classes,tg:groups,last,ambiguous};
}
