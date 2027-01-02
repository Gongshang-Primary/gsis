import {renderPersonalGrid} from './roster-personal-timetable.js';
import {button,el} from './ui.js';
import {enhanceStaffSelect} from './staff-picker.js';
import {loadText,warningText} from './roster-manual-ranks.js';
import {nextDraftSlot} from './roster-draft-time.js';

const sgt=at=>new Date(at+28800000).toISOString().slice(0,16);
const instant=value=>Date.parse(value+':00+08:00');
const format=value=>value.replace('T',' ');
const periodList=list=>list.map(p=>'P'+p).join(', ') || 'None';
function field(title,node){
  const label=el('label',title);
  label.append(node);
  return label;
}
function entry(type,value){
  const input=el('input');
  input.type=type;
  input.value=value;
  return input;
}
function section(title){
  const node=el('section');
  node.append(el('h3',title));
  return node;
}
function table(title,headings,rows){
  const area=el('div',null,'sim-table');
  area.tabIndex=0;
  area.setAttribute('role','region');
  area.setAttribute('aria-label',title);
  const grid=el('table');
  grid.setAttribute('aria-label',title);
  const header=grid.createTHead().insertRow();
  for (const label of headings) header.append(el('th',label));
  const body=grid.createTBody();
  for (const row of rows) {
    const tr=body.insertRow();
    row.forEach((value,index)=>{
      const cell=tr.insertCell();
      cell.dataset.heading=headings[index];
      cell.append(value ?? 'Unknown');
    });
  }
  area.append(grid);
  return area;
}
function details(title,...nodes){
  const box=el('details');
  box.append(el('summary',title),...nodes);
  return box;
}

export function showSimulation(ui,ctx,date){
  const page=el('div',null,'sim-page');
  const banner=el('header');
  banner.append(el('strong','Simulation only'),el('span','No messages sent. School records stay unchanged.'));
  const setup=el('div',null,'sim-fields');
  const source=el('select'),virtual=entry('date',date);
  source.add(new Option('Uploaded baseline','baseline'));
  source.add(new Option('Applied STAPLER','applied'));
  const start=button('Load simulation',()=>load([],true),'primary');
  const schoolDate=ui.tools.querySelector('input[type=date]');
  if (schoolDate) {
    setup.append(field('School date',schoolDate));
    ui.tools.replaceChildren();
  }
  setup.append(field('Timetable source',source),field('Simulated school day',virtual),start);
  const message=el('p',null,'sim-status');
  message.setAttribute('role','status');
  const body=el('div',null,'sim-body');
  page.append(banner,setup,message,body);
  ui.showContent(page);

  let previous,events=[],busy=false,selected='',captured,comparison;
  async function load(next,reset=false,actor=previous?.peer.actor,review,releasePreview){
    if (busy) return;
    if (!virtual.value) { message.textContent='Choose a simulated date.'; return; }
    if (reset && events.length && !confirm('Discard this rehearsal and load a new copy?')) return;
    busy=true;
    message.textContent='Checking the dated timetable and R…';
    body.inert=true;
    for (const node of [source,virtual,start]) node.disabled=true;
    try {
      const request=reset ? {source:source.value,virtual:virtual.value} :
        {source:previous.source,virtual:previous.virtual,snapshot:previous.snapshot,actor,review,releasePreview};
      const result=await ctx.simulate({...request,date,events:next});
      if (!page.isConnected) return;
      if (!result.simulation) throw Error('The simulation was unavailable.');
      if (reset) {
        selected=result.staff[0]?.key;
        captured=result.capturedAt;
        if (comparison?.date!==date) comparison=undefined;
      }
      previous=result;
      events=next;
      start.textContent='Load new copy';
      message.textContent='';
      draw(result);
      if (review) body.querySelector('.sim-manual')?.scrollIntoView({block:'nearest'});
    } catch(error) {
      if (error.status===401 || error.status===403) {
        previous=comparison=undefined;
        events=[];
        body.replaceChildren();
      }
      message.textContent=error.message+(previous?' The last successful rehearsal is still shown.':'');
    } finally {
      busy=false;
      body.inert=false;
      for (const node of [source,virtual,start]) node.disabled=false;
    }
  }
  function draw(result){
    const names=new Map(result.staff.map(p=>[p.key,p.name]));
    const name=key=>names.get(key) || 'Unfilled';
    const send=(event,actor)=>load([...events,event],false,actor);
    const info=el('div',null,'sim-evidence');
    const label=result.source==='baseline'?'Uploaded baseline':'Applied STAPLER revision '+result.appliedVersion;
    info.append(el('strong',label+' · '+date+(result.week?' · '+result.week+' week':'')),
      el('span','Copied '+format(sgt(captured))+' SGT · Roster '+result.revision+' · Deploy '+(result.deploy ?? 'unavailable')+
        ' · Contacts '+(result.contacts ?? 'unversioned')+' · Clock '+(result.settings ?? 'default')),
      el('span','Starts without real absences or cover. Uses dated R, weekly commitments and saved rules. Leaving this page clears the rehearsal.'));
    if (result.withheld) info.append(el('p','Some weekly limits could not be verified. New cover is withheld for those staff.','ops-warning'));

    const controls=el('div',null,'sim-controls');
    const report=section('Simulated absence');
    const who=el('select');
    for (const p of result.staff) who.add(new Option(p.name,p.key));
    who.value=selected;
    enhanceStaffSelect(who);
    const picker=el('div',null,'sim-periods');
    const actions=el('div',null,'sim-fields');
    const individual=entry('checkbox','');
    const split=el('label',null,'sim-check');
    split.append(individual,'Offer each period separately for peer cover');
    const save=button('Add absence',()=>send({type:'absence',teacher:selected,individual:individual.checked,
      periods:[...chosen].sort((a,b)=>a-b)},result.linked.includes(selected)?selected:undefined),'primary');
    const cancel=button('Cancel absence',()=>send({type:'absence',teacher:selected,periods:[]}));
    const chosen=new Set();
    const all=button('All periods',()=>{
      result.times.forEach((_,i)=>chosen.add(i));
      paint();
    });
    const clear=button('Clear periods',()=>{chosen.clear();paint();});
    const selectedSummary=el('p');
    function paint(){
      save.disabled=!chosen.size;
      for (const [i,b] of [...picker.children].entries()) b.setAttribute('aria-pressed',String(chosen.has(i)));
      selectedSummary.textContent=chosen.size+' selected · '+[...chosen].filter(p=>result.window.includes(p)).length+' within relief hours';
    }
    function teacher(){
      selected=who.value;
      const person=result.staff.find(p=>p.key===selected);
      individual.checked=person.individual;
      chosen.clear();
      person.absent.forEach(p=>chosen.add(p));
      cancel.disabled=!person.absent.length;
      save.textContent=person.absent.length?'Update absence':'Add absence';
      picker.replaceChildren();
      result.times.forEach((time,i)=>{
        const lessons=result.lessons.filter(l=>l.teachers.includes(selected) && l.periods.includes(i));
        const cell=button('P'+i,()=>{if (!chosen.delete(i)) chosen.add(i);paint();});
        const label=lessons.map(l=>[l.subject,l.className].filter(Boolean).join(' ')).join(', ');
        cell.append(el('small',time.slice(0,5)),el('span',label || 'Free'));
        cell.title=time+(label?' · '+label:'')+(result.window.includes(i)?'':' · Outside relief hours');
        picker.append(cell);
      });
      paint();
    }
    who.onchange=teacher;
    teacher();
    actions.append(all,clear,save,cancel);
    report.append(field('Teacher',who),picker,selectedSummary,split,actions);
    const clock=section('Singapore clock');
    const time=entry('datetime-local',result.at);
    time.min=result.at;
    time.max=result.virtual+'T23:59';
    const clockActions=el('div',null,'sim-fields');
    const check=value=>send({type:'check',time:value});
    const next=sgt(nextDraftSlot(instant(result.at)));
    const nextButton=button('Next check · '+next.slice(-5),()=>check(next));
    if (next>result.virtual+'T06:29') nextButton.disabled=true;
    clockActions.append(button('Check now',()=>check(time.value),'primary'),nextButton);
    const undo=button('Undo last step',()=>load(events.slice(0,-1)));
    const reset=button('Reset rehearsal',()=>load([]));
    undo.disabled=reset.disabled=!events.length;
    clockActions.append(button('Move clock only',()=>send({type:'advance',time:time.value})),undo,reset);
    clock.append(el('strong',format(result.at)+' SGT'),field('Check at',time),clockActions,
      el('p','Drafts run from 16:00 the day before until 06:29. Each check runs only the current slot.'));
    const absences=result.staff.filter(p=>p.absent.length);
    if (absences.length) clock.append(el('h4','Absences · '+absences.length));
    for(const p of absences) clock.append(button(p.name+' · '+periodList(p.absent),()=>{
      who.value=p.key;teacher();who.focus();
    }));
    controls.append(report,clock);

    const previousPanels=new Set([...body.querySelectorAll('details[open][data-sim-panel]')].map(p=>p.dataset.simPanel));
    const panels=simulationPeople(result,name,send,actor=>load(events,false,actor));
    for (const panel of panels) panel.open=previousPanels.has(panel.dataset.simPanel);
    const covered=result.demands.filter(d=>d.cover).length;
    const review=section('Cover · '+covered+' of '+result.demands.length+' '+(result.demands.length===1?'period':'periods'));
    if (result.held) review.append(el('strong',result.held+' tentative peer '+(result.held===1?'period':'periods')+' · The hold adds no R charge'));
    function rows(r){
      const labels=new Map(r.staff.map(p=>[p.key,p.name]));
      return r.demands.map(d=>[d.away.map(k=>labels.get(k)).join(', ') || 'Recess',
      'P'+d.period,[d.className,d.subject,d.venue].filter(Boolean).join(' · '),
      labels.get(d.cover) || (d.hold?'Held':d.origin || 'Unfilled'),d.hold?'Held until '+format(d.hold)+' SGT':d.why || 'Waiting for a check']);
    }
    const titles=['Away','Period','Lesson','Cover','Decision'];
    if (result.demands.length) {
      review.append(table('Simulation decisions',titles,rows(result)));
      const editable=result.demands.filter(d=>!d.locked);
      if (editable.length && result.officers.length) {
        const fields=el('div',null,'sim-fields');
        const officer=el('select'),lesson=el('select');
        for (const key of result.officers) officer.add(new Option(name(key),key));
        if (result.officers.includes(result.peer.actor)) officer.value=result.peer.actor;
        for (const d of editable) lesson.add(new Option(['P'+d.period,d.className,d.subject,
          d.away.map(name).join(', ') || 'Recess',d.cover?name(d.cover):d.origin || 'Unfilled'].filter(Boolean).join(' · '),d.key));
        if (result.manual) lesson.value=result.manual.key;
        const open=button('Review simulated duty',()=>load(events,false,officer.value,lesson.value));
        fields.append(field('Review as officer',officer),field('Simulated duty',lesson),open);
        review.append(fields);
        if (result.manual) {
          const panel=manualReview(result,name,send);
          review.append(panel);
          officer.onchange=lesson.onchange=()=>panel.remove();
        }
      } else review.append(el('p',editable.length?'Add a simulated duty officer to rehearse a manual decision.':
        'All periods are held, protected or already started.'));
    }
    else review.append(el('p','No lessons need cover. Select a teacher and periods to rehearse an absence.'));
    if (result.rules) review.append(details('Allocation rules',el('p',result.rules)));
    const pin=button('Keep for comparison',()=>{comparison=result;draw(result);});
    review.append(pin);
    if (comparison) review.append(el('h4','Previous · '+comparison.source+' · '+format(comparison.at)+' SGT'),
      comparison.demands.length ? table('Previous simulation',titles,rows(comparison)) : el('p','No lessons needed cover.'),
      button('Clear comparison',()=>{comparison=undefined;draw(result);}));
    const log=section('Simulation log');
    if (!events.length) log.append(el('p','No steps yet.'));
    for (const row of result.log.toReversed()) {
      const line=el('p');
      line.append(el('strong',format(row.at)+' SGT · '),row.outcome);
      if (row.teacher) line.append(' · '+name(row.teacher)+' · '+periodList(row.periods)+(row.removed?' · '+row.removed+' released':''));
      if (row.officers) line.append(' · '+(row.officers.map(name).join(', ') || 'No officers'));
      if (row.request) line.append(' · '+row.label+' · '+name(row.from)+' to '+name(row.to)+' · Acted by '+name(row.actor));
      if (row.manual) {
        const {actor,from,to,period,subject,className,retainedPeriods,balances}=row.manual;
        line.append(' · '+name(actor)+' · P'+period+' · '+className+' · '+subject);
        if (from || to) line.append(' · '+name(from)+' → '+name(to));
        if (retainedPeriods?.length) line.append(' · '+name(from)+' keeps '+periodList(retainedPeriods));
        for (const entry of balances)
          line.append(el('small',[name(entry.key),balanceChange(entry),warningText(entry.load)].filter(Boolean).join(' · ')));
      }
      if (row.slot) line.append(' · '+row.assigned+' new · '+row.total+' total');
      log.append(line);
    }
    const people=details('Staff, availability and R · '+result.staff.length,
      table('Simulation balances',['Teacher','Group','Priority','Opening R','Remaining R','Available periods','Weekly load','Cap'],
        result.staff.map(p=>[p.name,p.group,p.support?'Support only':!p.active?'Excluded':p.priority,
          p.adHoc?'Ad hoc':p.opening,p.adHoc?'Ad hoc':p.remaining,periodList(p.available),p.occupied ?? '—',p.cap ?? '—'])));
    const capacity=details('Remaining choices by period',el('p','Each period is separate. Choices share R and daily limits.'),
      table('Simulation capacity',['Period','Choices','Exclusions'],result.capacity.map(row=>['P'+row.period,
        row.eligible.map(name).join(', ') || 'None',Object.entries(row.exclusions).map(([k,n])=>k+' '+n).join(', ') || 'None'])));
    const release=simulationRelease(result,name,send,(actor,mode)=>load(events,false,actor,undefined,mode));
    release.open=previousPanels.has(release.dataset.simPanel);
    body.replaceChildren(info,controls,...panels,review,release,people,capacity,log);
  }
}
function simulationPeople(result,name,send,chooseActor) {
  const {peer,officers,linked}=result;
  const team=details('Simulated Duty SMC · '+officers.length,
    el('p','These choices affect this rehearsal only. They do not change who can open the source date.'));
  team.dataset.simPanel='team';
  const lessons=details('Peer cover · '+result.held+' held',
    el('p','Act as a simulated teacher. Only names with unique linked accounts appear here.'));
  lessons.dataset.simPanel='peer';
  if (!linked.length) {
    for (const panel of [team,lessons]) panel.append(el('p','No verified linked accounts for this day.'));
    return [team,lessons];
  }
  function select(items){
    const node=el('select');
    for (const key of items) node.add(new Option(name(key),key));
    enhanceStaffSelect(node);
    return node;
  }
  const add=select(linked.filter(k=>!officers.includes(k)));
  const fields=el('div',null,'sim-fields');
  const change=officers=>send({type:'lineup',officers});
  if (add.length) fields.append(field('Simulated officer',add),button('Add to simulation',()=>change([...officers,add.value])));
  for (const key of officers) fields.append(button('Remove '+name(key),()=>change(officers.filter(v=>v!==key))));
  team.append(fields);

  const actor=select(linked);
  actor.value=peer.actor;
  actor.onchange=()=>chooseActor(actor.value);
  const teacher=result.staff.find(p=>p.key===peer.actor);
  const balance=teacher.remaining;
  const badge=el('strong',teacher.adHoc?'Daily ad hoc':balance==null?'R unverified':
    'Remaining R '+balance+(balance<0?' · Below zero':''),balance<0?'ops-warning':'');
  const header=el('div',null,'sim-fields');
  header.append(field('Simulated teacher',actor),badge);
  lessons.append(header);
  const act=(action,fields)=>send({type:'peer',actor:peer.actor,action,...fields});
  if (!peer.blocks.length && !peer.requests.length)
    lessons.append(el('p','No pending requests or available lessons. Select a teacher who is away to offer their lessons.'));
  for (const block of peer.blocks) {
    const area=section(block.label);
    const controls=el('div',null,'sim-fields');
    const recipient=select(block.choices);
    controls.append(field('Colleague for '+block.label,recipient),button('Simulate request',
      ()=>act('ask',{block:block.key,recipient:recipient.value})));
    area.append(controls,el('p',block.deadline>result.at?'Hold until '+format(block.deadline)+' SGT.':'The hold deadline has passed. Auto can still fill this gap.'));
    lessons.append(area);
  }
  for (const row of peer.requests) {
    const area=section(row.label);
    area.append(el('strong',name(row.from)+' to '+name(row.to)+' · '+row.status));
    if (row.retainedPeriods?.length) area.append(el('p','Peer cover retained for '+periodList(row.retainedPeriods)+'.'));
    if (row.status==='pending') {
      area.append(el('p',(row.holding?'Held until '+format(row.deadline)+' SGT.':'No hold. Auto may fill this gap.')+
        ' Reply before '+format(row.expires)+' SGT while the lesson is still available.'));
      const reply=action=>act(action,{request:row.key});
      const actions=el('div',null,'sim-fields');
      if (row.mine) actions.append(button('Simulate withdrawal',()=>reply('withdraw')),button('View as '+name(row.to),()=>chooseActor(row.to)));
      if (row.incoming) {
        area.append(el('p','Accepting charges R once per duty and can take the balance below zero.'));
        actions.append(button('Simulate acceptance',()=>reply('accept'),'primary'),button('Simulate decline',()=>reply('decline')));
      }
      area.append(actions);
    } else if (row.reason) area.append(el('p',row.reason));
    lessons.append(area);
  }
  return [team,lessons];
}
function balanceChange(entry) {
  return entry.before==null ? 'No verified R balance' : 'R '+entry.before+' → '+entry.after;
}

function manualReview(result,name,send) {
  const {key,identity,candidates,request,from,retainedPeriods,origin}=result.manual;
  const actor=result.peer.actor;
  const row=result.demands.find(d=>d.key===key);
  const panel=section('P'+row.period+' · '+row.className+' · '+row.subject);
  panel.classList.add('sim-manual');
  panel.append(el('p','Officer '+name(actor)+' · '+(from?name(from)+' · '+origin:origin || 'Unfilled')));
  const commit=(action,to=null)=>send({type:'manual',actor,key,identity,action,to});
  if (request) {
    const kept=retainedPeriods.length ? name(from)+' keeps '+periodList(retainedPeriods)+'.' :
      'No other periods remain in this agreement.';
    panel.append(el('strong','Peer agreement '+request+' · '+kept));
    panel.append(el('p',name(from)+' · '+balanceChange(result.manual.released)));
  }
  const eligible=candidates.filter(c=>!c.unavailable);
  if (eligible.length) {
    const select=el('select'),evidence=el('div',null,'sim-evidence');
    for (const c of eligible) select.add(new Option(name(c.key)+(c.combine?' · Combine':''),c.key));
    const apply=button('',()=>{
      const c=eligible.find(c=>c.key===select.value);
      commit(request?'replacePeer':c.combine?'combine':'assign',c.key);
    },'primary');
    function refresh(){
      const c=eligible.find(c=>c.key===select.value);
      const warning=warningText(c.after);
      evidence.replaceChildren(el('strong',name(c.key)+' · '+(c.tier?'Tier '+c.tier:'No tier')),
        el('span',c.why),el('span','Before · '+loadText(c.before,c.daily)),el('span','After · '+loadText(c.after,c.daily)));
      if (warning) evidence.append(el('strong',warning,'ops-warning'));
      apply.textContent=(request?'Simulate replacing '+name(from)+' with ':c.combine?'Simulate combining with ':
        'Simulate assigning ')+name(c.key)+' for P'+row.period;
      apply.disabled=from===c.key && (row.charge===0)===c.combine;
    }
    select.onchange=refresh;
    panel.append(field('Simulated cover teacher',select),evidence,apply);
    enhanceStaffSelect(select);
    refresh();
  } else panel.append(el('p','No available teacher for this period.'));
  const unavailable=candidates.filter(c=>c.unavailable);
  if (unavailable.length) panel.append(details('Unavailable teachers · '+unavailable.length,
    table('Unavailable teachers',['Teacher','Reason'],unavailable.map(c=>[name(c.key),c.why]))));
  if (!request) {
    const actions=el('div',null,'sim-fields');
    if (origin!=='Manual blank') actions.append(button('Simulate holding open',()=>commit('clear')));
    if (origin!=='No relief') actions.append(button('Simulate no relief',()=>commit('skip')));
    if (origin && origin!=='automatic') actions.append(button('Simulate return to Auto',()=>commit('resume')));
    panel.append(actions);
  }
  return panel;
}
const categories={relief_assignment:'New cover',relief_updated:'Changed cover',
  mutual_override:'Changed peer cover',relief_urgent:'Urgent cover'};

function simulationRelease(result,name,send,view) {
  const {linked,officers,peer:{actor},notices:{publication,preview,messages,personal}}=result;
  const panel=details('Release and messages · '+(publication || 'Draft only'),
    el('p','Simulated accounts only. No messages leave this copy. A receipt does not confirm a teacher has acknowledged a duty.'));
  panel.dataset.simPanel='release';
  if (!linked.length) {
    panel.append(el('p','No verified linked accounts for this day.'));
    return panel;
  }
  const session=el('div',null,'sim-fields');
  const person=el('select');
  for (const key of linked) person.add(new Option(name(key)+(officers.includes(key)?' · Duty SMC':''),key));
  person.value=actor;
  person.onchange=()=>view(person.value);
  session.append(field('View simulation as',person));
  enhanceStaffSelect(person);
  const officer=officers.includes(actor);
  if (!officer && officers.length)
    session.append(button('Review as '+name(officers[0]),()=>view(officers[0],'changed')));
  panel.append(session);
  if (officer) {
    const controls=el('div',null,'sim-fields'),mode=el('select');
    mode.add(new Option('Changed duties','changed'));
    mode.add(new Option('Include missed notices','all'));
    mode.add(new Option('Release without messages','quiet'));
    mode.value=preview?.mode || 'changed';
    controls.append(field('Simulated release',mode),button('Preview release',()=>view(actor,mode.value)));
    panel.append(controls);
    if (preview) {
      const confirmation=section('Review '+preview.publication+' · '+preview.messages.length+' messages');
      mode.onchange=()=>confirmation.hidden=mode.value!==preview.mode;
      if (preview.messages.length) confirmation.append(table('Simulated recipients',['Teacher','Notice','Details'],
        preview.messages.map(m=>[name(m.to),categories[m.kind],m.detail])));
      for (const item of preview.skipped) confirmation.append(el('p',name(item.to)+' · '+item.reason));
      if (preview.mode==='quiet') confirmation.append(el('p','Teachers can see this copy. No messages will be queued.'));
      confirmation.append(button('Simulate release '+preview.publication,()=>{
        if (mode.value===preview.mode)
          send({type:'release',actor,mode:preview.mode,identity:preview.identity});
      },'primary'));
      panel.append(confirmation);
    }
    if (messages.length) {
      const ledger=details('Simulated receipts · '+messages.length);
      ledger.open=true;
      for (const m of messages) {
        const status=m.status==='queued' && !m.ready?'Suppressed by acknowledgment':m.status;
        const item=section(m.key+' · '+name(m.to)+' · '+status);
        item.append(el('small',[m.publication,categories[m.kind],format(m.at)+' SGT',
          m.parent && 'Retry of '+m.parent,m.retry && 'Retried as '+m.retry].filter(Boolean).join(' · ')),
          el('p',m.detail));
        const actions=el('div',null,'sim-fields');
        const steps=['accepted','sent','failed','delivered','read'];
        const choices=m.ready?['accepted','rejected','uncertain']:m.retryable?['retry']:
          steps.includes(m.status)?steps.slice(steps.indexOf(m.status)+1):[];
        if (choices.length) {
          const select=el('select');
          for (const choice of choices) select.add(new Option(choice==='retry'?'Simulate one Admin retry':choice,choice));
          actions.append(field('Next status for '+m.key,select),button('Simulate receipt for '+m.key,
            ()=>send({type:'delivery',key:m.key,actor,status:select.value})));
        } else if (m.status==='uncertain') item.append(el('strong','Submission uncertain. Further notices to this teacher are on hold.'));
        if (m.to!==actor) actions.append(button('View as '+name(m.to)+' · '+m.key,()=>view(m.to)));
        item.append(actions);
        ledger.append(item);
      }
      panel.append(ledger);
    }
  } else if (!officers.length) panel.append(el('p','Add a simulated duty officer to review a release.'));
  if (personal?.grid) {
    const own=section(name(actor)+' · '+publication);
    const grid=el('div',null,'sim-day');
    own.append(grid);
    renderPersonalGrid(grid,personal.grid,result.appliedVersion,publication,'simulation');
    if (!personal.duties.length) own.append(el('p','No relief duties in this release.'));
    else {
      own.append(el('p','Relief duties · '+periodList(personal.duties.map(d=>d.period))));
      own.append(personal.acknowledged ? el('strong','Acknowledged '+format(personal.acknowledgedAt)+' SGT') :
        button('Simulate acknowledgment as '+name(actor),()=>send({type:'ack',actor,publication})));
    }
    panel.append(own);
  }
  return panel;
}
