// Recovery belongs to this browser tab, day and signed in session. Always
// require a fresh permission check before opening anything from storage.
const prefix='gsis.stapler.recovery.v1.';
const writing=new Map();
const decode=data=>Uint8Array.from(atob(data),char=>char.charCodeAt(0));
function encode(bytes) {
  let s='';
  for (let i=0;i<bytes.length;i+=16384) s+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(s);
}

export function forgetTabDrafts() {
  writing.clear();
  try {
    for (let i=sessionStorage.length-1;i>=0;i--) {
      const key=sessionStorage.key(i);
      if (key?.startsWith(prefix)) sessionStorage.removeItem(key);
    }
  } catch { /* In private mode, storage can be unavailable. */ }
}
export function tabDraft(date,secret) {
  const name=prefix+date;
  const key=()=>crypto.subtle.importKey('raw',decode(secret),'AES-GCM',false,['encrypt','decrypt']);
  return {
    async read() {
      const value=sessionStorage.getItem(name);
      if (!value) return;
      const [iv,data]=value.split('.');
      const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(iv)},await key(),decode(data));
      return JSON.parse(new TextDecoder().decode(plain));
    },
    async write({lessons,version,classImport}) {
      const ticket={};
      writing.set(name,ticket);
      const iv=crypto.getRandomValues(new Uint8Array(12));
      const plain=new TextEncoder().encode(JSON.stringify({version,lessons,classImport}));
      try {
        const sealed=await crypto.subtle.encrypt({name:'AES-GCM',iv},await key(),plain);
        if (writing.get(name)===ticket) sessionStorage.setItem(name,encode(iv)+'.'+encode(new Uint8Array(sealed)));
      } finally {
        if (writing.get(name)===ticket) writing.delete(name);
      }
    },
    clear() {
      writing.delete(name);
      try { sessionStorage.removeItem(name); } catch { /* Storage is unavailable. */ }
    },
  };
}
