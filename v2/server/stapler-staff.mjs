// Published Deploy links have separate eligibility checks from Contacts support.
import {Problem} from './classes.mjs';
import {groupIds,ids} from '../public/teacher-policy.js';
import {openingCap,quotaInputs,rosterGroup} from '../public/roster-quota.js';

export const staffKey=value=>String(value || '').normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ');
const mk=value=>String(value||'').split(/[;,\n]/).some(item=>
  /^mke?\b/.test(staffKey(item).replace(/^(?:acting|ag)\.?\s+/,'')));
const mkItem=item=>[item.level,item.name,item.short].some(mk);
export function kindergarten(plan,t,profile) {
  const groups=groupIds(t,plan), appointments=ids(t.appointmentId);
  return !!(profile?.directoryMk || t.mk) ||
    [profile?.directoryRole,profile?.directoryEmployment,profile?.directoryEoLevel,t.role,t.employment,t.eoApptLevel,t.appointmentLevel].some(mk) ||
    (plan.groups || []).some(g=>groups.has(g.id) && mkItem(g)) ||
    (plan.appointments || []).some(a=>appointments.includes(a.id) && mkItem(a));
}

// Keep the private comparison here. A shared number requires review.
// It never establishes a match. A planning teacher may have no mobile.
export function phone(value) {
  const number=String(value || '').replace(/[\s()+.\-]/g,'').replace(/^0065|^65(?=\d{8}$)/,'');
  return /^[89]\d{7}$/.test(number) ? number : '';
}
export function counts(values) {
  const result=new Map();
  for (const key of values) if (key) result.set(key,1+(result.get(key) || 0));
  return result;
}
const exists=(sql,name)=>[...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",name)].length>0;

// Resolve once per transaction. An unchanged dated timetable does not
// need directory access, including during a Contacts outage.
export function staffDirectory(sql,day) {
  let current;
  return ()=>{
    try {
      if (current===undefined) current=published(sql,day);
      return current;
    } catch { throw new Problem('Staff verification is unavailable. Refresh before applying.',503); }
  };
}
// Published labels are suggestions only. Never include staff, responsible
// officers, source IDs or other publication details in the planner.
function catalogueLabels(entries) {
  const names=new Set();
  for (const row of Array.isArray(entries)?entries:[]) {
    for (const text of [row?.name,row?.short]) {
      if (typeof text!=='string' || !text.trim() || text.length>120 ||
          /[\x00-\x1f\x7f@]|(?:\d[ .-]*){8}/.test(text)) continue;
      names.add(text.trim());
      if (names.size===1000) return [...names];
    }
  }
  return [...names];
}

function published(sql,day) {
  if (!exists(sql,'publications')) return null;
  const [record]=sql.exec('SELECT rowid AS edition,data FROM publications ORDER BY rowid DESC LIMIT 1');
  if (!record) return null;
  const {edition}=record, plan=JSON.parse(record.data);
  const profiles=new Map();
  if (exists(sql,'contact_profiles')) {
    for (const row of sql.exec(`SELECT staff,
      json_extract(data,'$.mobile') AS mobile,
      json_extract(data,'$.contactsOverride.edition') AS edition,
      json_extract(data,'$.contactsOverride.status') AS status,
      json_extract(data,'$.directoryMk') AS directoryMk,
      json_extract(data,'$.directoryRole') AS directoryRole,
      json_extract(data,'$.directoryEoLevel') AS directoryEoLevel,
      json_extract(data,'$.directoryEmployment') AS directoryEmployment
      FROM contact_profiles`)) profiles.set(row.staff,{...row,mobile:phone(row.mobile)});
  }
  const numbers=counts([...profiles.values()].map(p=>p.mobile));
  const teachers=plan.teachers || [];
  const names=counts(teachers.map(t=>staffKey(t.ttbName)));
  const identities=counts(teachers.map(t=>t.staffId || t.id));
  const localIds=counts(teachers.map(t=>t.id));
  const dated=day?.staff || [];
  const dayNames=new Map(dated.map(p=>[staffKey(p.name),p.id]));
  const daily=new Set(dated.filter(p=>p.group==='Daily ad hoc').map(p=>p.id));
  const eligible=new Set();
  for (const t of teachers) {
    const key=t.staffId, profile=profiles.get(key), label=staffKey(t.ttbName);
    if (typeof key!=='string' || typeof t.ttbName!=='string' || localIds.get(t.id)!==1) continue;
    if (t.status!=='Deploy' || identities.get(key)!==1 || names.get(label)!==1 ||
        !/^[a-zA-Z0-9_-]{1,54}$/.test(key) || t.ttbName.trim().length>120 || /[\x00-\x1f\x7f]/.test(t.ttbName) ||
        kindergarten(plan,t,profile) || numbers.get(profile?.mobile)>1 ||
        (profile?.edition===edition && profile.status==='Inactive')) continue;
    // A standalone plan can start empty on an already staffed date.
    if (daily.has(key) || (dayNames.has(label) && dayNames.get(label)!==key)) continue;
    eligible.add(key);
  }
  const rows=quotaInputs(plan).staff.filter(r=>eligible.has(r.id)).map(r=>({
    id:r.id,name:r.name.trim(),group:rosterGroup(r),...openingCap(r),fromDeploy:true,
  }));
  return {edition,rows,byId:new Map(rows.map(row=>[row.id,row])),
    lessonCatalogue:()=>({subjects:catalogueLabels(plan.subjects),venues:catalogueLabels(plan.venues)})};
}

export function staffChoices(directory,plan) {
  const linked=new Set(plan.members.map(p=>p.id));
  const taken=new Set(plan.staff.filter(p=>!p.guest).map(p=>staffKey(p.name)));
  const names=(directory?.rows || []).filter(p=>!linked.has(p.id) && !taken.has(staffKey(p.name)))
    .map(p=>p.name).sort((a,b)=>a.localeCompare(b));
  return {edition:directory?.edition ?? null,names};
}

// Older versions did not distinguish Deploy links. Only a changed alias
// binding proves an addition. Leave the original snapshot untouched.
export function reviewedMembers(members,initial) {
  if (!initial?.members) return members;
  const original=new Map(initial.members.map(m=>[m.alias,m.id]));
  return members.map(m=>m.guest || m.contactSupport || m.fromDeploy || original.get(m.alias)===m.id ?
    m : {...m,fromDeploy:true});
}

// A timetable already assigned to this date keeps its frozen links. New
// Deploy links must still qualify even when that ID is already on the date.
export function staffIssue(plan,day,lookup,operational) {
  const present=new Map(day.staff.map(p=>[p.id,p]));
  const needed=new Set(plan.lessons.filter(operational).flatMap(row=>row.teachers.concat(row.coverFor || [])));
  const labels=new Map(plan.staff.map(p=>[p.id,p.name]));
  for (const member of plan.members || []) {
    if (member.guest || member.contactSupport || !needed.has(member.alias)) continue;
    const name=labels.get(member.alias), current=present.get(member.id);
    if (current?.group==='Daily ad hoc') return name+' is now marked daily ad hoc. Review the staff list.';
    if (!member.fromDeploy && current) continue;
    const directory=lookup();
    if (!member.fromDeploy && !directory) continue;
    const target=directory?.byId.get(member.id);
    if (!target || (member.fromDeploy && staffKey(target.name)!==staffKey(name)))
      return name+' · This Deploy link is no longer eligible or unique. Check the published teacher or reassign the lessons before applying.';
  }
  return '';
}
