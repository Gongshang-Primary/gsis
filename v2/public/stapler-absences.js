import {button,el} from './ui.js';

// This layer lives only for the open date. It never enters the editable rows,
// undo history, tab recovery, downloads or the revision used to apply a plan.
export function absenceLayer(date,host,live,request,reload,update) {
  const panel=el('div',null,'toolbar'), status=el('span'), refresh=button('Refresh absences',check);
  const details=el('details');
  status.setAttribute('role','status');
  panel.append(status,refresh,details);
  let version, names, revision=-1, checked=-1, current, ticket=0, loading=false;
  const slots=new Set();
  function receive(data) {
    current=null;
    slots.clear();
    if (data?.date!==date || data.version!==version || !Number.isSafeInteger(data.revision) ||
        data.revision<revision || !Array.isArray(data.records) || typeof data.checkedAt!=='string') return;
    const when=Date.parse(data.checkedAt);
    if (!Number.isFinite(when) || (revision===data.revision && when<checked)) return;
    for (const row of data.records) {
      if (!names.has(row?.staffId) || !Array.isArray(row.periods) || !row.periods.length ||
          row.periods.some(p=>!Number.isInteger(p) || p<0 || p>16)) return;
    }
    for (const row of data.records) for (const p of row.periods) slots.add(row.staffId+':'+p);
    current=data.records;
    revision=data.revision;
    checked=when;
  }
  function mark(cell) {
    cell.querySelector('[data-absence-marker]')?.remove();
    cell.removeAttribute('aria-description');
    if (!slots.has(cell.dataset.absenceSlot)) return;
    const marker=el('strong','Reported absent','ops-warning-text');
    marker.dataset.absenceMarker='';
    marker.style.pointerEvents='none';
    marker.style.display='block';
    cell.setAttribute('aria-description',marker.textContent);
    cell.prepend(marker);
  }
  function render() {
    refresh.disabled=loading;
    refresh.textContent=current || loading ? 'Refresh absences' : 'Retry absences';
    status.className=current || loading ? 'hint' : 'ops-warning-text';
    status.textContent=loading ? 'Checking absences…' : !current ? 'Absences not verified.' :
      'Absences checked '+new Date(checked).toLocaleTimeString('en-SG',{timeZone:'Asia/Singapore'})+' SGT · Revision '+revision;
    details.hidden=!current?.length;
    details.replaceChildren();
    if (current?.length) {
      const list=el('ul');
      list.style.maxHeight='min(12rem,30dvh)';
      list.style.overflowY='auto';
      for (const row of current)
        list.append(el('li',names.get(row.staffId)+' · '+row.periods.map(p=>'P'+p).join(', ')));
      details.append(el('summary','Reported periods ('+current.length+')'),list);
    } else if (current) status.append(' · No matched periods');
    for (const cell of host.querySelectorAll('[data-absence-slot]')) mark(cell);
    update?.();
  }
  async function check() {
    if (!live() || !names || loading) return;
    // Before the first save the server makes fresh aliases on every read.
    if (version===undefined) return reload();
    const attempt=++ticket;
    loading=true;
    render();
    const applicable=()=>live() && attempt===ticket;
    try {
      const data=await request({action:'absences',date,version});
      if (applicable()) receive(data);
    } catch(error) {
      if (!applicable()) return;
      receive(null);
      if (error.status===401 || error.status===403) {
        render();
        return reload();
      }
    } finally {
      if (applicable()) { loading=false; render(); }
    }
  }
  return {
    panel,
    snapshot:()=>current && {date,version,records:current,revision,checkedAt:new Date(checked).toISOString()},
    cell(cell,id,period) {
      if (!names) return;
      cell.dataset.absenceSlot=id+':'+period;
      mark(cell);
    },
    accept(plan) {
      ticket++;
      loading=false;
      names=plan?.canApply ? new Map(plan.staff.map(s=>[s.id,s.name])) : null;
      version=plan?.version;
      if (names) revision=Math.max(revision,plan.revision);
      receive(names ? plan.currentAbsences : null);
      if (!plan?.initialised) version=undefined;
      render();
    },
  };
}
