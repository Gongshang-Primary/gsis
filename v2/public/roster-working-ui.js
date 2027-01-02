import { button, el, modal } from './ui.js';
import { downloadWorkbook, readWorkbook } from './excel.js';
import { readSchedule,reviewSchedule,scheduleBells,scheduleHeaders,scheduleRows,schoolDay } from './roster-working-periods.js';

function line(row) {
  const item=el('div');
  const name=el('span',row.name);
  const quota=row.quota==null || row.quota===''?'R unverified':'R '+row.quota;
  name.append(el('small',row.group+' · '+quota));
  if(row.restricted.size)
    name.append(el('small','Excluded '+[...row.restricted].map(p=>'P'+p).join(', ')));
  item.append(name);
  return item;
}

function workbook(day,edition,revision,eligible) {
  const values=[()=>day.date,()=>edition,row=>row.id,row=>row.name,row=>row.group,()=>revision,()=>''];
  return downloadWorkbook('Periods '+day.date,scheduleHeaders.map((label,i)=>({
    label,plainText:true,value:values[i],
  })),eligible,true,false);
}

export function workingPeriodButton(day,ctx,render) {
  const control=button('Review working periods',()=>openWorkingPeriods(day,ctx,render));
  if(!schoolDay(day)) {
    control.disabled=true;
    control.title='Choose a verified school day with lessons.';
  }
  return control;
}

function openWorkingPeriods(day,ctx,render) {
  const date=day.date, revision=ctx.revision, edition=ctx.quotaInputs.revision;
  const starts=structuredClone(ctx.periodStarts);
  const rows=scheduleRows(day,ctx.quotaInputs,ctx.reliefExclusions);
  const defaults=new Set(ctx.reliefDefaults?.[date]?.map(row=>row.id));
  const eligible=rows.filter(row=>!row.reason);
  const regular=eligible.filter(row=>defaults.has(row.id)).length;
  const preserved=rows.filter(row=>row.reason);
  const source=edition.replace('edition:','Deploy edition ')+' · Roster revision '+revision;
  const dialog=modal('Working periods',true);
  dialog.actions.closest('dialog').classList.add('working-periods');
  dialog.add(el('strong',new Intl.DateTimeFormat('en-GB',{dateStyle:'full',timeZone:'Asia/Singapore'}).format(new Date(date))),
    el('p',source,'hint'),
    el('strong',eligible.length+' blank schedules · '+preserved.length+' unchanged'),
    el('p',regular+' use the relief policy default. Enter only approved overrides.','hint'));
  if(preserved.length) {
    const details=el('details');
    details.append(el('summary','Review unchanged staff ('+preserved.length+')'));
    const list=el('div',null,'working-review');
    for(const row of preserved) {
      const item=line(row);
      item.append(el('span',row.reason));
      list.append(item);
    }
    details.append(list);
    dialog.add(details);
  }
  if(!eligible.length) return dialog.show();
  const help=el('details');
  help.append(el('summary','How to enter periods'),
    el('p','Use 1-3,6 for P1 to P3 and P6. 0 means P0. Enter NONE for a confirmed day off. Blank leaves the current rule unchanged.'),
    el('p','Check eligibility means the default could not be verified. A lesson gap does not establish working hours. Lessons, absences, R and workload rules still apply.'));
  dialog.add(help);
  const search=el('input');
  search.type='search';
  search.placeholder='Find a teacher';
  search.setAttribute('aria-label','Find a teacher in working periods');
  const list=el('div',null,'working-review'), fields=new Map(), status=el('p',null,'hint');
  status.setAttribute('role','status');
  const selected=()=>eligible.flatMap(({id,name,group})=>{
    const approved=fields.get(id).value.trim().toUpperCase();
    return approved?[{id,name,group,approved}]:[];
  });
  const count=()=>{
    const query=search.value.trim().toLowerCase();
    let shown=0;
    for(const row of eligible) {
      const show=row.name.toLowerCase().includes(query);
      fields.get(row.id).parentElement.hidden=!show;
      if(show) shown++;
    }
    status.textContent=shown+' shown · '+selected().length+' entered across all staff';
    dialog.error.textContent='';
  };
  for(const row of eligible) {
    const item=line(row), input=el('input');
    item.firstElementChild.append(el('small',defaults.has(row.id) ? 'Policy default' : 'Check eligibility'));
    input.setAttribute('aria-label','Approved periods for '+row.name);
    input.autocomplete='off';
    input.maxLength=100;
    input.oninput=count;
    fields.set(row.id,input);
    item.append(input);
    list.append(item);
  }
  search.oninput=count;
  const file=el('input');
  file.type='file';
  file.accept='.xlsx';
  file.hidden=true;
  const download=button('Download template',async()=>{
    try {await workbook(day,edition,revision,eligible);}
    catch(error) {dialog.error.textContent=error.message;}
  });
  const upload=button('Load filled template',()=>file.click());
  const tools=el('div',null,'toolbar');
  tools.append(download,upload,file,search);
  file.onchange=async()=>{
    const sourceFile=file.files[0];
    file.value='';
    if(!sourceFile) return;
    upload.disabled=true;
    try {
      const sheet=await readWorkbook(sourceFile,scheduleHeaders,eligible.length,false,{plainValues:true});
      const entries=readSchedule(sheet,day,edition,revision,rows,starts);
      if(entries.some(({id})=>fields.get(id).value.trim()))
        throw Error('Remove overlapping entries first. Your typed periods have been kept.');
      for(const {id,approved} of entries) fields.get(id).value=approved;
      search.value='';
      count();
    } catch(error) {dialog.error.textContent=error.message;}
    finally {upload.disabled=false;}
  };
  const preview=button('Preview periods',()=>{
    try {
      if(upload.disabled) throw Error('Wait for the template to finish loading.');
      const updates=reviewSchedule(rows,selected(),starts);
      const summary=modal('Confirm working periods · '+date,true);
      const off=updates.filter(row=>row.approved==='NONE').length;
      summary.add(el('p',source,'hint'),el('strong',(updates.length-off)+' working · '+off+' off duty · '+
        (rows.length-updates.length)+' unchanged'),el('p','Only this date changes. Weekly R stays unchanged. No duties are published.'));
      const review=el('div',null,'working-review');
      const changes=new Map(updates.map(row=>[row.id,row.approved]));
      for(const row of eligible) if(changes.has(row.id)) {
        const entry=line(row), value=changes.get(row.id);
        entry.append(el('strong',value==='NONE'?'Off duty':value.split(',').map(p=>'P'+p).join(', ')));
        review.append(entry);
      }
      summary.add(review);
      const check=summary.field('I checked the approved schedule and individual exceptions.','','checkbox');
      check.required=true;
      summary.submit('Save working periods',async()=>{
        if(!check.checked) throw Error('Confirm the approved schedule.');
        await ctx.save({workingPeriods:{date,revision,edition,bells:scheduleBells(starts),confirmed:true,updates}});
        dialog.close();
        render();
        ctx.status('Working periods saved · '+date+' · '+updates.length+' staff');
      },'Back');
      summary.show();
    } catch(error) {dialog.error.textContent=error.message;}
  },'primary');
  dialog.add(tools,status,list);
  dialog.actions.append(preview);
  count();
  dialog.show();
}
