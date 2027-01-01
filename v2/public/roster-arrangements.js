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
  return !!current && JSON.stringify(item.combineDetails)===JSON.stringify([current.id,...lessonDetails(current)]);
}
export function validChoice(data,choice) {
  const colleague=data.colleagues.find(c=>c.id===choice.staffId);
  return data.lessons.some(l=>l.period===choice.period && (!choice.lessonId || l.id===choice.lessonId)) &&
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

export function arrangements({date,name,starts,load,selected=[],onKeep}) {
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
  filter.append(input);
  const refresh=button('Refresh availability',update);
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
    onKeep([...choices.values()]);
    panel.close();
  },'primary');
  actions.append(el('span','Draft only. No request is sent. The duty team reviews combinations in Assign Relief.'),keep);
  panel.append(heading,sub,tools,status,scroll,summary,actions);
  document.body.append(panel);
  const choices=new Map(selected.filter(c=>c.staffId).map(c=>[c.period,{...c}]));
  let data, active;
  input.oninput=()=>{if (data) draw();};
  panel.onclose=()=>panel.remove();
  panel.showModal();
  update();
  return panel;

  async function update() {
    data=null;
    active=null;
    refresh.disabled=keep.disabled=true;
    status.textContent='Checking availability…';
    table.replaceChildren();
    summary.replaceChildren();
    try {
      const result=await load();
      if (!panel.open) return;
      data=result;
      draw();
    } catch(error) {
      data=null;
      status.textContent=error.message || 'Unable to check availability. Refresh to try again.';
    } finally {
      refresh.disabled=false;
    }
  }

  function draw() {
    const {lessons,colleagues}=data;
    sub.textContent=(data.name || name)+' · '+day;
    const query=input.value.trim().toLowerCase();
    const visible=colleagues.filter(c=>c.name.toLowerCase().includes(query));
    status.textContent=active ?
      'For P'+active.period+', choose a blank slot for cover or an existing class to combine. Availability is checked again when you submit.' :
      'Choose your lesson in the first row, then a colleague in the same period column.';
    if (data.message) status.append(el('span',' '+data.message));
    const left=scroll.scrollLeft, top=scroll.scrollTop;
    table.replaceChildren();
    const header=table.createTHead().insertRow();
    header.append(el('th','Teacher'));
    for (const p of periods) {
      const th=el('th','P'+p,p===active?.period ? 'current-period' : '');
      if (starts?.[p]) th.append(el('br'),starts[p],el('br'),periodEnd(p,starts));
      header.append(th);
    }
    const body=table.createTBody();
    const first=body.insertRow();
    const label=el('th',data.name || name);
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
      tr.append(el('th',c.name));
      for (const p of periods) {
        const cell=tr.insertCell();
        const text=c.lessons.filter(l=>l.period===p).map(describe).join(' / ');
        if (active?.period===p) {
          cell.className='current-period';
          const combine=c.combine?.includes(p);
          if (combine || c.available.includes(p)) {
            const chosen=choices.get(p)?.staffId===c.id && validChoice(data,choices.get(p));
            const b=button(text,()=>{
              if (chosen) choices.delete(p);
              else choices.set(p,{period:p,lessonId:active.id,staffId:c.id,
                ...(combine ? {combine:true,combineDetails:combinationDetails(c,p)} : {})});
              draw();
              table.tBodies[0].rows[visible.indexOf(c)+1].cells[p+1].querySelector('button').focus({preventScroll:true});
            });
            b.title=(combine ? 'Combine with ' : 'Cover by ')+c.name+' · P'+p;
            b.setAttribute('aria-label',b.title);
            b.setAttribute('aria-pressed',String(chosen));
            b.className=chosen ? 'arrange-chosen' : '';
            if (chosen) b.prepend('✓ ');
            cell.append(b);
            continue;
          }
          cell.classList.add('arrange-busy');
        }
        cell.textContent=text;
      }
    }
    scroll.scrollTop=top;
    scroll.scrollLeft=left;
    summary.replaceChildren();
    if (!visible.length && lessons.length) summary.append(el('span',query ? 'No matching colleagues.' : 'No eligible colleagues.'));
    keep.disabled=false;
    for (const choice of choices.values()) {
      const colleague=colleagues.find(c=>c.id===choice.staffId);
      const valid=validChoice(data,choice);
      if (!valid) keep.disabled=true;
      const label='P'+choice.period+' · '+(valid ? (choice.combine ? 'Combine · ' : '')+colleague.name : 'Unavailable. Remove this choice.');
      const remove=button(label+' ×',()=>{choices.delete(choice.period);draw();});
      remove.setAttribute('aria-label','Remove '+label);
      summary.append(remove);
    }
  }
}
