import { installTableScroll } from './table.js';
import { el, button, modal } from './ui.js';

const stamp = ms => new Date(ms).toLocaleString('en-SG',{
  timeZone:'Asia/Singapore',day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23',
})+' SGT';
const periods = row => row.periods.map(n=>'P'+n).join(', ');
const bytes = text => new TextEncoder().encode(text);
function base64(text) {
  let raw = '';
  for (const byte of bytes(text)) raw += String.fromCharCode(byte);
  return btoa(raw);
}

// Fold at character boundaries, including for Chinese names and subject text.
// X-Unsent asks compatible mail clients to open an editable draft. Bcc keeps
// the staff distribution list out of the delivered message.
export function emailDraft({subject,bcc,text}) {
  if (typeof subject !== 'string' || !subject.trim() || /[\x00-\x1f\x7f]/.test(subject) ||
      !Array.isArray(bcc) || !bcc.length || !bcc.every(v => typeof v === 'string' &&
        /^[a-z0-9][a-z0-9._-]{0,63}@gsps\.edu\.sg$/.test(v))) throw Error('Check the saved recipients and subject.');
  const words = [];
  let word = '';
  for (const ch of subject) {
    if (bytes(word+ch).length > 39) {
      words.push(word);
      word = '';
    }
    word += ch;
  }
  words.push(word);
  const encoded = words.map(w=>'=?UTF-8?B?'+base64(w)+'?=').join('\r\n ');
  return ['X-Unsent: 1','To: undisclosed-recipients:;','Bcc: '+bcc.join(',\r\n '),
    'Subject: '+encoded,'MIME-Version: 1','Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64','',
    ...(base64(text.replace(/\r?\n/g,'\r\n')).match(/.{1,76}/g) || []),''].join('\r\n');
}

function download(report,format) {
  const email = format === 'email';
  const blob = new Blob([email ? emailDraft(report) : report.text],{
    type:email ? 'message/rfc822' : 'text/plain;charset=utf-8',
  });
  const link = el('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'Daily Updates '+report.date+(email ? '.eml' : '.txt');
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}

function table(host,headers,rows) {
  if (!rows.length) return host.append(el('p','No entries.','hint'));
  const wrapper = el('div',null,'table-scroll'), grid = el('table',null,'ops-record-table');
  const head = el('thead'), labels = el('tr'), body = el('tbody');
  for (const h of headers) labels.append(el('th',h));
  head.append(labels);
  for (const cells of rows) {
    const tr=el('tr');
    for (const value of cells) tr.append(el('td',value));
    body.append(tr);
  }
  grid.append(head,body);
  wrapper.append(grid);
  installTableScroll(wrapper, grid);
  host.append(wrapper);
}

function mailStatus(data) {
  const receipt = data.delivery;
  if (!receipt) {
    if (!data.settings.automatic) return 'Manual drafts only. No automatic send recorded.';
    if (!data.deliveryConnected) return 'Automatic mail is paused. No claim recorded.';
    return 'Automatic mail requested for ' + data.settings.time + ' SGT. No claim recorded.';
  }
  const detail = {
    claimed:'Claimed. Delivery is unconfirmed. Check the school sending mailbox before sending a draft.',
    uncertain:'Delivery uncertain. Check the school sending mailbox and recipients before sending a draft.',
    blocked:'Blocked before submission. Check recipients, quota and relay settings.',
    accepted:'Accepted by the mail service. Verify inbox delivery separately.',
  };
  return [detail[receipt.status] || 'Check the delivery receipt.', 'No automatic retry.',
    stamp(receipt.at),receipt.people+' Bcc'].join(' · ');
}

function reviewAutomatic(scope,date,settings,save) {
  const dialog = modal('Review automatic mail',true);
  const heading = el('p',settings.time+' SGT · '+settings.subject.trim()+' | '+(scope==='school' ? 'report date' : date));
  heading.style.overflowWrap='anywhere';
  const recipients = el('ul');
  recipients.style.cssText='max-height:32dvh;overflow:auto;overflow-wrap:anywhere';
  for (const person of settings.recipients)
    recipients.append(el('li',person.name+' · '+person.email));
  dialog.add(
    el('strong',scope==='school' ? 'School defaults · all dates without an override' : date+' only'),
    heading,
    el('p','The relay can claim the first visible report for one hour from this time, until midnight at the latest. The roster must still be visible.'),
    el('strong',settings.recipients.length+' selected'),
    recipients,
    el('p','The school sending mailbox gets a copy. Other recipients receive blind copies. Each date is claimed once.'),
  );
  dialog.submit('Confirm automatic mail',save);
  dialog.show();
}

function settings(area,data,mark,submit) {
  let scope = 'date';
  const toolbar = el('div',null,'ops-toolbar');
  const form = el('form');
  const source = () => scope === 'school' ? data.school : data.settings;
  if (data.school) {
    const select = el('select');
    select.setAttribute('aria-label','Apply settings to');
    select.append(new Option('This date only','date'),new Option('School defaults','school'));
    select.onchange = () => {
      if (!mark(false,true)) { select.value=scope; return; }
      scope = select.value;
      draw();
    };
    toolbar.append(select);
  }
  area.append(toolbar,form);
  function draw() {
    const original = source();
    const selected = new Map(original.recipients.map(row=>[row.id,row]));
    form.replaceChildren();
    const fields=el('div',null,'ops-toolbar');
    function input(title,type,value) {
      const label = el('label'), box = el('input');
      box.type=type;
      box.value=value;
      label.append(title,box);
      fields.append(label);
      return box;
    }
    const subject = input('Email subject','text',original.subject);
    subject.maxLength=180;
    subject.required=true;
    const time = input('Automatic send time (SGT)','time',original.time);
    time.required=true;
    const automatic = data.school ? input('Send automatically','checkbox','') : null;
    if (automatic) {
      automatic.checked = !!original.automatic && data.deliveryConnected;
      automatic.disabled = !data.deliveryConnected;
    }
    const search = input('Find recipients','search','');
    search.placeholder='Search name or school email';
    search.autocomplete='off';
    const saved = el('div',null,'ops-actions');
    const options = el('div');
    options.style.cssText='max-height:15rem;overflow:auto';
    const actions=el('div',null,'ops-actions');
    const save = button('Save report settings',null,'primary');
    save.type = 'submit';
    actions.append(save,button('Discard changes',()=>{ mark(false); draw(); }));
    if (scope === 'date' && data.custom) {
      const restore = button('Restore school defaults',()=>{
        const apply = () => submit({action:'inherit',scope,version:original.version,defaultsVersion:data.defaultsVersion});
        if (data.defaultsAutomatic) return reviewAutomatic(scope,data.date,data.school,apply);
        if (confirm('Replace settings for this date with the current school defaults?')) apply();
      });
      restore.disabled = !!data.defaultsAutomatic && (!data.school || !data.deliveryConnected ||
        data.school.recipients.some(p=>p.unavailable));
      actions.append(restore);
      if (restore.disabled)
        actions.append(el('p','An Admin must review available recipients and a connected relay before restoring automatic defaults.','hint'));
    }
    const help = !data.deliveryConnected ? 'Automatic delivery is not connected. Saving a time does not send email.' :
      'Automatic mail needs a running relay and 1 to 49 active school recipients. The sending mailbox also gets a copy.';
    const warning = el('p',null,'hint');
    form.append(el('p',scope === 'school' ? 'Applies to all dates without their own settings.' :
      data.custom ? 'These settings apply to '+data.date+'.' : 'Using school defaults. Saving changes affects only '+data.date+'.','hint'),
      fields,el('p',help,'hint'),warning,saved,options,actions);
    function changed() {
      const canSchedule = automatic && !automatic.disabled;
      const dirty = subject.value !== original.subject || time.value !== original.time ||
        (canSchedule && automatic.checked !== !!original.automatic) ||
        selected.size !== original.recipients.length ||
        original.recipients.some(row=>selected.get(row.id)?.email !== row.email || !selected.has(row.id));
      const invalid = automatic?.checked && (selected.size<1 || selected.size>49);
      warning.textContent = !automatic ? 'Only an Admin can schedule mail. Your date overrides are manual only.' :
        invalid ? 'Select 1 to 49 recipients before scheduling mail.' :
        original.automatic && !automatic.checked ? 'Saving makes these settings manual only.' : '';
      warning.hidden = !warning.textContent;
      mark(!!dirty);
      save.disabled = !dirty || invalid || [...selected.values()].some(row=>row.unavailable);
    }
    if (automatic) automatic.onchange=changed;
    function list() {
      const match = search.value.trim().toLowerCase();
      saved.replaceChildren(el('strong',selected.size+' selected'));
      for (const row of selected.values()) {
        const name = row.unavailable ? 'Unavailable contact' : row.name;
        const remove = button(name+' ×',()=>{
          selected.delete(row.id);
          list();
        });
        remove.setAttribute('aria-label','Remove '+name);
        saved.append(remove);
      }
      if ([...selected.values()].some(row=>row.unavailable))
        saved.append(el('p','Remove unavailable contacts before saving. Check changed addresses.','error'));
      options.replaceChildren();
      for (const row of data.contacts) {
        if (!(row.name+' '+row.email).toLowerCase().includes(match)) continue;
        const label=el('label',null,'check'), check=el('input');
        check.type='checkbox';
        check.checked=selected.get(row.id)?.email === row.email;
        check.onchange=()=>{
          if (check.checked) selected.set(row.id,row);
          else selected.delete(row.id);
          list();
          [...options.querySelectorAll('input')].find(box=>box.value===row.id)?.focus({preventScroll:true});
        };
        check.value=row.id;
        label.append(check,row.name+' · '+row.email);
        options.append(label);
      }
      if (!options.children.length) options.append(el('p','No matching active school contacts.','hint'));
      changed();
    }
    time.oninput=subject.oninput=changed;
    search.oninput=list;
    form.onsubmit=e=>{
      e.preventDefault();
      if (save.disabled) return;
      const rows = [...selected.values()];
      const recipients = rows.map(({id,email})=>({id,email}));
      const settings = {subject:subject.value,time:time.value,recipients};
      const command = {action:'save',scope,version:original.version,settings};
      if (automatic?.checked && data.deliveryConnected) {
        settings.automatic = true;
        return reviewAutomatic(scope,data.date,{...settings,recipients:rows},()=>submit(command));
      }
      if (scope==='school' && !confirm('Use manual drafts for all dates without their own settings?')) return;
      if (scope==='date' && original.automatic &&
          !confirm('Switch '+data.date+' to manual drafts only? This cannot recall an email already claimed.')) return;
      submit(command);
    };
    list();
  }
  draw();
}

export async function dailyReportPanel(ui,ctx,date,render) {
  const root=el('section',null,'ops-page');
  root.style.cssText='width:100%;min-width:0;overflow-wrap:anywhere';
  root.setAttribute('aria-label','Daily Updates report');
  const status=el('p','Loading Daily Updates…','hint');
  status.setAttribute('role','status');
  const content=el('div');
  root.append(status,content);
  ui.tools.append(root);
  let data, busy=false, tab='Absences';
  const mark=(dirty,check=false)=>{
    if (check && root.hasAttribute('data-report-editing') && !confirm('Discard unsaved report settings?')) return false;
    root.toggleAttribute('data-report-editing',dirty);
    return true;
  };
  async function request(input) {
    if (busy) return;
    busy=true;
    content.inert=true;
    try {
      // This panel can refresh independently of a planner draft. Preserve
      // the main Roster revision and submit only the version reviewed here.
      const result=await ctx.dailyReport({date,...input,
        ...(input.action==='read' ? {} : {revision:data.revision})});
      if (!root.isConnected || result.date!==date) return;
      if (input.action==='prepare') {
        download(result,input.format);
        status.textContent=input.format==='email' ? 'Draft prepared. Open it in your school mail app, review and send.' :
          'Report prepared. Keep the file private.';
        return;
      }
      data=result;
      mark(false);
      status.textContent=input.action==='read' ? '' : 'Report settings saved.';
      draw();
    } catch (e) {
      if (!root.isConnected) return;
      status.textContent=e.message;
      if (!data) status.append(' ',button('Refresh report',()=>render()));
    } finally {
      content.inert=false;
      busy=false;
    }
  }
  function draw() {
    const {snapshot,preview}=data;
    const nav=el('div',null,'ops-actions'), area=el('div');
    for (const label of ['Absences','Relief load','Recipients and report settings','Report preview']) {
      const item=button(label,()=>{
        if (tab===label || !mark(false,true)) return;
        tab=label;
        draw();
      },tab===label ? 'selected' : '');
      if (tab===label) item.setAttribute('aria-current','page');
      nav.append(item);
    }
    nav.append(button('Refresh report',()=>{ if (mark(false,true)) render(); }));
    content.replaceChildren(el('h3','Daily Updates · '+date),el('p',mailStatus(data),'hint'),nav,area);
    if (tab==='Recipients and report settings') return settings(area,data,mark,request);
    if (!snapshot) return area.append(el('p',data.visible ?
      'No original snapshot was stored. Earlier reports cannot be reconstructed here.' :
      'Publish and show the roster before preparing a report.'));
    area.append(el('p','Original visible publication · '+stamp(snapshot.capturedAt)+
      (preview.original!==preview.latest ? ' · A newer release exists. This report retains the original.' : ''),'hint'));
    if (tab==='Absences') {
      area.append(el('p','Published cover only. Private reasons and unconfirmed reports are excluded.','hint'));
      table(area,['Teacher','Absent periods'],snapshot.absences.map(row=>[row.name,periods(row)]));
    } else if (tab==='Relief load') {
      const {covered,open,skipped}=snapshot.health;
      area.append(el('p',covered+' covered · '+open+' open · '+skipped+' no relief'));
      table(area,['Teacher','Relief periods','R charged'],snapshot.relief.map(row=>[row.name,periods(row),row.load]));
      area.append(el('h3','Ad hoc relief'));
      table(area,['Teacher','Employment'],snapshot.relief.filter(row=>row.adhoc).map(row=>[row.name,'Daily ad hoc']));
    } else {
      const text=el('pre',preview.text);
      text.style.whiteSpace='pre-wrap';
      const addresses=preview.recipients.map(p=>p.unavailable ? 'Unavailable contact' : p.name+' <'+p.email+'>');
      area.append(el('strong',preview.subject),el('p','Bcc · '+(addresses.join(', ') || 'No recipients')),text,
        el('p',data.delivery || data.settings.automatic ?
          'A draft does not stop the relay. Check the school sending mailbox before sending manually.' :
          'Review the draft in your school mailbox before sending.','hint'));
      const prepare=format=>request({action:'prepare',format,reviewed:preview});
      const draft=button('Download email draft (.eml)',()=>prepare('email'),'primary');
      const report=button('Download report (.txt)',()=>prepare('text'));
      draft.disabled=!data.canPrepare || !addresses.length || preview.recipients.some(p=>p.unavailable);
      report.disabled=!data.canPrepare;
      if (!data.canPrepare) area.append(el('p','Downloads start on the report date in Singapore.'));
      else if (draft.disabled) area.append(el('p','Save active recipients before preparing an email.'));
      area.append(report,draft,el('h3','Recent activity'));
      table(area,['Time (SGT)','Action','Recipients'],data.history.map(row=>[stamp(row.at),row.action,row.people]));
    }
  }
  await request({action:'read'});
}
