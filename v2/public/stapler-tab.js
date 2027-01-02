// Only open a tab copy after fresh permission and key checks. No request,
// editing lease or session credential belongs in a recovery copy.
const prefix='gsis.stapler.recovery.v1.';
const writing=new Map();
let session=0;
const pendingDates=new Set();

// Keep only dates here. A retained plan may outlive its editor, including
// after returning to the list or opening the Users page in this tab.
export function markPlanPending(date,value) {
  if (value) pendingDates.add(date);
  else pendingDates.delete(date);
}

export function hasPlanWork() {
  if (pendingDates.size || writing.size) return true;
  try {
    for (let i=0;i<sessionStorage.length;i++)
      if (sessionStorage.key(i)?.startsWith(prefix)) return true;
  } catch { /* A memory-only draft is tracked above. */ }
  return false;
}

export function confirmPlanLogout() {
  return !hasPlanWork() || confirm('Sign out and clear all STAPLER recovery copies in this tab? Unsaved edits will be lost. Check any unconfirmed saves before signing out.');
}

if (typeof window!=='undefined') {
  const warn=event=>{
    if (!hasPlanWork()) return;
    event.preventDefault();
    event.returnValue=true;
  };
  window.addEventListener('beforeunload',warn);
  window.addEventListener('gsis-session-ended',()=>{
    window.removeEventListener('beforeunload',warn);
    forgetTabDrafts();
  });
}

const encoder=new TextEncoder();
function decode(data) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(data);
  const raw=atob(data), bytes=new Uint8Array(raw.length);
  for (let i=0;i<raw.length;i++) bytes[i]=raw.charCodeAt(i);
  return bytes;
}
function encode(bytes) {
  if (bytes.toBase64) return bytes.toBase64();
  let s='';
  for (let i=0;i<bytes.length;i+=16384) s+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(s);
}

// Use the same field order for the saved preview and online comparison.
// Preserve both sides of team cover and references to displaced cards.
const lessonFields=['id','className','groupOnly','subject','venue','periods','teachers','suspended',
  'pit','mat','recess','defaultPeriods','coverFor','coverRefs','period','original','displaced'];
const timing=['starts','ends','endOfDayMinutes'];
const classes=['customClasses','emptyClasses'];
const worksheetFields=['worksheet','date','notes','entries','ref','instruction',...lessonFields];
const draftFields=['version','lessons',...worksheetFields,'classImport','guests','name',...timing,...classes,
  'setup','staff','guest','formLevels','level','classChanges','action','next'];
const copy=draft=>JSON.parse(JSON.stringify(draft,draftFields));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

// Only for downloading a retained edit. A newer revision may reuse an alias
// or have different staff and hours. Never restore these links to the server.
export function draftSetup(online,imported,schoolStarts) {
  const {starts=schoolStarts,ends,endOfDayMinutes}=imported?.starts ? imported : online;
  const {customClasses=[],emptyClasses=[]}=imported || online;
  const staff=online.staff.map(({id,name,guest})=>({id,name,...(guest?{guest:true}:{})}));
  for (const {id,name} of imported?.guests || []) staff.push({id,name,guest:true});
  const formLevels=imported?.formLevels ?? online.formLevels;
  return {staff,customClasses,emptyClasses,...(formLevels ? {formLevels} : {}),starts,...(ends ? {ends,endOfDayMinutes} : {})};
}

export function recoveryIssueFor(draft,online,schoolStarts) {
  if (!draft) return '';
  // A class name can be reused on another revision. Never replay a
  // destructive edit on a newer plan, even if the resulting lists match.
  if (draft.classImport?.classChanges?.length && draft.version!==online.version)
    return 'The plan changed. Download the draft and review class renames and deletions against the saved plan.';
  if (!draft.setup) return draft.version===online.version ? '' :
    'This older copy has no verified teacher list or period times. Start editing and review the saved version before deciding which copy to keep.';
  const proposed=draftSetup(online,draft.classImport,schoolStarts);
  const byId=staff=>new Map(staff.map(p=>[p.id,p]));
  const saved=byId(draft.setup.staff), next=byId(proposed.staff);
  const referenced=new Set(draft.lessons.flatMap(row=>[...row.teachers,...(row.coverFor || [])]));
  for (const id of referenced) {
    const previous=saved.get(id), current=next.get(id);
    if (!previous || !current || previous.name!==current.name || !!previous.guest!==!!current.guest)
      return 'A teacher name or link changed. Download the local draft and review its teachers before importing it.';
  }
  if (timing.some(k=>!same(draft.setup[k],proposed[k])))
    return 'Period times changed. Download the local draft and review its hours before importing it.';
  if (!same(draft.setup.formLevels,proposed.formLevels) || classes.some(k=>!same(draft.setup[k] || [],proposed[k] || [])))
    return 'The class list changed. Download the local draft and review its classes before importing it.';
  return '';
}

export function localDraftOptions(draft,online,schoolStarts) {
  // Older encrypted copies kept only the base version and imported changes.
  if (!draft.setup && draft.version!==online.version)
    throw Error('This earlier copy lacks the setup for version '+draft.version+'. Keep it in this tab.');
  const setup=draft.setup || draftSetup(online,draft.classImport,schoolStarts);
  const ids=new Set(setup.staff.map(p=>p.id));
  if (ids.size!==setup.staff.length ||
      draft.lessons.some(row=>[...row.teachers,...(row.coverFor || [])].some(id=>!ids.has(id))))
    throw Error('This copy has a missing or duplicate teacher. Keep it in this tab and check Plan staff.');
  return {date:online.date,...setup,lessons:draft.lessons};
}

export function matchesImport(expected,actual,previous={}) {
  if (!expected) return true;
  return !!actual && (expected.guests || []).every(g=>
    actual.staff?.some(p=>p.guest && p.id===g.id && p.name===g.name)) &&
    (!timing.some(k=>expected[k]!==undefined) ||
      timing.every(k=>same(expected[k] ?? null,actual[k] ?? null))) &&
    (expected.formLevels===undefined || same(expected.formLevels,actual.formLevels ?? previous.formLevels)) &&
    classes.every(k=>same(expected[k] || [],actual[k] ?? previous[k] ?? []));
}

export function matchesSavedDraft(draft,online) {
  return Array.isArray(draft?.lessons) &&
    (!draft.worksheet || JSON.stringify(draft.worksheet,worksheetFields)===JSON.stringify(online.worksheet,worksheetFields)) &&
    JSON.stringify(draft.lessons,lessonFields)===JSON.stringify(online.lessons,lessonFields) &&
    matchesImport(draft.classImport,online);
}

// There is no request identifier in version history. Describe only the state
// verified by this fresh read. Never infer which request caused an effect.
export function interruptedResult({action,version},draft,online,actor) {
  const receipt=online.history?.[0];
  const next=online.version===version+1 && receipt?.version===online.version &&
    receipt.by===actor && receipt.kind===action;
  let matched=false, message;
  if (action==='apply' && online.appliedVersion===version) {
    matched=true;
    message='Roster records version '+version+' as applied. Refresh Roster to check the day.';
  } else if (action==='confirm' && next && online.confirmedVersion===online.version) {
    matched=true;
    message='Online version '+online.version+' is confirmed.';
  } else if (action==='save' && next && draft?.version===version && matchesSavedDraft(draft,online)) {
    matched=true;
    message='Online version '+online.version+' matches the draft you tried to save.';
  } else {
    message='Could not verify the interrupted '+action+' from version '+version+
      '. Review online version '+online.version+' and its history before making changes.';
  }
  return {matched,message:message+' No request was repeated.'};
}

export function forgetTabDrafts() {
  session++;
  pendingDates.clear();
  writing.clear();
  try {
    for (let i=sessionStorage.length-1;i>=0;i--) {
      const key=sessionStorage.key(i);
      if (key?.startsWith(prefix)) sessionStorage.removeItem(key);
    }
  } catch { /* In private mode, storage can be unavailable. */ }
}

export function tabDraft(date,secret,actor={}) {
  const name=prefix+date, epoch=session;
  const active=()=>epoch===session;
  const additionalData=encoder.encode(JSON.stringify([date,actor.email,actor.role]));
  const key=()=>crypto.subtle.importKey('raw',decode(secret),'AES-GCM',false,['encrypt','decrypt']);

  async function open() {
    const value=sessionStorage.getItem(name);
    if (!value) return {drafts:[]};
    const parts=value.split('.');
    // Previous format used the same session, role and date bound key.
    const single=parts.length===2;
    if (!single && (parts.length!==3 || parts.shift()!=='2')) throw Error('Unknown recovery format.');
    const [iv,data]=parts;
    const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(iv),
      additionalData:single ? undefined : additionalData},await key(),decode(data));
    const saved=JSON.parse(new TextDecoder().decode(plain));
    return single ? {drafts:[copy(saved)]} : saved;
  }

  async function inspect() {
    await writing.get(name)?.tail;
    const book=await open();
    return active() ? book : {drafts:[]};
  }
  // Apply edits in order. Clear and sign out invalidate all queued work.
  function update(change) {
    if (!active()) return Promise.resolve();
    const queue=writing.get(name) || {tail:Promise.resolve()};
    writing.set(name,queue);
    const current=()=>writing.get(name)===queue;
    const step=queue.tail.catch(()=>{}).then(async()=>{
      if (!current()) return;
      const book=await open();
      if (!current()) return;
      change(book);
      if (!book.drafts.length && !book.pending) return sessionStorage.removeItem(name);
      while (current()) {
        const iv=crypto.getRandomValues(new Uint8Array(12));
        const sealed=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData},await key(),
          encoder.encode(JSON.stringify(book)));
        if (!current()) return;
        try {
          sessionStorage.setItem(name,'2.'+encode(iv)+'.'+encode(new Uint8Array(sealed)));
          return;
        } catch (error) {
          // If space runs out, try fewer older copies. A failed write must
          // leave the last successful encrypted copy intact.
          if (error.name!=='QuotaExceededError' || book.drafts.length<2) throw error;
          book.drafts.pop();
        }
      }
    });
    queue.tail=step;
    return step.finally(()=>{ if (current() && queue.tail===step) writing.delete(name); });
  }

  function record(draft,pending) {
    const row=draft && copy({version:draft.version,lessons:draft.lessons,classImport:draft.classImport,setup:draft.setup,worksheet:draft.worksheet});
    return update(book=>{
      if (row) book.drafts=[row,...book.drafts.filter(other=>!same(row,other)).slice(0,4)];
      if (pending) book.pending=pending;
    });
  }
  return {
    epoch,active,matches:value=>active() && value===secret,
    inspect,
    async read() { return (await inspect()).drafts[0]; },
    write:draft=>record(draft),
    begin:({action,version},draft)=>record(draft,{action,version}),
    finish:()=>update(book=>{ delete book.pending; }),
    clear() {
      if (!active()) return;
      writing.delete(name);
      try { sessionStorage.removeItem(name); } catch { /* Storage is unavailable. */ }
    },
  };
}
