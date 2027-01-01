import { timetableClasses as classNames, timetableGroup } from './roster-membership.js';
import { sourceSettings } from './roster-baseline-forms.js';
import { baselineDates, baselineSave } from './roster-import.js';
import { el, modal, button } from './ui.js';
const add = (date,n) => new Date(Date.parse(date)+n*86400000).toISOString().slice(0,10);
const weekday = date => new Date(date).getUTCDay();
const dayLabel = date => ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][weekday(date)] + ' ' + date;

export function startWeek(source,date) {
  const anchor = source.originalStart || source.start;
  const start = add(anchor,1-weekday(anchor)), target = add(date,1-weekday(date));
  // Preserve the actual imported parity on a manually changed week.
  if (source.week!=='single' && source.weekParity?.[target]) return source.weekParity[target];
  const saved=source.sources?.find(row=>add(row.date,1-weekday(row.date))===target);
  if (source.week!=='single' && saved?.week) return saved.week;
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
  const review=el('div'), inspect=button('Review form classes and recess',async()=>{
    const request=++ticket;
    inspect.disabled=true;
    review.textContent='Checking selected sources…';
    try {
      const {days}=await ctx.savedBaselines({action:'export',id:source.value,revision:items[source.selectedIndex].revision});
      if (request!==ticket || !review.isConnected) return;
      const selected=new Set(selection().map(link=>link.source));
      const rows=days.filter(day=>selected.has(day.date));
      if (rows.length!==selected.size) throw Error('Refresh and review the timetable again.');
      review.replaceChildren(sourceSettings(rows));
    } catch (error) {
      if (request===ticket) review.textContent=error.message;
    } finally {
      if (request===ticket) inspect.disabled=false;
    }
  });
  let ticket=0;
  dialog.add(week,el('p','Up to two weeks per save. Skip holidays. Existing dates stay unchanged.','hint'),grid,status,inspect,review,label);
  let choices=[], weekParity={};
  const overrides=new Map();
  const reviewed = new Map();
  const selection=()=>choices.filter(x=>x.picker.value).map(x=>({date:x.date,source:x.picker.value}));
  function changed() {
    agree.checked=false;
    const count=selection().length;
    agree.disabled=inspect.disabled=!count;
    ticket++;
    review.replaceChildren();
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
      if (!from.value) throw Error('Choose a start date.');
      const following=add(from.value,8-weekday(from.value));
      const saved=week.value!=='single' && following<=through.value && week.value===startWeek(record,from.value)
        ? startWeek(record,following) : undefined;
      weekParity=Object.fromEntries([...overrides].filter(([monday])=>monday<=through.value));
      // Starting on an override does not shift later weeks in the source.
      if (saved===week.value && !overrides.has(following)) weekParity[following]=saved;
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
  const save=baselineSave(ctx,dialog);
  dialog.submit('Add timetable days',async()=>{
    if (!agree.checked || !selection().length) throw Error('Review the included days first.');
    if (ctx.revision!==revision || (ctx.quotaInputs?.revision ?? null)!==deployRevision)
      throw Error('Roster or Deploy changed. Refresh and check the dates again.');
    await save({reuseBaseline:{id:source.value,sourceRevision:items[source.selectedIndex].revision,date:from.value,through:through.value,week:week.value,
      ...(Object.keys(weekParity).length ? {weekParity} : {}),links:selection()},deployRevision});
    render();
    ctx.status('Timetable days saved. Set availability and weekly R before allocating relief.');
  });
  dialog.show();
}

// The page can remount after navigation or a successful save elsewhere.
// Keep unsaved text in this signed-in context only, tied to its revision.
const catalogueEdits=new WeakMap();
export function catalogue(host,ctx,today,render) {
  let edits=catalogueEdits.get(ctx);
  if (!edits || edits.email!==ctx.user?.email) {
    edits={email:ctx.user?.email,rows:new Map()};
    catalogueEdits.set(ctx,edits);
  }
  const pending=edits.rows, activations=new Map();
  const warning=el('p',null,'ops-warning');
  function guardActivation() {
    warning.hidden=!pending.size;
    warning.textContent=pending.size ? 'Save or discard your timetable edits before activating a date.' : '';
    for (const trigger of activations.values()) trigger.disabled=!!pending.size;
  }
  guardActivation();
  const intro=el('p','Checking saved timetables…','baseline-summary');
  const heading=el('div',null,'toolbar'), toggle=el('input'), label=el('label',null,'check');
  toggle.type='checkbox';
  label.append(toggle,'Show pruned timetables');
  heading.append(el('h3','Saved timetables'),label);
  const status=el('p',null,'hint'), list=el('div',null,'baseline-list');
  status.setAttribute('role','status');
  host.append(intro,heading,el('p','Editing a name or validity changes this list only. Pruning hides a timetable and keeps its lessons. Existing Roster days stay unchanged.','hint'),warning,status,list);
  const table=el('table');
  table.setAttribute('aria-label','Saved timetables');
  const head=table.createTHead().insertRow();
  for (const text of ['Name','From','To','Teachers','Actions']) head.append(el('th',text));
  const body=table.createTBody(), empty=el('p','No saved timetables. Choose Baseline upload to import one.');
  const entries=new Map();
  function refresh() {
    const active=[];
    let count=0;
    for (const [row,item] of entries) {
      row.hidden=item.pruned && !toggle.checked;
      if (!row.hidden) count++;
      if (!item.pruned && item.finish>=today) active.push(item);
    }
    active.sort((a,b)=>a.start.localeCompare(b.start));
    intro.textContent=active.length ? active.map(r=>(r.start<=today?'Current validity':'Upcoming')+' · '+r.name+' · '+r.start+' to '+r.finish).join('  |  ') : 'No current or upcoming timetable';
    table.hidden=!count;
    empty.hidden=!!count;
  }
  toggle.onchange=refresh;
  async function load() {
    toggle.disabled=true;
    try {
      // Filtering the existing rows avoids losing pending edits in another row.
      const {items}=await ctx.savedBaselines({showPruned:true});
      if (!host.isConnected) return;
      for (const item of items) addRow(item);
      refresh();
      list.replaceChildren(table,empty);
      toggle.disabled=false;
    } catch(error) {
      intro.textContent='Could not load saved timetables.';
      status.textContent=error.message;
      list.replaceChildren(button('Retry',()=>{status.textContent='';list.replaceChildren();load();}));
    }
  }
  function addRow(item,row=body.insertRow()) {
    row.replaceChildren();
    activations.delete(item.id);
    entries.set(row,item);
    const field=(name,value,type='text')=>{
      const input=el('input');
      Object.assign(input,{type,value,required:true,disabled:item.pruned});
      input.setAttribute('aria-label',name+' · '+item.name);
      row.insertCell().append(input);
      return input;
    };
    const name=field('Name',item.name), start=field('From',item.start,'date'), finish=field('To',item.finish,'date');
    name.maxLength=160;
    const staffCell=row.insertCell();
    staffCell.textContent=item.teachers ?? 'Unknown';
    if (item.reviewNames) staffCell.append(el('small',
      'Check teacher names against the original file. This older upload skipped its first date.','ops-warning'));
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
      return trigger;
    }
    let unverified;
    const update=async(kind,values)=>{
      const submitted=pending.get(item.id);
      const expected=kind==='save' ? {...values,pruned:false} :
        {name:item.name,start:item.start,finish:item.finish,pruned:kind==='prune'};
      const change=JSON.stringify([kind,expected]);
      let saved;
      if (unverified && unverified!==change)
        throw Error('An earlier change is unverified. Refresh and check Saved timetables before editing again.');
      if (!unverified) {
        try { ({item:saved}=await request(kind,values)); }
        catch (error) {
          if (error.status && error.status<500 && error.status!==408) throw error;
          unverified=change;
        }
      }
      if (unverified) {
        // An interrupted verification must never cause the next click to
        // issue the same change. Read back the revision and reviewed fields.
        const latest=await ctx.savedBaselines({showPruned:true}).catch(()=>null);
        const match=latest?.items?.find(row=>row.id===item.id);
        if (match?.revision!==item.revision+1 ||
            Object.entries(expected).some(([key,value])=>value!==match[key]))
          throw Error('Could not verify the change. Click the same action to check again or refresh Saved timetables.');
        saved=match;
      }
      if (saved?.id!==item.id || saved.revision!==item.revision+1) throw Error('Refresh and check the saved timetable.');
      if (pending.get(item.id)===submitted) pending.delete(item.id);
      status.textContent=saved.name+' · '+(unverified ? 'Verified in Saved timetables' :
        ({save:'Saved',prune:'Pruned',restore:'Restored'})[kind]);
      addRow(saved,row);
      refresh();
    };
    const sensitive=[], previous=pending.get(item.id);
    if (previous && (previous.revision!==item.revision || item.pruned)) {
      pending.delete(item.id);
      actions.append(el('p','The saved version changed. Your earlier edit was '+previous.name+
        ' · '+previous.start+' to '+previous.finish+'. Check the current fields before editing again.','ops-warning'));
    } else if (previous) {
      name.value=previous.name;
      start.value=previous.start;
      finish.value=previous.finish;
    }
    if (!item.pruned) {
      action('Save dates/name',()=>{
        if (![name,start,finish].every(input=>input.reportValidity())) return;
        if (!name.value.trim()) throw Error('Enter a timetable name.');
        if (start.value>finish.value) throw Error('Choose a start date on or before the end date.');
        return update('save',{name:name.value.trim(),start:start.value,finish:finish.value});
      });
      if ([0,6].includes(weekday(today))) {
        const unavailable=action('Activate today',()=>{});
        unavailable.disabled=true;
        actions.append(el('small','Weekends have no timetable. Choose Reuse saved timetable for a weekday.'));
      } else activations.set(item.id,action('Activate today',trigger=>reuseDialog(ctx,today,render,trigger,item)));
    }
    if (item.sourceSlots) {
      action('View complete source',async()=>{
        const data=await request('source');
        const {showSource}=await import('./roster-source-view.js');
        if (!row.isConnected) return;
        const dialog=modal('Complete source · '+item.name,true), viewer=el('section');
        dialog.add(viewer);
        dialog.show();
        showSource(viewer,data);
      });
    } else actions.append(el('small','Saved dates only.'));
    action('View timetable',async()=>{
      const data=await request('export');
      if (!row.isConnected) return;
      const dialog=modal(item.name,true), viewer=el('section');
      dialog.add(viewer);
      dialog.show();
      await showWeeks(viewer,data.days.map(day=>({...day,staff:data.staff})),ctx.periodStarts,data.maxPeriod);
    });
    action('Excel',async()=>{
      const {exportPattern}=await import('./roster-day-excel.js');
      await exportPattern(await request('export'));
    });
    sensitive.push(action(item.pruned?'Restore':'Prune',()=>update(item.pruned?'restore':'prune')));
    if (!item.pruned) {
      const discard=action('Discard changes',()=>{
        name.value=item.name;
        start.value=item.start;
        finish.value=item.finish;
        changed();
      });
      const changed=()=>{
        const dirty=name.value!==item.name || start.value!==item.start || finish.value!==item.finish;
        if (dirty) pending.set(item.id,{revision:item.revision,name:name.value,start:start.value,finish:finish.value});
        else pending.delete(item.id);
        discard.hidden=!dirty;
        for (const control of sensitive) control.disabled=dirty;
        guardActivation();
      };
      name.oninput=start.oninput=finish.oninput=changed;
      changed();
    } else guardActivation();
  }
  load();
}

export async function showWeeks(host,days,starts,maxPeriod,patternSource='Original import') {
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
  const mode=el('select'), name=el('select'), week=el('select');
  const labels={teacher:'Teacher',class:'Class',tg:'TG'};
  const selected=new Map();
  const caption=el('span');
  for (const [label,select] of [['View by',mode],[caption,name],['Week beginning',week]]) {
    const field=el('label');
    field.append(label,select);
    tools.append(field);
  }
  for (const [key,label] of Object.entries(labels)) mode.add(new Option(label,key));
  for (const [date,rows] of weeks) week.add(new Option(date+' · '+rows[0].week,date));
  const settings=el('details'), contents=el('div');
  settings.append(el('summary','Recess and form classes for this week'),contents);
  function draw() {
    const rows=weeks.get(week.value);
    contents.replaceChildren(sourceSettings(rows));
    if (!name.value) return body.replaceChildren(el('p','No matching timetable entries.'));
    selected.set(mode.value,name.value);
    const weekdays=Array.from({length:5},(_,i)=>rows.find(day=>weekday(day.date)===i+1) || {missing:true,weekday:i+1});
    body.replaceChildren(weeklyGrid(name.value,rows[0].week,weekdays,starts,{type:mode.value,maxPeriod,patternSource}));
  }
  function chooseView() {
    const type=mode.value;
    caption.textContent=labels[type];
    const names=new Set();
    for (const day of days) {
      if (type==='teacher') {
        for (const p of day.staff) names.add(p.name);
      } else {
        if (type==='class') for (const form of day.formClasses || []) names.add(form.name);
        for (const lesson of day.lessons) {
          if (type==='tg') {
            const group=timetableGroup(lesson);
            if (group) names.add(group);
          } else for (const key of classNames(lesson)) names.add(key);
        }
      }
    }
    name.replaceChildren(...[...names].sort((a,b)=>a.localeCompare(b,'en',{numeric:true})).map(n=>new Option(n,n)));
    if (names.has(selected.get(type))) name.value=selected.get(type);
    draw();
  }
  mode.onchange=chooseView;
  week.onchange=name.onchange=draw;
  host.append(tools,settings,body);
  chooseView();
}
