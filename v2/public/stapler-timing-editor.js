import {el} from './ui.js';
import {clock,minute,planTiming,planCount,planTime} from './stapler-times.js';

export function schoolStarts(ctx) {
  return Array.from({length:17},(_,p)=>planTime(p,ctx.periodStarts)[0]);
}

export function usesSchoolDay(timing,ctx) {
  try {
    const standard=planTiming({starts:schoolStarts(ctx)});
    return JSON.stringify(planTiming(timing))===JSON.stringify(standard);
  } catch {
    // Older school settings can finish outside the planning day.
    return false;
  }
}

export function schoolTimingIssue(ctx) {
  try { planTiming({starts:schoolStarts(ctx)}); }
  catch (error) { return 'Check Roster school times. '+error.message; }
  return '';
}

// Preserve typed values when the user temporarily shortens a plan or
// switches to school times. Only the displayed intervals are submitted.
export function timingEditor(d,timing,custom=false) {
  const school=d.field('Use school periods','','checkbox');
  school.checked=!custom;
  const panel=el('div',null,'stapler-times');
  const {starts,ends,endOfDayMinutes}=timing;
  const fields=el('div',null,'stapler-intervals');
  const initial=planCount(starts);
  function field(label,value,type='text') {
    const wrapper=el('label',label), input=el('input');
    input.type=type;
    input.value=value;
    input.required=true;
    if (type==='text') {
      input.placeholder='HH:MM';
      input.maxLength=5;
    }
    wrapper.append(input);
    return {wrapper,input};
  }
  const total=field('Number of periods',initial,'number');
  const count=total.input;
  count.min=1;
  count.max=40;
  const closing=field('End of day',endOfDayMinutes===undefined ? planTime(initial-1,starts,ends)[1] : clock(endOfDayMinutes));
  panel.append(total.wrapper,closing.wrapper,el('p','Use 24 hour time, such as 07:30. Gaps between periods are allowed.','hint'),fields);
  d.add(panel,el('p','Custom times apply to this plan only. Use school times before applying to Roster.','hint'));
  const pairs=[];
  function draw() {
    panel.hidden=school.checked;
    const size=count.validity.valid ? count.valueAsNumber : 0;
    while (pairs.length<size) {
      const i=pairs.length;
      let start='', end='';
      if (i<initial) [start,end]=planTime(i,starts,ends);
      else {
        const previous=pairs[i-1][1].value;
        if (/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(previous)) {
          start=previous;
          end=clock(Math.min(1440,minute(start)+30));
          if (closing.input.value===previous) closing.input.value=end;
        }
      }
      const a=field('P'+i+' start',start), b=field('P'+i+' end',end);
      pairs.push([a.input,b.input]);
      fields.append(a.wrapper,b.wrapper);
    }
    count.disabled=closing.input.disabled=school.checked;
    pairs.forEach((inputs,i)=>inputs.forEach(input=>{
      input.disabled=school.checked || i>=size;
      input.parentElement.hidden=i>=size;
    }));
  }
  school.onchange=count.oninput=draw;
  draw();
  return ()=>{
    if (school.checked) return {starts:null};
    const active=pairs.slice(0,count.valueAsNumber);
    const result={starts:active.map(([input])=>input.value),ends:active.map(([,input])=>input.value),
      endOfDayMinutes:minute(closing.input.value)};
    planTiming(result);
    return result;
  };
}

export function createPlan(dialog,date,state,ctx,acquire) {
  const d=dialog('Create blank standalone plan');
  const size=state.staff.length;
  d.add(el('p','Start '+date+' with no lessons. The working timetable stays unchanged.'));
  const name=d.field('Plan name');
  name.maxLength=100;
  const independent=d.field('Start without school teachers','','checkbox');
  independent.checked=independent.disabled=!size;
  const description=el('p',null,'hint');
  function explain() {
    name.required=independent.checked;
    description.textContent=independent.checked ?
      'Name your plan. Add teachers in Plan staff or import a saved plan.' :
      'Include '+size+' school '+(size===1?'teacher':'teachers')+'. A plan name is optional.';
  }
  independent.onchange=explain;
  explain();
  d.add(description);
  const read=timingEditor(d,{starts:schoolStarts(ctx)});
  d.submit('Create plan',()=>{
    const timing=read();
    const label=name.value.trim();
    if (!label && independent.checked) throw Error('Enter a plan name.');
    return acquire({version:state.version,revision:state.revision,blank:true,
      ...(independent.checked ? {standalone:true} : {}),...(label ? {name:label} : {}),
      ...(timing.starts ? timing : {})});
  });
  d.show();
}
