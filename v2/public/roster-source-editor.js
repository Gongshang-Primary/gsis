import {button,el,modal} from './ui.js';
import {checkSourceBudget,completeSource,sourceIntervals,sourceWarnings} from './roster-source-pattern.js';

const weekdays=['Monday','Tuesday','Wednesday','Thursday','Friday'];
const clock=minutes=>String(Math.floor(minutes/60)%24).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0');
const minutes=field=>{
  if (!field.value) throw Error('Enter both source times.');
  const [h,m]=field.value.split(':').map(Number);
  return h*60+m;
};

// Long or ambiguous labels can be corrected for an individual working
// date. A complete source retains the original cells, even on skipped days.
function reviewLabels(host,source,names) {
  host.replaceChildren();
  const rows=[...sourceWarnings(source)];
  if (!rows.length) return;
  const panel=el('details'), list=el('div'), controls=el('div',null,'toolbar');
  panel.open=true;
  panel.append(el('summary','Review original labels · '+rows.length),
    el('p','The complete source keeps these original cells. Any corrections below apply only to selected working dates.','ops-warning'),
    list,controls);
  const limit=10;
  function show(start) {
    list.replaceChildren();
    for (const {week,weekday,run} of rows.slice(start,start+limit)) {
      const [i,first,last,...values]=run;
      const periods='P'+first+(first===last?'':' to P'+last);
      const row=el('div',null,'source-review-row');
      row.append(el('strong',[names[i],week+' week',weekdays[weekday-1],periods].join(' · ')));
      for (const [j,key] of ['Subject','Class','Venue','Group'].entries()) {
        const field=el('span');
        field.append(el('b',key+' '),values[j] || 'None');
        row.append(field);
      }
      list.append(row);
    }
    if (rows.length<=limit) return;
    const prev=button('Previous labels',()=>show(start-limit)),next=button('Next labels',()=>show(start+limit));
    prev.disabled=!start;
    next.disabled=start+limit>=rows.length;
    controls.replaceChildren(prev,el('span',(start+1)+' to '+Math.min(start+limit,rows.length)+' of '+rows.length),next);
  }
  show(0);
  const reviewed=el('input'), label=el('label',null,'check');
  reviewed.type='checkbox';
  label.append(reviewed,'I reviewed the original source labels');
  host.append(panel,label);
  return reviewed;
}

export function sourceEditor(host,parsed,changed,settings) {
  const mode=el('select'), label=el('label','Source timetable');
  mode.setAttribute('aria-label','Source timetable');
  mode.add(new Option('Selected dates only','dates'));
  mode.add(new Option('Complete source for administrators','complete'));
  label.append(mode);
  const details=el('div'), times=el('div',null,'asc-range'), summary=el('p',null,'hint');
  function field(title,type,value) {
    const control=el('input'), label=el('label',title);
    control.type=type;
    control.value=value;
    control.oninput=changed;
    label.append(control);
    times.append(label);
    return control;
  }
  const start=field('Source P0 starts','time',clock(parsed.timing.startMinutes));
  const duration=field('Minutes per source period','number',parsed.timing.periodMinutes);
  duration.min=5;
  duration.max=120;
  const end=field('Source day ends','time',clock(parsed.timing.endOfDayMinutes ?? 810));
  const labels=el('div'), error=el('p',null,'error');
  const enabled=()=>mode.value==='complete';
  let model,source,names,reviewed;
  function timing() {
    const result=enabled() ? {startMinutes:minutes(start),periodMinutes:Number(duration.value),
      endOfDayMinutes:minutes(end) || 1440} : {
      startMinutes:parsed.timing.startMinutes,periodMinutes:parsed.timing.periodMinutes,
      endOfDayMinutes:parsed.timing.endOfDayMinutes ?? 1440};
    const intervals=sourceIntervals(result,parsed.maxPeriod+1);
    summary.textContent='P0 to P'+parsed.maxPeriod+' · Final period ends '+intervals.at(-1)[1]+
      '. Periods after the day ends stay visible. Set the end to 00:00 for midnight.';
    return {timing:result,starts:[...intervals.map(pair=>pair[0]),intervals.at(-1)[1]]};
  }
  function read(preview=false) {
    const current=timing();
    if (!enabled()) return;
    if (!source) throw Error('Resolve lesson clashes before reviewing the complete source.');
    if (!preview && reviewed && !reviewed.checked) throw Error('Review the original source labels before saving.');
    return {...source,timing:current.timing,...(reviewed?.checked ? {reviewedLabels:true} : {})};
  }
  const preview=button('Preview complete source',async()=>{
    error.textContent='';
    preview.disabled=true;
    try {
      const sourcePattern=read(true);
      checkSourceBudget({sourcePattern});
      const {showSource}=await import('./roster-source-view.js');
      if (!preview.isConnected || !enabled() || sourcePattern.slots!==source?.slots) return;
      const dialog=modal('Preview complete source',true), viewer=el('section');
      dialog.add(viewer);
      dialog.show();
      showSource(viewer,{item:{name:'Preview'},sourcePattern:read(true),names,...settings()},{preview:true});
    } catch (err) { error.textContent=err.message; }
    finally { preview.disabled=!source; }
  });
  preview.disabled=true;
  details.append(el('p','Keeps every weekday, including unselected lessons and original labels, for administrators. Only selected dates become working days. Verify these times against the file. The Time row does not set them. School bells stay unchanged.','hint'),
    times,summary,labels,preview,error);
  host.append(label,details);
  function setModel(value) {
    if (model!==value) {
      model=value;
      source=null;
      preview.disabled=true;
      labels.replaceChildren();
      reviewed=null;
    }
    if (!enabled() || !model || source) return;
    names=(model.single || model.odd).blocks.map(row=>row.name);
    source=completeSource(model);
    reviewed=reviewLabels(labels,source,names);
    if (reviewed) reviewed.onchange=changed;
    preview.disabled=false;
  }
  function toggle() {
    details.hidden=!enabled();
    for (const field of [start,duration,end]) field.disabled=!enabled();
    if (reviewed) reviewed.checked=false;
    setModel(model);
  }
  toggle();
  mode.onchange=()=>{ toggle(); changed(); };
  return {read,enabled,setModel,timing:()=>{
    error.textContent=summary.textContent='';
    return timing();
  }};
}
