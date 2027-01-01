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
  return el('small',ctx.adHocContacts?.some(row=>row.id===person.id)
    ? 'Linked to Contacts' : 'No verified Contacts match');
}

// Classic checks exact identities and similar basic names separately.
// Mobile numbers never leave Contacts for this review.
function similar(a,b) {
  const clean=value=>key(value).replace(/[^\p{L}\p{N}]/gu,'');
  const x=clean(a), y=clean(b);
  if (!x || !y) return false;
  if (x===y || (Math.min(x.length,y.length)>=4 && (x.includes(y) || y.includes(x)))) return true;
  const pairs=value=>new Set(Array.from({length:value.length-1},(_,i)=>value.slice(i,i+2)));
  const left=pairs(x), right=pairs(y), count=left.size+right.size;
  return !!count && 2*[...left].filter(pair=>right.has(pair)).length/count>=0.7;
}

export function matchAdHoc(basic,modifier,contacts) {
  const value=normal(basic), suffix='('+(normal(modifier) || 'SRE')+')';
  const name=value && (key(value).endsWith(key(suffix)) ? value : value+' '+suffix);
  const rows=[];
  if (name) for (const row of contacts) {
    const exact=key(name)===key(row.name) || key(value)===key(row.name);
    if (exact || similar(value,row.name)) rows.push({id:row.id,name:row.name,exact});
  }
  return {name,rows};
}

// The separately authorised Contacts page owns inactive records, mobile
// checks and creation. The local list is only a first pass at duplicates.
export function newAdHocContact(ctx,day,choose) {
  const dialog=modal('Add new contact');
  dialog.add(el('p','Check for an existing teacher first. Only a Contacts administrator can add a person or verify a mobile number.'));
  const basic=dialog.field('Basic name'), modifier=dialog.field('Employment modifier','SRE');
  basic.maxLength=80;
  basic.autocomplete='off';
  modifier.maxLength=40;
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
  instructions.append(link,el('p','In Edit Info, check inactive staff and mobile numbers first. For a new contact, use the TTb name above as the display name. Return here, refresh Roster and select Add from Contacts. Only active contacts with a unique mobile appear.','hint'));
  dialog.add(preview,list,confirm,instructions);
  function draw() {
    const {name,rows}=matchAdHoc(basic.value,modifier.value,ctx.adHocContacts || []);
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
        choose(row.id,existing);
      }));
      list.append(line);
    }
    confirm.hidden=blocked || !rows.length;
    instructions.hidden=!name || blocked || (!confirm.hidden && !distinct.checked);
  }
  basic.oninput=modifier.oninput=()=>{ distinct.checked=false; draw(); };
  distinct.onchange=draw;
  draw();
  dialog.show();
}
