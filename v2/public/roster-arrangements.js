import { lessonOrigins } from './roster-lesson-origin.js';
import { membership } from './roster-membership.js';
import { el, button } from './ui.js';
import { periodEnd } from './absence-periods.js';
import { periods as lessonPeriods } from './suite-roster-policy.js';

const periods=Array.from({length:17},(_,i)=>i);
const describe=l=>[l.groupName,l.subject,lessonLabel(l),l.venue].filter(Boolean).join(' · ') || 'Lesson';

// A teacher can edit a lesson without replacing its ID. Compare the fields seen
// at review, including the colleague's own class when proposing a combination.
// A class and a teaching group can share a label. A summary alone cannot
// distinguish the members of a shared room. Keep ordinary records unchanged.
export function lessonScope(lesson) {
  if (lesson.members) return JSON.stringify(lesson.members.map(m=>[m.className,m.groupOnly===true]));
  return lesson.groupOnly ? 'TG' : '';
}
export function lessonLabel(lesson) {
  if (lesson.members) return lesson.members.map(lessonLabel).join(' + ');
  const name=lesson.className ?? lesson.classId;
  return lesson.groupOnly ? 'TG '+name : name;
}
export function lessonDetails(l) {
  const fields=[l.subject || '',l.className || '',l.venue || '',l.groupName || ''];
  const scope=lessonScope(l);
  if (scope) fields.push(scope);
  return fields;
}
// Describe the verified snapshot only. A timetable can reuse the same
// lesson ID, period and even class label after the report was submitted.
export function savedLessonLabel(details) {
  const unknown='Original lesson details unavailable';
  if (!Array.isArray(details) || ![4,5].includes(details.length) ||
      !details.every(value=>typeof value==='string')) return unknown;
  const [subject,className,venue,groupName,scope]=details;
  let members=[[className,scope==='TG']];
  if (scope && scope!=='TG') {
    try { members=JSON.parse(scope); } catch { return unknown; }
    if (!Array.isArray(members) || !members.length || !members.every(pair=>Array.isArray(pair) &&
        pair.length===2 && typeof pair[0]==='string' && typeof pair[1]==='boolean')) return unknown;
  }
  const labels=members.map(([className,groupOnly])=>{
    const [name,group]=membership({className,groupOnly});
    return [name && 'Class '+name,group && 'TG '+group].filter(Boolean).join(' · ');
  });
  return [subject,labels.filter(Boolean).join(' + '),groupName && 'TG '+groupName,venue && 'Venue '+venue]
    .filter(Boolean).join(' · ') || unknown;
}
export function matchesReviewedLesson(item,demand) {
  return !!demand && demand.period===item.period && demand.lessonId===item.lessonId &&
    (!item.lessonDetails ? !lessonScope(demand) : JSON.stringify(item.lessonDetails)===JSON.stringify(
      lessonDetails({...demand,className:demand.classId,venue:demand.venueId,groupName:demand.groupId})));
}
export function combinationLabel(details) {
  if (!details) return '';
  const [,subject,className,venue,groupName,scope]=details;
  return [subject,lessonLabel({className,groupOnly:scope==='TG'}),venue,groupName].filter(Boolean).join(' · ');
}
export function combinationDetails(colleague,period) {
  const lesson=colleague?.lessons.find(l=>l.period===period);
  return lesson && [lesson.id,...lessonDetails(lesson)];
}
export function combinationMatches(day,item) {
  const current=day.lessons.find(l=>!l.suspended && l.teachers.includes(item.staffId) &&
    lessonPeriods(l.periods).includes(item.period));
  return !!current && JSON.stringify(item.combineDetails)===JSON.stringify([lessonOrigins(day)(current.id,item.period),...lessonDetails(current)]);
}
export function sameProposal(a,b) {
  return a?.staffId===b?.staffId && (a?.combine===true)===(b?.combine===true) &&
    JSON.stringify(a?.combineDetails)===JSON.stringify(b?.combineDetails);
}
export function validChoice(data,choice) {
  const colleague=data.colleagues.find(c=>c.id===choice.staffId);
  return data.lessons.some(l=>l.period===choice.period && (!choice.lessonId || l.id===choice.lessonId)) &&
    (!choice.colleagueReview || choice.colleagueReview === colleague?.review) &&
    !!colleague?.[choice.combine ? 'combine' : 'available']?.includes(choice.period) &&
    (!choice.combineDetails || JSON.stringify(choice.combineDetails)===JSON.stringify(combinationDetails(colleague,choice.period)));
}

// Never attach saved text or a proposed colleague to a different lesson
// solely because its period or timetable ID was reused.
export function sameSavedLesson(view, item) {
  const lesson = view.lessons.find(l => l.period === item.period && l.id === item.lessonId);
  return !!lesson && JSON.stringify(item.lessonDetails) === JSON.stringify(lessonDetails(lesson));
}

export function canKeepArrangement(view, item) {
  return !view.unverified?.includes(item.period) && sameSavedLesson(view, item) && (!item.staffId ||
    ((!item.combine || !!item.combineDetails) && validChoice(view, item)));
}

export function arrangements({date,name,starts,load,selected=[],savedChoices,onKeep}) {
  const panel=el('dialog',null,'roster-arrange');
  const title='Arrange relief with colleagues';
  panel.setAttribute('aria-label',title);
  const heading=el('div',null,'arrange-tools');
  const close=button('×',()=>panel.close());
  close.setAttribute('aria-label','Close arrangements');
  heading.append(el('h2',title),close);
  const when=new Date(date);
  const fmt=options=>when.toLocaleDateString('en-GB',{timeZone:'UTC',...options});
  const day=fmt({day:'numeric',month:'short',year:'numeric'})+' ('+fmt({weekday:'short'})+')';
  const sub=el('strong',name+' · '+day);
  const tools=el('div',null,'arrange-tools');
  const filter=el('label','Find colleagues'), input=el('input');
  input.type='search';
  input.placeholder='Enter part of a name';
  input.autocomplete='off';
  filter.append(input);
  const refresh=button('Refresh',update);
  refresh.setAttribute('aria-label','Refresh availability');
  refresh.title='Refresh availability';
  tools.classList.add('arrange-search');
  tools.append(filter,refresh);
  const status=el('p');
  status.setAttribute('role','status');
  const scroll=el('div',null,'arrange-scroll'), summary=el('div',null,'arrange-summary');
  const table=el('table');
  table.setAttribute('aria-label','Colleague availability');
  scroll.append(table);
  const actions=el('div',null,'arrange-tools');
  const keep=button('Keep arrangements',()=>{
    if (keep.disabled) return;
    try {
      if (onKeep([...choices.values()],data)!==false) panel.close();
    } catch (error) {
      status.textContent=error.message;
    }
  },'primary');
  actions.append(el('span',savedChoices ? 'Keep to review your changes. No request is sent or duty assigned.' :
    'Draft only. No request is sent. The duty team reviews class combinations.'),keep);
  panel.append(heading,sub,tools,status,scroll,summary,actions);
  document.body.append(panel);
  const byPeriod=items=>new Map(items.filter(c=>c.staffId).map(c=>[c.period,{...c}]));
  let choices=byPeriod(selected), original, review, data, active;
  input.oninput=()=>{if (data) draw();};
  // Keep the lesson directly below its period when the roster scrolls.
  // Large text and short screens must still leave room for a colleague.
  function pin() {
    const header=table.tHead, owner=table.tBodies[0]?.rows[0];
    if (!header || !owner) return;
    const height=header.getBoundingClientRect().height;
    const space=scroll.clientHeight-height-owner.getBoundingClientRect().height;
    const row=table.tBodies[0].rows[1];
    const pinned=space>=Math.max(64,row?.offsetHeight || 0);
    scroll.classList.toggle('pin-lesson',pinned);
    scroll.style.setProperty('--period-heading',height+'px');
    scroll.style.scrollPaddingTop=(height+(pinned ? owner.offsetHeight : 0))+'px';
    scroll.style.scrollPaddingLeft=owner.cells[0].offsetWidth+'px';
  }
  const size=new ResizeObserver(pin);
  panel.onclose=()=>{size.disconnect();panel.remove();};
  panel.showModal();
  update();
  return panel;

  async function update() {
    data=null;
    active=null;
    refresh.disabled=keep.disabled=true;
    size.disconnect();
    status.textContent='Checking availability…';
    table.replaceChildren();
    summary.replaceChildren();
    try {
      const result=await load();
      if (!panel.open) return;
      if (savedChoices && !result.review) {
        status.textContent=result.message || 'No lessons available. Refresh to check again.';
        return;
      }
      // A fresh review can mean that the same staff ID belongs to a
      // different account. Never carry a draft choice across that boundary.
      const reset=savedChoices && review && review!==result.review;
      if (savedChoices && (!review || reset)) {
        original=byPeriod(savedChoices(result));
        choices=new Map(original);
        review=result.review;
      }
      data=result;
      draw();
      if (reset) status.prepend('The review changed or expired. Unsaved choices were cleared. Choose again. ');
    } catch(error) {
      data=null;
      status.textContent=error.message || 'Unable to check availability. Refresh to try again.';
    } finally {
      refresh.disabled=false;
    }
  }

  function focusLesson(period) {
    const lesson=table.tBodies[0].rows[0].cells[period+1].querySelector('button');
    if (!lesson) return input.focus();
    lesson.focus({preventScroll:true});
    lesson.scrollIntoView({block:'nearest',inline:'nearest'});
  }

  function draw() {
    const {lessons,colleagues}=data;
    const currentStarts=data.periodStarts || starts;
    sub.textContent=(data.name || name)+' · '+day;
    const query=input.value.trim().toLowerCase();
    const visible=colleagues.filter(c=>c.name.toLowerCase().includes(query));
    status.textContent=active ?
      'P'+active.period+' · Choose Provide cover or Combine class. We check again on submission.' :
      'Choose your lesson in the first row, then a colleague in that column.';
    if (data.message) status.append(el('span',' '+data.message));
    const left=scroll.scrollLeft, top=scroll.scrollTop;
    table.replaceChildren();
    const header=table.createTHead().insertRow();
    const teacher=el('th','Teacher');
    teacher.scope='col';
    header.append(teacher);
    for (const p of periods) {
      const th=el('th','P'+p,p===active?.period ? 'current-period' : '');
      th.scope='col';
      if (currentStarts?.[p]) th.append(el('br'),currentStarts[p],el('br'),periodEnd(p,currentStarts));
      header.append(th);
    }
    const body=table.createTBody();
    const first=body.insertRow();
    const label=el('th',data.name || name);
    label.scope='row';
    label.append(el('br'),el('small','Absent teacher'));
    first.append(label);
    for (const p of periods) {
      const cell=first.insertCell();
      if (p===active?.period) cell.className='current-period';
      for (const lesson of lessons.filter(l=>l.period===p)) {
        const b=button(describe(lesson),()=>{
          active=lesson;
          draw();
          table.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
        });
        b.setAttribute('aria-label','P'+p+' · '+describe(lesson));
        b.setAttribute('aria-pressed',String(active===lesson));
        cell.append(b);
      }
    }
    for (const c of visible) {
      const tr=body.insertRow();
      const nameCell=el('th',c.name);
      nameCell.scope='row';
      tr.append(nameCell);
      for (const p of periods) {
        const cell=tr.insertCell();
        const text=c.lessons.filter(l=>l.period===p).map(describe).join(' / ');
        const choice=choices.get(p);
        const chosen=choice?.staffId===c.id && validChoice(data,choice);
        if (active?.period===p || chosen) {
          if (active?.period===p) cell.className='current-period';
          const combine=chosen ? choice.combine : !c.available.includes(p) && c.combine?.includes(p);
          if (combine || c.available.includes(p)) {
            const b=button(combine && text ? text : '',()=>{
              if (chosen) choices.delete(p);
              else choices.set(p,{period:p,lessonId:active.id,staffId:c.id,
                ...(c.review && {colleagueReview:c.review}),
                ...(combine ? {combine:true,combineDetails:combinationDetails(c,p)} : {})});
              draw();
              const target=table.tBodies[0].rows[visible.indexOf(c)+1].cells[p+1].querySelector('button');
              if (target) target.focus({preventScroll:true});
              else focusLesson(p);
            });
            b.title=(combine ? 'Combine with ' : 'Cover by ')+c.name+' · P'+p;
            b.setAttribute('aria-label',b.title);
            b.setAttribute('aria-pressed',String(chosen));
            b.className=chosen ? 'arrange-chosen' : combine ? 'arrange-combine' : 'arrange-cover';
            b.append(el('span',(chosen?'Selected · ':'')+(combine?'Combine class':'Provide cover')));
            cell.append(b);
            continue;
          }
          cell.classList.add('arrange-busy');
        }
        cell.textContent=text;
      }
    }
    size.disconnect();
    size.observe(scroll);
    size.observe(table.tHead);
    size.observe(first);
    pin();
    scroll.scrollTop=top;
    scroll.scrollLeft=left;
    summary.replaceChildren();
    if (!visible.length && lessons.length) summary.append(el('span',query
      ? 'No matching colleagues. Clear the search and try again.'
      : 'No eligible colleagues. Refresh availability. Ask the duty team to check the dated timetable and commitments. Free cover also needs a unique school account for each teacher in Contacts.'));
    keep.disabled=!!original && !lessons.some(l=>!sameProposal(original.get(l.period),choices.get(l.period)));
    for (const choice of [...choices.values()].sort((a,b)=>a.period-b.period)) {
      const colleague=colleagues.find(c=>c.id===choice.staffId);
      const valid=validChoice(data,choice);
      if (!valid && !sameProposal(original?.get(choice.period),choice)) keep.disabled=true;
      const label='P'+choice.period+' · '+(valid ? (choice.combine ? 'Combine · ' : '')+colleague.name : 'Unavailable. Remove this choice.');
      const remove=button(label+' ×',()=>{
        choices.delete(choice.period);
        draw();
        focusLesson(choice.period);
      });
      remove.setAttribute('aria-label','Remove '+label);
      summary.append(remove);
    }
  }
}
