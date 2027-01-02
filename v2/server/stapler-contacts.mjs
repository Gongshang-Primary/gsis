import { Problem, uuid } from './classes.mjs';
import { contactsVersion } from './contacts-source.mjs';
import { kindergarten, phone, counts, staffKey } from './stapler-staff.mjs';

// Contacts supplies an identity for planning. It never supplies a Deploy
// appointment, regular relief status, R balance or ad hoc activation.
export function contactDirectory(sql,day,{includeDeploy=false}={}) {
  const source=contactsVersion(sql);
  const [pub]=sql.exec('SELECT rowid AS edition,data FROM publications ORDER BY rowid DESC LIMIT 1');
  const edition=pub?.edition??null;
  const plan=pub?JSON.parse(pub.data):{};
  const profiles=new Map([...sql.exec('SELECT staff,data FROM contact_profiles')].map(r=>[r.staff,JSON.parse(r.data)]));
  const published=plan.teachers||[];
  const represented=new Set(published.map(t=>t.staffId));
  const directory=published.map(t=>{
    const profile=profiles.get(t.staffId);
    const status=profile?.contactsOverride?.edition===edition ? profile.contactsOverride.status : t.status;
    return {id:t.staffId,name:t.ttbName,teacher:t,status};
  });
  for (const [id,p] of profiles) {
    if (represented.has(id) || !p.directoryName || !uuid(p.directoryId)) continue;
    directory.push({id,name:p.directoryName,status:p.directoryStatus||'Active',teacher:{}});
  }
  const names=counts(directory.map(p=>staffKey(p.name)));
  const identities=counts(directory.map(p=>p.id));
  const numbers=counts([...profiles.values()].map(p=>phone(p.mobile)));
  const emails=counts([...profiles.values()].map(p=>staffKey(p.email)));
  const dated=new Map((day?.staff||[]).map(p=>[p.id,p]));
  const inUse=new Map((day?.staff||[]).map(p=>[staffKey(p.name),p.id]));
  const rows=[];
  for (const {id,name,teacher,status} of directory) {
    const key=staffKey(name),profile=profiles.get(id);
    if (!uuid(id) || identities.get(id)!==1 || names.get(key)!==1 || !key ||
        !(includeDeploy && status==='Deploy' || ['Active','Inactive'].includes(status)) || typeof name!=='string' || name.trim().length>120 ||
        /[\x00-\x1f\x7f@]|(?:\d[ .-]*){8}/.test(name) || kindergarten(plan,teacher,profile) ||
        numbers.get(phone(profile?.mobile))>1 || emails.get(staffKey(profile?.email))>1 ||
        (dated.has(id) && !dated.get(id).contactSupport) || (inUse.has(key) && inUse.get(key)!==id)) continue;
    rows.push({id,name:name.trim(),status});
  }
  return {source,edition,rows,byId:new Map(rows.map(r=>[r.id,r]))};
}

export function contactChoices(directory,plan) {
  const ids=new Set(plan.members.map(m=>m.id));
  const names=new Set(plan.staff.filter(p=>!p.guest).map(p=>staffKey(p.name)));
  const people=directory.rows.filter(p=>!ids.has(p.id) && !names.has(staffKey(p.name)))
    .map(({name,status})=>({name,status})).sort((a,b)=>a.name.localeCompare(b.name,'en',{numeric:true}));
  return {source:directory.source,edition:directory.edition,people};
}

export function resolveContact(directory,body) {
  const {source,edition,rows}=directory;
  const choice=rows.find(r=>r.name===body.teacher);
  if (!choice || body.link!==true || body.edition!==edition ||
      body.contact?.epoch!==source.epoch || body.contact.revision!==source.revision)
    throw new Problem('Refresh the plan and choose the current Contacts entry again.',409);
  return choice;
}

export function supportReview(sql,day,plan,operational) {
  const support=new Map((plan.members||[]).filter(m=>m.contactSupport).map(m=>[m.alias,m.id]));
  const assignments=new Map();
  if (!support.size) return [];
  const labels=new Map(plan.staff.map(p=>[p.id,p.name]));
  let directory;
  for (const row of plan.lessons) {
    if (!operational(row)) continue;
    for (const alias of [...row.teachers,...(row.coverFor||[])]) {
      if (!support.has(alias)) continue;
      const name=labels.get(alias);
      if (row.className?.trim() || row.groupOnly || row.coverFor || row.coverRefs)
        throw new Problem(name+' · Contacts support is only for duties without a class, teaching group or relief cover.',409);
      directory??=contactDirectory(sql,day);
      const person=directory.byId.get(support.get(alias));
      if (!person || person.status!=='Active' || staffKey(person.name)!==staffKey(name))
        throw new Problem(name+' · Verify an active Contacts link or move these duties to the Pit before applying.',409);
      const duties=assignments.get(alias) || {name,duties:[]};
      duties.duties.push({subject:row.subject,periods:row.periods});
      assignments.set(alias,duties);
    }
  }
  return [...assignments.values()];
}
