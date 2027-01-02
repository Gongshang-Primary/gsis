import { similar,staffName } from '../public/staff-similarity.js';
import { Problem, uuid } from './classes.mjs';
import { createContact } from './contact-create.mjs';
import { contactDirectory } from './stapler-contacts.mjs';
import { phone, staffKey } from './stapler-staff.mjs';

const label=(raw,limit)=>{
  const value=typeof raw==='string' ? raw.normalize('NFKC').trim() : '';
  if (!value || value.length>limit || !/\p{L}/u.test(value) ||
      /[\p{C}@<>]|(?:\d[\s().+-]*){8}|\bmke?\b/iu.test(value))
    throw new Problem('Enter a valid name and employment modifier. Exclude MK staff and personal details.');
  return value;
};
// Resolve a retry only against the same actor, dated edit and live profile.
// The same request can never be repurposed to add a person to another date.
export function provisionalContact(sql,body,actor,day,now) {
  const input=body.provisional;
  const guest=body.guestAlias;
  if (!uuid(input?.requestId) || !Number.isSafeInteger(body.version) ||
      body.classEdit!==undefined || body.teacher!==undefined || input.guestAlias!==undefined ||
      (guest!==undefined && !(typeof guest==='string' && (uuid(guest) || (guest.startsWith('guest_') && uuid(guest.slice(6)))))) ||
      body.link!==undefined || !body.contact)
    throw new Problem('Open Create inactive teacher again.');
  const {requestId,confirmDistinct}=input;
  const basic=label(input.name,80);
  const modifier=label(input.modifier===undefined ? 'SRE' : input.modifier,32);
  const name=staffName(basic,modifier);
  const mobile=typeof input.mobile==='string' && input.mobile.length<=40 &&
    /^(?:(?:\+?65|0065)[ .-]*)?\(?[89][\d ().-]+$/.test(input.mobile.trim()) && phone(input.mobile);
  if (!mobile) throw new Problem('Enter an eight digit Singapore mobile number starting with 8 or 9.');
  // Keep prior add-only receipts valid. A conversion can only replay
  // against the same dated guest, even if the response was lost.
  const action='stapler-contact:'+body.date+':'+body.version+(guest===undefined?'':':guest:'+guest);
  const [receipt]=sql.exec('SELECT actor,action,affected FROM contact_receipts WHERE id=?',requestId);
  if (receipt) {
    if (receipt.actor===actor && receipt.action===action) {
      const [id]=JSON.parse(receipt.affected);
      const [row]=sql.exec('SELECT data FROM contact_profiles WHERE staff=?',id);
      const profile=row && JSON.parse(row.data);
      if (profile?.directoryBasicName===basic && profile.mobile===mobile && profile.directoryEmployment===modifier)
        return {recorded:true};
    }
    throw new Problem('This request has already been used. Refresh the plan and check Contacts.',409);
  }
  const {source,edition}=contactDirectory(sql,day);
  if (body.edition!==edition || body.contact.epoch!==source.epoch || body.contact.revision!==source.revision)
    throw new Problem('Refresh the plan and check Contacts again.',409);
  // Review every identity, even people excluded from the ordinary picker.
  const names=new Set();
  const [pub]=sql.exec('SELECT data FROM publications ORDER BY rowid DESC LIMIT 1');
  for (const t of (pub ? JSON.parse(pub.data).teachers : [])||[]) {
    names.add(t.ttbName);
    names.add(t.basicName);
  }
  for (const row of sql.exec('SELECT data FROM contact_profiles')) {
    const p=JSON.parse(row.data);
    if (phone(p.mobile)===mobile)
      throw new Problem('This mobile is already in Contacts. Ask an administrator to check the existing record.');
    names.add(p.directoryName);
    names.add(p.directoryBasicName);
    names.add(p.statutoryName);
    names.add(p.preferredName);
  }
  const key=staffKey(name),base=staffKey(basic);
  let review=false;
  for (const existing of names) {
    if (!existing) continue;
    if ([base,key].includes(staffKey(existing)))
      throw new Problem('This name is already in Contacts. Choose the existing entry or ask an administrator to review it.');
    if (similar(basic,existing)) review=true;
  }
  if (review && confirmDistinct!==true)
    throw new Problem('A similar name exists. Check Contacts before confirming this is a different person.');
  const id=crypto.randomUUID();
  return {id,name,save:()=>createContact(sql,actor,requestId,{
    email:'',mobile,directoryName:name,directoryBasicName:basic,
    directoryStatus:'Inactive',directoryEmployment:modifier
  },{staffId:id,action,now})};
}
