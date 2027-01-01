import { baselineDates } from './roster-import.js';
import { el, modal, button } from './ui.js';
const add = (date,n) => new Date(Date.parse(date)+n*86400000).toISOString().slice(0,10);
const weekday = date => new Date(date).getUTCDay();
const dayLabel = date => ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][weekday(date)] + ' ' + date;

export function startWeek(source,date) {
  const anchor = source.originalStart || source.start;
  const start = add(anchor,1-weekday(anchor)), target = add(date,1-weekday(date));
  const weeks = Math.round((Date.parse(target)-Date.parse(start))/604800000);
  return source.week==='single'||weeks%2===0 ? source.week : source.week==='odd'?'even':'odd';
}

export async function reuseDialog(ctx,date,render,trigger,activate) {
  const revision=ctx.revision, deployRevision=ctx.quotaInputs?.revision ?? null;
  const {items}=activate ? {items:[activate]} : await ctx.savedBaselines();
  if (!trigger.isConnected) return;
  const dialog=modal('Reuse saved timetable',true);
  if (deployRevision == null || !ctx.quotaInputs?.staff?.length) {
    dialog.error.textContent = 'Publish a Deploy plan with staff before reusing a timetable.';
    return dialog.show();
  }
  if (!items.length) {
    dialog.add(el('p','Import an aSc timetable first. Earlier edited days stay in Baseline Timetable.'));
    return dialog.show();
  }
  const source=el('select'), week=el('select');
  source.setAttribute('aria-label','Saved timetable');
  week.setAttribute('aria-label','First week');
  for (const r of items) source.add(new Option(r.name+' to '+r.finish+' · '+r.sources.length+' days',r.id));
  dialog.add(el('p','Use an original import with current Deploy staff. Cover, notes and later changes stay out.'),source);
  const from=dialog.field('Start date',date,'date'), through=dialog.field('Through date',date,'date');
  if (activate) from.disabled=through.disabled=source.disabled=true;
  const grid=el('div'), status=el('p');
  status.setAttribute('role','status');
  const agree=el('input'),label=el('label',null,'check');
  agree.type='checkbox';
  label.append(agree,'I checked the dates, holidays and timetable week.');
  dialog.add(week,el('p','Up to two weeks per save. Skip holidays. Existing dates stay unchanged.','hint'),grid,status,label);
  let choices=[], weekParity={};
  const overrides=new Map();
  const reviewed = new Map();
  const selection=()=>choices.filter(x=>x.picker.value).map(x=>({date:x.date,source:x.picker.value}));
  function changed() {
    agree.checked=false;
    const count=selection().length;
    agree.disabled=!count;
    status.textContent=count+(count===1?' day':' days')+' to add · '+(choices.length-count)+' skipped';
  }
  function draw(reset) {
    grid.replaceChildren();
    choices=[];
    changed();
    dialog.error.textContent='';
    const record=items[source.selectedIndex];
    try {
      if (reset) {
        overrides.clear();
        week.replaceChildren();
        for (const w of (record.week==='single'?['single']:['odd','even'])) week.add(new Option(w+' week',w));
        if (from.value) week.value=startWeek(record,from.value);
      }
      weekParity=Object.fromEntries([...overrides].filter(([monday])=>monday<=through.value));
      for (const d of baselineDates(from.value,through.value,week.value,2,weekParity)) {
        if (d.date!==from.value && weekday(d.date)===1 && week.value!=='single') {
          const heading=el('label','Week beginning '+d.date);
          const choice=el('select');
          for (const w of ['odd','even']) choice.add(new Option(w==='odd'?'Odd':'Even',w));
          choice.value=d.week;
          choice.onchange=()=>{
            overrides.set(d.date,choice.value);
            draw(false);
            grid.querySelector('select[data-week]')?.focus();
          };
          choice.dataset.week=d.date;
          heading.append(choice);
          grid.append(heading);
        }
        const holiday=ctx.rosterHolidays?.[d.date];
        const row=el('label',dayLabel(d.date)+' · '+d.week+(holiday?' · '+holiday:'')), picker=el('select');
        const used=ctx.data.days?.[d.date]||ctx.data.published?.[d.date]||
          ctx.data.archive?.some(r=>r.date===d.date)||ctx.data.runs?.some(r=>r.date===d.date);
        const matches=record.sources.filter(r=>r.week===d.week && weekday(r.date)===weekday(d.date));
        picker.add(new Option(used?'Already saved':matches.length?'Skip':'No matching day',''));
        picker.disabled=!!used || !matches.length;
        if (!picker.disabled) {
          for (const r of matches) picker.add(new Option('Use '+r.date+' · '+r.count+' lessons',r.date));
          // A deliberate skip is a closure, even after extending the range.
          // Never replace an explicit source with a different day by default.
          const choice=reviewed.get(d.date);
          picker.value=choice===undefined ? (holiday ? '' : matches[0].date) :
            matches.some(r=>r.date===choice) ? choice : '';
        }
        picker.onchange=()=>{
          reviewed.set(d.date,picker.value);
          changed();
        };
        row.append(picker);
        grid.append(row);
        choices.push({...d,picker});
      }
      changed();
    } catch (e) { dialog.error.textContent=e.message; }
  }
  source.onchange=()=>{ reviewed.clear(); draw(true); };
  from.onchange=()=>{ if (through.value<from.value) through.value=from.value; draw(true); };
  through.onchange=week.onchange=()=>draw(false);
  draw(true);
  dialog.add(el('p','Saving can cancel confirmed venue bookings that newly conflict with the timetable. This does not publish the relief roster.','ops-warning'));
  dialog.submit('Add timetable days',async()=>{
    if (!agree.checked || !selection().length) throw Error('Review the included days first.');
    if (ctx.revision!==revision || (ctx.quotaInputs?.revision ?? null)!==deployRevision)
      throw Error('Roster or Deploy changed. Refresh and check the dates again.');
    await ctx.save({reuseBaseline:{id:source.value,sourceRevision:items[source.selectedIndex].revision,date:from.value,through:through.value,week:week.value,
      ...(Object.keys(weekParity).length ? {weekParity} : {}),links:selection()},deployRevision});
    render();
    ctx.status('Timetable days saved. Set availability and weekly R before allocating relief.');
  });
  dialog.show();
}

export function catalogue(host,ctx,today,render) {
  const intro=el('p','Checking saved timetables…','baseline-summary');
  const heading=el('div',null,'toolbar'), toggle=el('input'), label=el('label',null,'check');
  toggle.type='checkbox';
  label.append(toggle,'Show pruned timetables');
  heading.append(el('h3','Saved timetables'),label);
  const status=el('p',null,'hint'), list=el('div',null,'baseline-list');
  status.setAttribute('role','status');
  host.append(intro,heading,el('p','Editing a name or validity changes this list only. Pruning hides a timetable and keeps its lessons. Existing Roster days stay unchanged.','hint'),status,list);
  let ticket=0;
  toggle.onchange=load;
  async function load() {
    const id=++ticket;
    try {
      const {items}=await ctx.savedBaselines({showPruned:toggle.checked});
      if (id!==ticket || !host.isConnected) return;
      const active=items.filter(r=>!r.pruned && r.finish>=today).sort((a,b)=>a.start.localeCompare(b.start));
      intro.textContent=active.length ? active.map(r=>(r.start<=today?'Current':'Upcoming')+' · '+r.name+' · '+r.start+' to '+r.finish).join('  |  ') : 'No current or upcoming timetable';
      list.replaceChildren();
      if (!items.length) return list.append(el('p','No saved timetables. Choose Baseline upload to import one.'));
      const table=el('table');
      table.setAttribute('aria-label','Saved timetables');
      const head=table.createTHead().insertRow();
      for (const text of ['Name','From','To','Teachers','Actions']) head.append(el('th',text));
      const body=table.createTBody();
      for (const item of items) addRow(body,item);
      list.append(table);
    } catch(error) {
      if (id===ticket) {intro.textContent='Could not load saved timetables.';status.textContent=error.message;list.replaceChildren();}
    }
  }
  function addRow(body,item) {
    const row=body.insertRow();
    const field=(name,value,type='text')=>{
      const input=el('input');
      Object.assign(input,{type,value,required:true,disabled:item.pruned});
      input.setAttribute('aria-label',name+' · '+item.name);
      row.insertCell().append(input);
      return input;
    };
    const name=field('Name',item.name), start=field('From',item.start,'date'), finish=field('To',item.finish,'date');
    name.maxLength=160;
    row.insertCell().textContent=item.teachers ?? 'Unknown';
    const actions=row.insertCell();
    const request=(action,values={})=>ctx.savedBaselines({action,id:item.id,revision:item.revision,...values});
    function action(title,fn) {
      const trigger=button(title,async()=>{
        if (row.inert) return;
        row.inert=true;
        status.textContent='';
        try { await fn(trigger); }
        catch(error) {status.textContent=error.message;}
        finally {row.inert=false;}
      });
      actions.append(trigger);
    }
    const update=async(kind,values)=>{
      const {item:saved}=await request(kind,values);
      if (saved?.id!==item.id || saved.revision!==item.revision+1) throw Error('Refresh and check the saved timetable.');
      status.textContent=saved.name+' · '+({save:'Saved',prune:'Pruned',restore:'Restored'})[kind];
      await load();
    };
    if (!item.pruned) {
      action('Save dates/name',()=>{
        if (![name,start,finish].every(input=>input.reportValidity())) return;
        return update('save',{name:name.value.trim(),start:start.value,finish:finish.value});
      });
      action('Activate today',trigger=>reuseDialog(ctx,today,render,trigger,item));
    }
    action('View timetable',async()=>{
      const data=await request('export');
      if (!row.isConnected) return;
      const dialog=modal(item.name,true), viewer=el('section');
      dialog.add(viewer);
      dialog.show();
      await showWeeks(viewer,data.days.map(day=>({...day,staff:data.staff})),ctx.periodStarts);
    });
    action('Excel',async()=>{
      const {exportPattern}=await import('./roster-day-excel.js');
      await exportPattern(await request('export'));
    });
    action(item.pruned?'Restore':'Prune',()=>update(item.pruned?'restore':'prune'));
  }
  load();
}

export async function showWeeks(host,days,starts) {
  if (!days.length) return;
  const {weeklyGrid}=await import('./roster-timetable.js');
  if (!host.isConnected) return;
  const weeks=new Map();
  for (const day of days) {
    const monday=add(day.date,1-weekday(day.date));
    if (!weeks.has(monday)) weeks.set(monday,[]);
    weeks.get(monday).push(day);
  }
  const tools=el('div',null,'toolbar'), body=el('div');
  const teacher=el('select'), week=el('select');
  for (const [label,select] of [['Teacher',teacher],['Week beginning',week]]) {
    const field=el('label',label);
    select.setAttribute('aria-label',label);
    field.append(select);
    tools.append(field);
  }
  for (const [date,rows] of weeks) week.add(new Option(date+' · '+rows[0].week,date));
  for (const p of days[0].staff) teacher.add(new Option(p.name,p.name));
  function draw() {
    const rows=weeks.get(week.value);
    body.replaceChildren(weeklyGrid(teacher.value,rows[0].week,rows,starts));
  }
  week.onchange=teacher.onchange=draw;
  host.append(tools,body);
  draw();
}
