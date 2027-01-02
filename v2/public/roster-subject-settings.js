import {button,el} from './ui.js';
import {defaultSubjectFamilies,subjectRules} from './roster-subjects.js';

const normal=value=>value.normalize('NFKC').toLowerCase().trim();
const openKey='gsis-roster-group-exceptions-open';

function field(parent,title,input) {
  const label=el('label',title);
  label.append(input);
  parent.append(label);
  return input;
}
function choose(parent,title,options,value,change) {
  const select=field(parent,title,el('select'));
  for (const [id,name] of options) select.add(new Option(name,id));
  select.value=value;
  select.onchange=()=>change(select.value);
  return select;
}

// Work on the settings dialog's private policy. Do not change the stored
// catalogue when the user simply looks at the latest publication.
export function subjectSettings(policy,source,readonly) {
  const root=el('div',null,'roster-subject-settings');
  const list=el('div'), message=el('p'), details=el('details');
  const summary=el('summary'), status=el('p'), groups=el('div');
  const search=el('input'), links=el('div',null,'roster-row');
  const filters=el('div',null,'roster-row');
  const exceptions=el('input');
  exceptions.type='checkbox';
  search.type='search';
  search.placeholder='Group name or subject';
  field(filters,'Find a teaching group',search);
  const only=el('label',null,'roster-check');
  only.append(exceptions,'Exceptions only');
  filters.append(only);
  const families=policy.subjectFamilies || defaultSubjectFamilies();
  const rules=new Map((policy.teachingGroupOverrides || []).map(r=>[r.groupId,r]));
  const changed=()=>source && (policy.teachingGroupEdition!==source.edition ||
    JSON.stringify(policy.teachingGroups)!==JSON.stringify(source.groups));
  const use=button('Use published teaching groups',()=>{
    policy.teachingGroups=structuredClone(source.groups);
    policy.teachingGroupEdition=source.edition;
    renderGroups();
  });
  const notice=el('p',null,'error');
  notice.setAttribute('role','alert');
  const count=el('p');
  count.setAttribute('role','status');
  const draws=new Map();
  function renderGroups() {
    const stale=changed();
    const stored=policy.teachingGroups || [];
    const current=stale && !policy.teachingGroups ? source.groups : stored;
    const known=new Set(current.map(g=>g.id));
    const missing=[...rules.keys()].filter(id=>!known.has(id)).map(id=>({id,name:'Missing group · '+id,subject:''}));
    summary.textContent='Teaching group exceptions · '+rules.size+' exceptions · '+current.length+' groups';
    status.textContent=stale ?
      (policy.teachingGroups ? 'Deploy has changed. The saved groups below remain in use.' :
        'Preview of published groups. Use them to resolve MTL, HMTL and FMTL and to edit exceptions.') :
      policy.teachingGroups ? 'Saved source · '+policy.teachingGroupEdition+'. Check changes before saving.' :
        'No published teaching groups available. Subject families still apply.';
    if (!source && policy.teachingGroups) status.textContent+=' The latest publication is unavailable.';
    use.hidden=readonly || !stale;
    const q=normal(search.value);
    const rows=[...missing,...current].filter(g=>(!exceptions.checked || rules.has(g.id)) &&
      normal(g.name+' '+g.subject).includes(q));
    count.textContent=rows.length+' of '+(current.length+missing.length)+' shown';
    groups.replaceChildren();
    draws.clear();
    let resolve;
    try {
      resolve=subjectRules({...policy,subjectFamilies:families,teachingGroups:current});
      notice.textContent='';
    } catch(error) { notice.textContent=error.message; }
    if (!details.open) return;
    for(const g of rows) {
      const row=el('section',null,'roster-subject-row');
      const rule=rules.get(g.id);
      const title=el('div');
      title.append(el('strong',g.name),el('small',g.subject || 'Subject unavailable'));
      row.append(title);
      const outcome=el('span');
      const update=(key,value)=>{
        const next={...rules.get(g.id),groupId:g.id};
        if (value===undefined) delete next[key];
        else next[key]=value;
        if (next.familyId===undefined && next.reliefRequired===undefined) rules.delete(g.id);
        else rules.set(g.id,next);
        policy.teachingGroupOverrides=[...rules.values()];
        renderGroups();
        refreshRemoval();
        draws.get(g.id)?.[key]?.focus({preventScroll:true});
      };
      if (g.subject && !stale && source) {
        const family=choose(row,'Family for '+g.name,[['','Inherit from Deploy'],...families.map(f=>[f.id,f.name || 'New family'])],
          rule?.familyId || '',v=>update('familyId',v || undefined));
        const required=choose(row,'Relief for '+g.name,[['','Inherit family rule'],['yes','Relief required'],['no','No relief required']],
          rule?.reliefRequired===undefined ? '' : rule.reliefRequired ? 'yes' : 'no',
          v=>update('reliefRequired',v==='' ? undefined : v==='yes'));
        family.disabled=required.disabled=readonly;
        draws.set(g.id,{familyId:family,reliefRequired:required});
      } else if (rule && !readonly) {
        row.append(button('Remove exception',()=>{
          rules.delete(g.id);
          policy.teachingGroupOverrides=[...rules.values()];
          renderGroups();
          refreshRemoval();
        }));
      }
      const decision=g.subject && resolve?.({subject:g.subject,groupId:g.id});
      outcome.textContent=decision ?
        [decision.familyName,decision.reliefRequired?'Relief required':'No relief required'].filter(Boolean).join(' · ') :
        'Review group and subject';
      row.append(outcome);
      groups.append(row);
    }
  }
  const removals=new Map();
  function refreshRemoval() {
    const linked=new Set([...rules.values()].map(r=>r.familyId));
    for (const [id,remove] of removals) {
      remove.disabled=readonly || linked.has(id);
      remove.title=linked.has(id) ? 'Clear this family from teaching group exceptions first.' : '';
    }
  }
  function renderFamilies() {
    list.replaceChildren();
    removals.clear();
    for (const f of families) {
      const row=el('fieldset',null,'roster-subject-row');
      const legend=el('legend',f.name || 'New subject family');
      row.append(legend);
      const name=field(row,'Family name',el('input'));
      const codes=field(row,'Subject codes',el('input'));
      name.maxLength=80;
      name.value=f.name;
      codes.value=f.subjects.join(', ');
      codes.placeholder='CL, HCL, FCL';
      name.disabled=codes.disabled=readonly;
      function change() {
        policy.subjectFamilies=families;
        f.name=name.value.trim();
        f.subjects=codes.value.split(',').map(s=>s.normalize('NFKC').trim().toUpperCase()).filter(Boolean);
        legend.textContent=f.name || 'New subject family';
        renderGroups();
      }
      name.oninput=codes.oninput=change;
      const select=choose(row,'Default relief',[['yes','Relief required'],['no','No relief required']],
        f.reliefRequired?'yes':'no',v=>{f.reliefRequired=v==='yes';change();});
      select.disabled=readonly;
      const remove=button('Remove family',()=>{
        families.splice(families.indexOf(f),1);
        policy.subjectFamilies=families;
        renderFamilies();
        renderGroups();
      });
      removals.set(f.id,remove);
      row.append(remove);
      list.append(row);
    }
    refreshRemoval();
  }
  const add=button('Add subject family',()=>{
    families.push({id:'family-'+crypto.randomUUID(),name:'',subjects:[],reliefRequired:true});
    policy.subjectFamilies=families;
    renderFamilies();
    renderGroups();
    list.lastElementChild.querySelector('input').focus();
  });
  add.disabled=readonly;
  message.textContent='Use commas between subject codes. A family also counts for Same teaching subject. No relief required keeps a lesson available for manual cover.';
  links.append(use);
  details.open=rules.size>0;
  try {
    const remembered=sessionStorage.getItem(openKey);
    if (remembered!==null) details.open=remembered==='1';
  } catch {}
  details.ontoggle=()=>{renderGroups();try{ sessionStorage.setItem(openKey,details.open?'1':'0'); } catch {}};
  search.oninput=exceptions.onchange=renderGroups;
  details.append(summary,status,links,filters,count,groups);
  root.append(message,list,add,notice,details);
  renderFamilies();
  renderGroups();
  return root;
}
