import { baselineDates } from './roster-import.js';
import { el, modal } from './ui.js';
const add = (date,n) => new Date(Date.parse(date)+n*86400000).toISOString().slice(0,10);
const weekday = date => new Date(date).getUTCDay();
const dayLabel = date => ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][weekday(date)] + ' ' + date;

export function startWeek(source,date) {
  const start = add(source.start,1-weekday(source.start)), target = add(date,1-weekday(date));
  const weeks = Math.round((Date.parse(target)-Date.parse(start))/604800000);
  return source.week==='single'||weeks%2===0 ? source.week : source.week==='odd'?'even':'odd';
}

export async function reuseDialog(ctx,date,render,trigger) {
  const revision=ctx.revision, deployRevision=ctx.quotaInputs?.revision ?? null;
  const {items}=await ctx.savedBaselines();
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
  dialog.submit('Add timetable days',async()=>{
    if (!agree.checked || !selection().length) throw Error('Review the included days first.');
    if (ctx.revision!==revision || (ctx.quotaInputs?.revision ?? null)!==deployRevision)
      throw Error('Roster or Deploy changed. Refresh and check the dates again.');
    await ctx.save({reuseBaseline:{id:source.value,date:from.value,through:through.value,week:week.value,
      ...(Object.keys(weekParity).length ? {weekParity} : {}),links:selection()},deployRevision});
    render();
    ctx.status('Timetable days saved. Set availability and weekly R before allocating relief.');
  });
  dialog.show();
}
