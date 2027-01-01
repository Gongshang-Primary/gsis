// Only the complete, explicitly retained cycle uses this view. There is
// no operational date, publication lookup or fallback to current staff.
import {sourceIntervals,sourcePeriod,sourceWeeksFor} from './roster-source-pattern.js';
import {sourceGroup,timetableHeadings} from './roster-membership.js';
import {fields,indexSourceDay} from './roster-timetable-cells.js';
import {weeklyPage,renderWeekly,printPages} from './roster-timetable.js';
import {button,el} from './ui.js';

const types={teacher:'Teacher',class:'Class',tg:'TG'};
const plural={teacher:'teachers',class:'classes',tg:'TGs'};
const order=new Intl.Collator('en',{numeric:true});
const clock=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');

export function sourceIndex({item,names,formClasses,baselineRecess,sourcePattern}) {
  const {layoutMode,maxPeriod,timing,slots}=sourcePattern;
  // Keep identical display names distinct by source position. Show the same
  // suffix across every weekday and view, without exposing Deploy IDs.
  const duplicate=new Set(names.map(name=>name.normalize('NFKC').toLowerCase())).size!==names.length;
  const staff=names.map((name,id)=>({id,name:duplicate ? name+' · Row '+(id+1) : name}));
  const classes=new Set(formClasses?.map(row=>row.name)),groups=new Set();
  const days=slots.map(({week,weekday,runs})=>{
    const lessons=runs.map(([id,first,last,subject,label,venue,group])=>{
      const linked=timetableHeadings(label);
      for (const name of linked) classes.add(name);
      const tg=sourceGroup(subject,linked,group);
      if (tg) groups.add(tg);
      return {teachers:[id],periods:sourcePeriod(first,last),subject,label,venue,group,groupOnly:!label && !!group};
    });
    return {week,weekday,lessons,staff,formClasses,baselineRecess};
  });
  const byType={teacher:staff.map(row=>row.name).sort(order.compare),
    class:[...classes].sort(order.compare),tg:[...groups].sort(order.compare)};
  const sourceTimes=sourceIntervals(timing,maxPeriod+1);
  const summary=(last=maxPeriod)=>'P0 to P'+last+' · '+sourceTimes[0][0]+' start · '+timing.periodMinutes+
    ' minutes per period · Day ends '+clock(timing.endOfDayMinutes);
  return {names:byType,weeks:sourceWeeksFor(layoutMode),days,sourceTimes,summary,duplicate,
    title:'Complete source · '+item.name,reviewedLabels:sourcePattern.reviewedLabels};
}

export function sourcePages(index,type,names,hidden,last) {
  const {weeks,sourceTimes,title,summary}=index;
  const scope={type,names:new Set(names)};
  const days=index.days.map(day=>({week:day.week,weekday:day.weekday,index:indexSourceDay(day,scope)}));
  return names.flatMap(name=>weeks.map(week=>weeklyPage(name,week,days,null,{
    type,hidden,last,sourceTimes,patternSource:title+' · '+summary(last),
  })));
}

// Repeat weekday and time labels on every printed section. Split very wide
// grids evenly, keeping the original period numbers and the last blank slot.
export function sourcePrintPages(pages) {
  return pages.flatMap(page=>{
    const count=page.times.length;
    // The usual P0 to P16 week fits on one A4 landscape sheet.
    const size=Math.ceil(count/Math.ceil(count/17));
    const parts=[];
    for (let offset=0;offset<count;offset+=size) {
      const times=page.times.slice(offset,offset+size);
      const range='P'+offset+(times.length===1?'':' to P'+(offset+times.length-1));
      const title=[types[page.type]+': '+page.name,page.parity,range].join(' · ');
      parts.push({...page,times,offset,title,sourceCaption:page.patternSource});
    }
    return parts;
  });
}

export function sourceSheets(pages) {
  return pages.map(({name,title,parity,times,rows,fields},i)=>{
    // A sequence prefix makes shortened, duplicate and case-only names safe
    // even when multiple cycles use the same teacher or heading.
    const tab=((i+1)+' '+parity.split(' ')[0]+' '+name.replace(/[\\/*?:[\]'\x00-\x1f]/g,' ')).
      slice(0,31).replace(/[\uD800-\uDBFF]$/,'').trim();
    const values=rows.map(({label,cells})=>[label,...times.map((_,p)=>{
      const text=(cells.get(p)||[]).map(card=>card.join('\n')).join('\n\n');
      if (text.length>32767) throw Error('A lesson exceeds the Excel cell limit. Choose fewer fields or print the timetable.');
      return text;
    })]);
    return {name:tab,sourceTitle:title+' · Fields: '+(fields || 'Lesson status'),
      headers:['Day',...times.map((pair,p)=>'P'+p+' · '+pair.join(' to '))],
      widths:[17,...times.map(()=>Math.max(14,Math.ceil(160/times.length)))],rows:values};
  });
}

function select(host,title,entries) {
  const label=el('label',title), control=el('select');
  control.setAttribute('aria-label',title);
  for (const [value,text] of entries) control.add(new Option(text,value));
  label.append(control);
  host.append(label);
  return control;
}

function downloads(host,makePages,scope) {
  const state=el('span',null,'hint');
  state.setAttribute('role','status');
  const print=button('Save '+scope+' PDF / Print',()=>{
    printPages(sourcePrintPages(makePages()).map(page=>renderWeekly(page,true)));
  });
  const excel=button('Export '+scope+' Excel',async()=>{
    excel.disabled=true;
    state.textContent='Preparing Excel…';
    try {
      const pages=makePages();
      const {exportSourceWeeks}=await import('./roster-day-excel.js');
      if (!host.isConnected) return;
      await exportSourceWeeks(sourceSheets(pages),types[pages[0].type]);
      state.textContent='';
    } catch (error) { state.textContent=error.message; }
    finally { excel.disabled=false; }
  });
  host.append(print,excel,state);
}

export function showSource(host,data,{preview=false}={}) {
  const index=sourceIndex(data);
  host.classList.add('source-cycle');
  host.append(el('p',index.summary()),
    el('p',preview ? 'Preview only. Teacher names here come from the file. Saving uses your linked Deploy names.' :
      'Administrator copy. Includes unselected weekdays. Working dates, cover and suspended changes are separate.','hint'));
  if (index.duplicate) host.append(el('p','Repeated teacher names. Row numbers follow the order in the file.','ops-warning'));
  if (index.reviewedLabels) host.append(el('p','This copy retains original labels. Corrections to working dates are separate.','hint'));
  const tools=el('div',null,'tools');
  const view=select(tools,'Source view',Object.entries(types));
  const search=el('input'), filter=el('label','Filter names');
  search.type='search';
  search.autocomplete='off';
  filter.append(search);
  tools.append(filter);
  const names=select(tools,'Source name',[]);
  const last=select(tools,'Last source period',index.sourceTimes.map((_,i)=>[i,'P'+i]));
  last.selectedIndex=last.length-1;
  const toggles=el('div',null,'field-toggles'), body=el('div');
  const hidden={},chosen={};
  host.append(tools,toggles,body);
  function draw() {
    body.replaceChildren();
    const type=view.value, name=names.value;
    if (!name) {
      body.append(el('p',search.value ? 'No matching names. Clear the filter to see all names.' :
        'No '+plural[type]+' in the complete source.','hint'));
      return;
    }
    chosen[type]=name;
    const pages=rows=>sourcePages(index,type,rows,hidden[type],Number(last.value));
    const selected=pages([name]);
    if (!preview) {
      const actions=el('div',null,'tools');
      downloads(actions,()=>selected,'source');
      body.append(actions);
    }
    for (const page of selected) body.append(renderWeekly(page));
    if (preview) return;
    const all=index.names[type];
    if (all.length<2) return;
    const bulk=el('details'), actions=el('div',null,'tools');
    bulk.append(el('summary','Export all '+plural[type]+' · '+all.length),
      el('p','Uses the selected fields and last period. The name filter does not limit this export.','hint'),actions);
    // Bound the number of fully rendered pages and workbook tabs held at once.
    const size=25;
    let batch;
    if (all.length>size) {
      const choices=[];
      for (let i=0;i<all.length;i+=size) choices.push([i,(i+1)+' to '+Math.min(i+size,all.length)+' · '+all[i]]);
      batch=select(actions,'Export batch',choices);
    }
    downloads(actions,()=>{
      const start=Number(batch?.value || 0);
      return pages(all.slice(start,start+size));
    },batch?'source batch':'all '+plural[type]);
    body.append(bulk);
  }
  function options() {
    const term=search.value.toLowerCase().trim(), type=view.value;
    const matching=index.names[type].filter(name=>name.toLowerCase().includes(term));
    names.replaceChildren();
    for (const name of matching) names.add(new Option(name,name));
    names.disabled=!matching.length;
    if (matching.includes(chosen[type])) names.value=chosen[type];
    draw();
  }
  function changeType() {
    search.value='';
    const type=view.value, skip=(hidden[type] ??= new Set());
    const box=el('fieldset');
    box.append(el('legend','Fields to show'));
    let team;
    for (const [key,label] of fields(type)) {
      const control=el('input'), row=el('label',null,'check');
      control.type='checkbox';
      control.checked=!skip.has(key);
      if (key==='tgTeachers') {
        team=control;
        team.disabled=skip.has('teachers');
      }
      control.onchange=()=>{
        if (control.checked) skip.delete(key);
        else skip.add(key);
        if (team) team.disabled=skip.has('teachers');
        draw();
      };
      row.append(control,label);
      box.append(row);
    }
    toggles.replaceChildren(box);
    options();
  }
  search.oninput=options;
  view.onchange=changeType;
  names.onchange=last.onchange=draw;
  changeType();
}
