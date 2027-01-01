import {button,el} from './ui.js';
import {pick} from './suite-calendar-ui.js';
import {periods} from './roster-periods.js';
import {planTime} from './stapler-times.js';
import {plannerClassMap,resolvedClassNames} from './roster-membership.js';
import {describeCards} from './stapler-comparison.js';

// The server compares private membership. Only planning aliases, display
// names and a change indicator belong on this screen.
export function revisionTeachers(staff,setup) {
  const links=new Set(setup.changedLinks);
  const previous=new Map(staff.map(p=>[p.id,p]));
  const target=new Map(setup.staff.map(p=>[p.id,p]));
  const label=p=>p.name+(p.guest?' (planning only)':'');
  const changes=[];
  for (const id of new Set([...previous.keys(),...target.keys()])) {
    const a=previous.get(id),b=target.get(id);
    if (!a) changes.push('Added · '+label(b));
    else if (!b) changes.push('Removed · '+label(a));
    else if (links.has(id) || label(a)!==label(b))
      changes.push(label(a)+' → '+label(b)+(links.has(id)?' · Teacher link changed':''));
  }
  const names=new Map(staff.map(p=>[p.id,label(p)]));
  const restored=new Map(setup.staff.map(p=>[p.id,label(p)+(links.has(p.id)?' · Teacher link changed':'')]));
  return {changes,names,restored};
}

export function revisionRows(cards,setup,axis) {
  const staff=new Map(setup.staff.map(p=>[p.id,p.name]));
  const labels=plannerClassMap(cards,[...(setup.customClasses || []),...(setup.emptyClasses || [])]);
  const rows=new Map();
  const teachers=axis==='Teachers';
  const grid=teachers || axis==='Classes';
  if (grid) {
    for (const key of (teachers ? staff.keys() : labels.values()))
      rows.set(key,{label:teachers?staff.get(key):key,cells:new Map()});
  }
  const describe=describeCards(cards,staff);
  for (const card of cards) {
    if (!grid) {
      if (axis==='Card Pit' ? card.pit : card.mat)
        rows.set(card.id,{label:describe(card)});
      continue;
    }
    if (card.pit) continue;
    const keys=teachers?card.teachers:resolvedClassNames(card,labels);
    const text=describe(card);
    for (const key of keys) {
      const row=rows.get(key);
      if (!row) continue;
      for (const p of periods(card.periods)) {
        if (!row.cells.has(p)) row.cells.set(p,[]);
        row.cells.get(p).push(text);
      }
    }
  }
  return [...rows.values()];
}

// A read only projection. Keep editing handlers and live presence out of
// archived revisions. Do not guess the bell times on an older plan.
export function revisionBrowser(host,cards,setup,table) {
  const details=el('details',null,'stapler-revision');
  const axes=['Teachers','Classes','Card Pit','Suspension mats'];
  const counts=[setup.staff.length,plannerClassMap(cards,[...(setup.customClasses || []),
    ...(setup.emptyClasses || [])]).size,cards.filter(c=>c.pit).length,cards.filter(c=>c.mat).length];
  const totals=axes.map((name,i)=>name+' · '+counts[i]).join('   /   ');
  details.append(el('summary','Inspect saved grids and cards'));
  host.append(el('p',totals),details);
  details.ontoggle=()=>{
    if (!details.open) return;
    details.ontoggle=null;
    const tools=el('div',null,'ops-toolbar'), results=el('div');
    const axis=pick('Saved view',['All',...axes],'All',()=>{search.value='';filter();});
    const search=el('input');
    search.type='search';
    search.placeholder='Find a name or lesson';
    search.setAttribute('aria-label','Find in saved revision');
    // A search in a preview must never submit an enclosing restore form.
    search.onkeydown=e=>{if (e.key==='Enter') e.preventDefault();};
    tools.append(axis,search);
    details.append(tools,results);
    const size=10;
    let last=(setup.starts?.length || 17)-1;
    const views=axes.map(name=>{
      const rows=revisionRows(cards,setup,name);
      for (const row of rows) {
        row.search=[row.label,...(row.cells?.values() || [])].flat().join(' ').normalize('NFKC').toLowerCase();
        if (row.cells) for (const p of row.cells.keys()) last=Math.max(p,last);
      }
      const section=el('section',null,'saved-axis');
      const heading=el('div',null,'ops-toolbar'), grid=el('div'), count=el('span');
      count.setAttribute('role','status');
      let offset=0,matching;
      const back=button('Previous rows',()=>{offset-=size;draw();});
      const next=button('Next rows',()=>{offset+=size;draw();});
      heading.append(el('h4',name),count,back,next);
      section.append(heading,grid);
      results.append(section);
      function draw() {
        back.hidden=next.hidden=matching.length<=size;
        back.disabled=!offset;
        next.disabled=offset+size>=matching.length;
        count.textContent=matching.length ? (offset+1)+' to '+Math.min(offset+size,matching.length)+' of '+matching.length : 'No matching rows';
        grid.replaceChildren();
        if (!matching.length) return;
        const headers=[name];
        if (matching[0].cells) for (let p=0;p<=last;p++) {
          const time=setup.starts?.[p] ? planTime(p,setup.starts,setup.ends).join(' to ') : '';
          headers.push('P'+p+(time?' · '+time:''));
        }
        const body=table(grid,headers,'Saved '+name);
        for (const {label,cells} of matching.slice(offset,offset+size)) {
          const row=body.insertRow(),title=el('th',label);
          title.scope='row';
          row.append(title);
          if (cells) for (let p=0;p<=last;p++) {
            const cell=row.insertCell();
            for (const item of cells.get(p) || []) cell.append(el('div',item));
          }
        }
      }
      return term=>{
        section.hidden=axis.value!=='All' && axis.value!==name;
        if (section.hidden) return;
        offset=0;
        matching=rows.filter(r=>r.search.includes(term));
        draw();
      };
    });
    function filter() {
      const term=search.value.normalize('NFKC').trim().toLowerCase();
      views.forEach(show=>show(term));
    }
    search.oninput=filter;
    filter();
  };
}
