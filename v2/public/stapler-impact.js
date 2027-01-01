import {el,button} from './ui.js';
import {pick} from './suite-calendar-ui.js';
import {plannerScope,classLabel} from './roster-membership.js';
import {periods} from './roster-periods.js';
import {planTiming,clock} from './stapler-times.js';

const normal=text=>text.trim().normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
const teacherIssue='Teacher links could not be verified. Check Plan staff and the saved versions.';
const timeIssue='The exact period times are unavailable. Check the period settings for both timetables.';
const overlap='A teacher has overlapping lessons. Check the timetable before comparing.';
const order=new Intl.Collator('en-SG',{numeric:true});

// Compare occupied cells, independently of card IDs and how the lesson
// is split between teachers or periods. Never infer a link from a name.
export function impactReport({state,lessons,staff,timing,school},source) {
  const roster=source==='roster';
  if (state.canEdit!==true || (roster ? state.canApply!==true : source!=='start')) return null;
  if (!roster && state.startLinksVerified!==true) return {issue:teacherIssue};
  const names=new Map(),owners=new Map(),slots=new Map();
  function collect(cards,people,hours,side) {
    if (hours?.stale) return 'Refresh Roster to check the current school times before comparing.';
    if (!Array.isArray(cards) || !Array.isArray(people)) return teacherIssue;
    const directory=new Map(people.map(p=>[p.id,p]));
    if (directory.size!==people.length) return teacherIssue;
    const times=planTiming(hours).periods.map(p=>clock(p.startMinutes)+' to '+clock(p.endMinutes));
    for (const card of cards) {
      if (card.pit || card.suspended || card.mat || card.recess) continue;
      if (!card.teachers?.length) return teacherIssue;
      const subject=card.subject.trim(),room=(card.venue || '').trim();
      const key=JSON.stringify([subject,plannerScope(card),room]);
      const label=card.groupOnly ? 'TG '+card.className : classLabel(card);
      const text=[subject || 'No subject',label || 'No class',room || 'No room'].join(' · ');
      const numbers=periods(card.periods,false);
      for (const id of card.teachers) {
        const person=directory.get(id);
        if (!id || !person?.name?.trim()) return teacherIssue;
        const name=person.name.trim()+(person.guest?' (planning only)':'');
        const title=normal(person.name);
        if ((owners.has(title) && owners.get(title)!==id) || (names.has(id) && names.get(id)!==name))
          return teacherIssue;
        owners.set(title,id);
        names.set(id,name);
        if (!slots.has(id)) slots.set(id,new Map());
        const cells=slots.get(id);
        for (const n of numbers) {
          const time=times[n];
          if (!time) return timeIssue;
          if (!cells.has(time)) cells.set(time,{teacher:name,time});
          const cell=cells.get(time);
          if (cell[side]) return overlap;
          cell[side]={key,text:'P'+n+' · '+text};
        }
      }
    }
  }
  try {
    const issue=(roster ? collect(state.operational,state.operationalStaff,school,'before') :
      collect(state.startLessons,state.staff,state.initialTiming,'before')) ||
      collect(lessons,staff,timing,'after');
    if (issue) return {issue};
  } catch {return {issue:timeIssue};}
  const rows=[];
  for (const cells of slots.values()) for (const {teacher,time,before,after} of cells.values()) {
    if (before?.key===after?.key) continue;
    rows.push({teacher,time,kind:!before?'Added':!after?'Removed':'Changed',
      before:before?.text || 'Empty',after:after?.text || 'Empty'});
  }
  rows.sort((a,b)=>order.compare(a.teacher,b.teacher) || order.compare(a.time,b.time));
  return {rows};
}

export function teacherImpact(host,input,table) {
  const details=el('details',null,'stapler-revision');
  details.append(el('summary','Teacher and time changes'));
  host.append(details);
  details.ontoggle=()=>{
    if (!details.open) return;
    details.ontoggle=null;
    const sources=[['start','Day start']];
    if (input.state.canApply===true) sources.push(['roster','Current Roster']);
    const source=pick('Compare plan with',sources,'start',load);
    const tools=el('div',null,'ops-toolbar'),body=el('div');
    const label=el('label','Compare plan with ');
    label.append(source);
    tools.append(label);
    details.append(el('p','Each teacher and time counts once. Moving a lesson to a different time removes the old slot and adds the new one.','hint'),tools,body);
    function load() {
      body.replaceChildren();
      const report=impactReport(input,source.value);
      if (!report) return;
      if (report.issue) return body.append(el('p',report.issue,'ops-warning'));
      const {rows}=report;
      const earlier=source.selectedOptions[0].text;
      if (!rows.length) return body.append(el('p','No teacher or time changes compared with '+earlier+'.'));
      const kinds=['Added','Removed','Changed'];
      const totals=kinds.map(kind=>rows.filter(r=>r.kind===kind).length+' '+kind.toLowerCase());
      body.append(el('p','All changes · '+totals.join(' · ')));
      const filters=el('div',null,'ops-toolbar'), results=el('div'), count=el('span');
      const search=el('input');
      search.type='search';
      search.placeholder='Find a teacher';
      search.setAttribute('aria-label','Find an affected teacher');
      search.oninput=filter;
      const times=[...new Set(rows.map(r=>r.time))].sort();
      const time=pick('Lesson time',[['','All times'],...times],'',filter);
      const change=pick('Type of change',[['','All changes'],...kinds],'',filter);
      const size=15;
      let offset,selected;
      const back=button('Previous changes',()=>{offset-=size;draw();});
      const next=button('Next changes',()=>{offset+=size;draw();});
      count.setAttribute('role','status');
      filters.append(search,time,change,back,count,next);
      body.append(filters,results);
      function filter() {
        const term=normal(search.value);
        selected=rows.filter(row=>normal(row.teacher).includes(term) &&
          (!time.value || row.time===time.value) && (!change.value || row.kind===change.value));
        offset=0;
        draw();
      }
      function draw() {
        back.disabled=!offset;
        next.disabled=offset+size>=selected.length;
        back.hidden=next.hidden=selected.length<=size;
        count.textContent=selected.length ? (offset+1)+' to '+Math.min(offset+size,selected.length)+' of '+selected.length : 'No matching changes';
        results.replaceChildren();
        if (!selected.length) return;
        const body=table(results,['Teacher','Time','Change',earlier,'In plan'],'Teacher and time changes');
        for (const {teacher,time,kind,before,after} of selected.slice(offset,offset+size)) {
          const name=el('th',teacher);
          name.scope='row';
          body.insertRow().append(name,el('td',time),el('td',kind),el('td',before),el('td',after));
        }
      }
      filter();
    }
    load();
  };
}
