import {button,el,modal} from './ui.js';

export function noticeGroups(rows,demands,staff,by) {
  const names=new Map(staff.map(p=>[p.id,p.name]));
  const members=new Map(demands.map(d=>[d.id,d]));
  const people=new Map(),open=[],skipped=[],supervision=[],unlinked=[];
  for (const row of rows) {
    if (by==='relief' && !row.coverStaffId) {
      (row.origin==='No relief'?skipped:open).push(row);
      continue;
    }
    const demand=members.get(row.id);
    if (by==='absent' && !demand?.absentStaffIds?.length) {
      (demand?.recessGroup ? supervision : unlinked).push(row);
      continue;
    }
    const ids=by==='absent'?demand.absentStaffIds:[row.coverStaffId];
    for (const id of new Set(ids)) {
      if (!people.has(id)) people.set(id,{name:names.get(id) || 'Unknown teacher',rows:[]});
      people.get(id).rows.push(row);
    }
  }
  const groups=[...people.values()].sort((a,b)=>a.name.localeCompare(b.name,'en',{numeric:true}));
  if (supervision.length) groups.push({name:'Recess supervision',rows:supervision});
  if (unlinked.length) groups.push({name:'No linked absence',rows:unlinked});
  if (open.length) groups.push({name:'Unfilled',rows:open});
  if (skipped.length) groups.push({name:'No relief',rows:skipped});
  for (const group of groups) group.rows.sort((a,b)=>a.period-b.period);
  return groups;
}

export function groupReview(tools,day,rows,demands) {
  if (!rows.length) return;
  tools.append(button('Review by teacher',()=>{
    const d=modal('Daily Notify by teacher',true);
    const choices=el('div',null,'toolbar'), search=el('input'), host=el('div',null,'notify-groups');
    const count=el('span');
    count.setAttribute('role','status');
    search.type='search';
    search.placeholder='Find a teacher or class';
    search.setAttribute('aria-label',search.placeholder);
    let by='relief';
    for (const [key,title] of [['relief','By relief teacher'],['absent','By absent teacher']]) {
      const tab=button(title,()=>{by=key;draw();});
      tab.dataset.group=key;
      choices.append(tab);
    }
    function draw() {
      for (const tab of choices.children) tab.setAttribute('aria-pressed',String(tab.dataset.group===by));
      const q=search.value.trim().toLowerCase();
      const groups=noticeGroups(rows,demands,day.staff,by);
      host.replaceChildren();
      for (const group of groups) {
        const match=group.name.toLowerCase().includes(q);
        const found=group.rows.filter(r=>match || [r.className,r.cover,r.absent].some(v=>v?.toLowerCase().includes(q)));
        if (!found.length) continue;
        const block=el('article');
        block.append(el('h3',group.name));
        for (const row of found) {
          const line=el('div'), title=['P'+row.period,row.className,row.subject,row.venue].filter(Boolean).join(' · ');
          const who=by==='absent' ? row.cover : row.absent;
          const status=row.charge===0?'Combined · 0 R':row.origin;
          line.append(el('strong',title),el('span',[who,status].filter(Boolean).join(' · '),
            ['Unfilled','Manual blank'].includes(row.origin)?'ops-warning-text':''));
          block.append(line);
        }
        host.append(block);
      }
      count.textContent=host.childElementCount ? host.childElementCount+' of '+groups.length+' groups' : 'No matches';
    }
    d.add(el('p',day.date+' · Working timetable only. This review does not publish changes or select recipients.'),
      choices,search,count,host);
    search.oninput=draw;
    draw();
    d.show();
  }));
}
