import { el } from './ui.js';

const levels=[1,2,3,4,5,6];

// Recess times are optional. Changing the first period resets the end
// so a previous span can never be applied to a different starting time.
export function baselineEditor(host,starts,changed) {
  const panel=el('details'), timing=el('div',null,'asc-range'), rooms=el('div',null,'asc-range');
  panel.append(el('summary','Form classes and recess'),
    el('p','Set the same recess times for every imported day. Leave unknown times as Not recorded. Choose None only when a level has no recess.','hint'),timing,
    el('p','Check form classes from the full file. Enter a verified form classroom or leave it blank. Lesson venues can differ.','hint'),rooms);
  host.append(panel);
  let limit=16;
  function periods(select,from) {
    for (let n=from;n<=16;n++) {
      const option=new Option('P'+n+(starts?.[n]?' · '+starts[n]:''),n);
      option.disabled=n>limit;
      select.add(option);
    }
  }
  const rows=levels.map(level=>{
    const row=el('div',null,'toolbar'), label=el('label','Primary '+level+' recess');
    const endLabel=el('label','Through'), first=el('select'), last=el('select');
    first.setAttribute('aria-label','Primary '+level+' recess');
    last.setAttribute('aria-label','Primary '+level+' through');
    first.add(new Option('Not recorded',''));
    first.add(new Option('None','none'));
    periods(first,0);
    last.disabled=true;
    first.onchange=()=>{
      last.replaceChildren();
      last.disabled=!first.value || first.value==='none';
      if (!last.disabled) periods(last,Number(first.value));
      changed();
    };
    last.onchange=changed;
    label.append(first);
    endLabel.append(last);
    row.append(label,endLabel);
    timing.append(row);
    return {level,first,last};
  });
  let forms=[];
  function review(classes) {
    const old=new Map(forms.map(({form,room})=>[form.name,room.value]));
    rooms.replaceChildren();
    if (!classes.length) rooms.append(el('p','No form classes identified.'));
    forms=classes.map(form=>{
      const label=el('label','Classroom for '+form.name),room=el('input');
      room.maxLength=120;
      room.value=old.get(form.name) || '';
      room.oninput=changed;
      label.append(room);
      rooms.append(label);
      return {form,room};
    });
  }
  function read() {
    const baselineRecess={};
    for (const {first,last,level} of rows) if (first.value) {
      const start=Number(first.value);
      baselineRecess[level]=first.value==='none' ? [] :
        Array.from({length:Number(last.value)-start+1},(_,i)=>start+i);
    }
    const formClasses=forms.map(({form,room})=>room.value.trim()?{...form,venue:room.value.trim()}:form);
    return {...(Object.keys(baselineRecess).length?{baselineRecess}:{}),...(formClasses.length?{formClasses}:{})};
  }
  function setTimes(values,last=16) {
    starts=values;
    limit=Math.min(16,last);
    for (const {first,last:end} of rows) for (const option of [...first.options,...end.options]) {
      if (!/^\d+$/.test(option.value)) continue;
      const p=Number(option.value);
      option.text='P'+p+(starts?.[p] && p<=limit ? ' · '+starts[p] : '');
      option.disabled=p>limit;
    }
  }
  return {review,read,setTimes};
}

// Date specific patterns may contain different settings. Display identical
// settings once, with the source dates they cover.
export function sourceSettings(days) {
  const groups=new Map();
  for (const {date,formClasses,baselineRecess} of days) {
    const key=JSON.stringify([formClasses,baselineRecess]);
    if (!groups.has(key)) groups.set(key,{dates:[],formClasses,baselineRecess});
    groups.get(key).dates.push(date);
  }
  const body=el('div');
  for (const {dates,formClasses,baselineRecess} of groups.values()) {
    const text=levels.map(level=>{
      const periods=baselineRecess?.[level];
      return 'Primary '+level+' · '+(!periods?'Not recorded':!periods.length?'None':
        'P'+periods[0]+(periods.length>1?' to P'+periods.at(-1):''));
    });
    body.append(el('strong',dates.join(', ')),el('p',text.join(' | ')),
      el('p',formClasses?.length ? formClasses.map(row=>row.name+(row.venue?' ('+row.venue+')':'')).join(', ') :
        'No saved form catalogue.'));
  }
  return body;
}
