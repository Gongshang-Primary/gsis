import { similar,staffName } from './staff-similarity.js';
import { button, el, modal } from './ui.js';
import { today } from './suite-calendar-ui.js';
import { periods, requireThat, schedule } from './suite-roster-policy.js';

const normal = value => String(value || '').normalize('NFKC').trim().replace(/\s+/g,' ');
const key = value => normal(value).toLowerCase();
const slots = starts => Array.from({length:17},(_,i)=>i).filter(p=>!starts || starts[p]);

function range(selected) {
  const pieces=[];
  for (let i=0;i<selected.length;i++) {
    const first=selected[i];
    while (selected[i+1]===selected[i]+1) i++;
    pieces.push(first===selected[i] ? first : first+'-'+selected[i]);
  }
  return pieces.join(',');
}

export function adHocDefault(starts) {
  return range(slots(starts));
}

function checkedPeriods(available,starts) {
  const chosen=periods(available);
  const allowed=slots(starts);
  requireThat(chosen.length,'Choose at least one available period.');
  requireThat(chosen.every(p=>allowed.includes(p)),'Choose only periods shown for this day.');
  return chosen;
}

// Text and tiles edit the same value, including a nonconsecutive selection.
// Never discard a typed correction or silently turn a clear into a whole day.
export function adHocPeriods(input,starts) {
  const group=el('div',null,'ops-periods'), controls=el('div',null,'ops-actions');
  group.setAttribute('role','group');
  group.setAttribute('aria-label','Available period choices');
  const status=el('span',null,'hint');
  status.setAttribute('aria-live','polite');
  const allowed=slots(starts);
  const tiles=allowed.map(p=>{
    const tile=button(null,()=>{
      const values=new Set(periods(input.value));
      if (values.has(p)) values.delete(p);
      else values.add(p);
      set(allowed.filter(n=>values.has(n)));
    },'ops-period');
    tile.append(el('span','P'+p));
    if (starts?.[p]) tile.append(el('small',starts[p]));
    tile.setAttribute('aria-label','P'+p+(starts?.[p]?' at '+starts[p]:''));
    group.append(tile);
    return tile;
  });
  function draw() {
    let values=[], issue='';
    if (input.value.trim()) {
      try { values=checkedPeriods(input.value,starts); }
      catch (error) { issue=error.message; }
    }
    for (const [i,tile] of tiles.entries()) {
      const active=values.includes(allowed[i]);
      tile.disabled=!!issue;
      tile.setAttribute('aria-pressed',String(active));
      tile.classList.toggle('selected',active);
    }
    status.textContent=issue || values.length+' of '+allowed.length+' selected';
  }
  function set(values) {
    input.value=range(values);
    draw();
  }
  controls.append(button('Whole day',()=>set(allowed)),button('Clear periods',()=>set([])),status);
  input.parentElement.after(controls,group);
  input.addEventListener('input',draw);
  draw();
}

// A date-only row has no Contacts privileges. Keep protected links and
// published duties intact until the officer resolves the assignment.
export function checkAdHoc(ctx,day,before,after,revision) {
  if (!ctx.offline) {
    requireThat(ctx.revision===revision,'Roster changed. Refresh and review the date again.');
    requireThat(day.date>=today(),'Ad hoc entries on a past date are read only.');
    requireThat(ctx.user.role==='admin' || ctx.data.onDuty?.[day.date]?.includes(ctx.user.email),
      'Only the duty officer or an administrator can edit this date.');
  }
  const selected=after ? checkedPeriods(after.available,ctx.periodStarts) : [];
  if (after) {
    requireThat(!day.staff.some(row=>row.id!==before?.id &&
      (row.id===after.id || key(row.name)===key(after.name))),
    'Already listed on this date. Edit the existing teacher instead.');
    const contacts=ctx.adHocContacts || [];
    const linked=contacts.find(person=>person.id===after.id);
    if (linked) requireThat(after.name===linked.name || before?.name===after.name,
      'Update the teacher name in Contacts.');
    else if (before?.name!==after.name) requireThat(!contacts.some(person=>key(person.name)===key(after.name)),
      'This name already exists in Contacts. Use Add from Contacts.');
  }
  if (!before) return;
  const affects=period=>!selected.includes(period) || before.name!==after?.name;
  if (day.assignments.some(a=>a.staffId===before.id)) {
    const conflict=schedule(day).assignments.find(a=>a.staffId===before.id && affects(a.period));
    if (conflict) throw Error('P'+conflict.period+' is assigned. Review the duty in Assign Relief first.');
  }
  const published=ctx.data.visibility?.[day.date] && ctx.data.published?.[day.date];
  const visible=published && published.find(r=>r.coverStaffId===before.id && affects(r.period));
  if (visible) throw Error('P'+visible.period+' is published. Review and publish updated duties first.');
}

export function adHocStatus(ctx,date,person) {
  if (date<today()) return el('small','Past date · private links expired');
  if (ctx.reliefIdentityHolds?.[date]?.includes(person.id)) return el('small','Check identity in Contacts before assigning relief.');
  if (ctx.datedReliefOnly?.includes(person.id)) return el('small','Inactive Contact · Available on this date only');
  return el('small',ctx.adHocContacts?.some(row=>row.id===person.id)
    ? 'Linked to Contacts' : 'No verified Contacts match');
}

export function matchAdHoc(basic,modifier,contacts) {
  const value=normal(basic), name=staffName(value,modifier);
  const rows=[];
  if (name) for (const row of contacts) {
    const exact=key(name)===key(row.name) || key(value)===key(row.name);
    if (exact || similar(value,row.name)) rows.push({id:row.id,name:row.name,exact});
  }
  return {name,rows};
}

// Creation commits only the private Contact. The next form asks the
// officer to review this date and the exact periods before activation.
export function newAdHocContact(ctx,day,choose,directory) {
  const dialog=modal('Add new contact');
  const revision=ctx.revision, date=day.date;
  dialog.add(el('p',directory ?
    'Check existing names first. Create an inactive teacher in Contacts, then review availability for '+date+'.' :
    'Check existing teachers or open Contacts to verify a new profile.'));
  const basic=dialog.field('Basic name'), modifier=dialog.field('Employment modifier','SRE');
  basic.maxLength=80;
  basic.autocomplete='off';
  modifier.maxLength=32;
  const mobile=directory && dialog.field('Singapore mobile number','','tel');
  if (mobile) {
    basic.required=modifier.required=mobile.required=true;
    mobile.maxLength=40;
    mobile.autocomplete='off';
    mobile.placeholder='91234567 or +65 9123 4567';
  }
  const options=el('datalist');
  options.id='adhoc-employment';
  for (const tag of ['SRE','FAJT','RET']) options.append(new Option(tag,tag));
  modifier.setAttribute('list',options.id);
  modifier.after(options);
  const preview=el('strong'), list=el('div'), distinct=el('input');
  preview.setAttribute('aria-live','polite');
  distinct.type='checkbox';
  const confirm=el('label',null,'check');
  confirm.append(distinct,'These are different people.');
  const instructions=el('div'), link=el('a','Open Contacts');
  link.href='/contacts/';
  link.target='_blank';
  link.rel='noopener noreferrer';
  instructions.append(link,el('p',directory ?
    'Creating a Contact is permanent. It does not assign relief. If you close the next form, use Add from Contacts to resume.' :
    'Refresh Roster after updating Contacts.','hint'));
  dialog.add(preview,list,confirm,instructions);
  let pending,send,checkSimilar=false;
  function draw() {
    const {name,rows}=matchAdHoc(basic.value,modifier.value,directory?.people || ctx.adHocContacts || []);
    preview.textContent=name ? 'TTb name · '+name : 'Enter a name to check for matches.';
    list.replaceChildren();
    const blocked=rows.some(row=>row.exact);
    if (rows.length) list.append(el('p',blocked?'This teacher is already in Contacts.':'Check similar names.'));
    for (const row of rows) {
      const line=el('div',null,'ops-actions');
      const existing=day.staff.find(p=>p.id===row.id || key(p.name)===key(row.name));
      line.append(el('span',row.name));
      if (existing && (existing.id!==row.id || existing.group!=='Daily ad hoc'))
        line.append(el('small','Already listed for this date. Check Staff.'));
      else line.append(button(existing?'Edit availability':'Use existing contact',()=>{
        dialog.close();
        choose(row.id,existing,directory);
      }));
      list.append(line);
    }
    confirm.hidden=blocked || (!rows.length && !checkSimilar);
    instructions.hidden=!name || blocked || (!confirm.hidden && !distinct.checked);
    if (send) send.disabled=blocked || !name || (!confirm.hidden && !distinct.checked);
  }
  if (directory) {
    const controls=[basic,modifier,mobile,distinct];
    send=dialog.submit('Create inactive teacher',async()=>{
      if (!confirm.hidden && !distinct.checked) throw Error('Review the similar names before continuing.');
      requireThat(ctx.revision===revision,'Roster changed. Check the current duty date.');
      pending??={operation:'create',date,revision,source:directory.source,edition:directory.edition,
        provisional:{name:basic.value.trim(),modifier:modifier.value.trim(),mobile:mobile.value.trim(),
          confirmDistinct:distinct.checked,requestId:crypto.randomUUID()}};
      for (const input of controls) input.disabled=true;
      list.inert=true;
      let current;
      try {
        current=await ctx.adHocContact(pending);
      } catch (error) {
        if (error.status>=400 && error.status<500) {
          pending=undefined;
          list.inert=false;
          for (const input of controls) input.disabled=false;
          send.textContent='Create inactive teacher';
          if (/similar name/i.test(error.message)) {
            checkSimilar=true;
            distinct.checked=false;
            draw();
          }
          throw error;
        }
        send.textContent='Retry same creation';
        throw Error('The result is uncertain. Retry the same creation or check Add from Contacts before starting again.');
      }
      mobile.value='';
      pending=undefined;
      choose(current.created.id,null,current);
    });
    mobile.oninput=()=>{distinct.checked=false; draw();};
  }
  basic.oninput=modifier.oninput=()=>{ checkSimilar=false; distinct.checked=false; draw(); };
  distinct.onchange=draw;
  draw();
  dialog.show();
}
