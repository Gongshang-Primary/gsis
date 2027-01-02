const normal = value => String(value || '').normalize('NFKC').trim().replace(/\s+/g,' ');
const key = value => normal(value).toLowerCase();

// Classic checks exact identities and similar basic names separately.
// Mobile numbers never leave Contacts for this review.
export function similar(a,b) {
  const clean=value=>key(value).replace(/[^\p{L}\p{N}]/gu,'');
  const x=clean(a), y=clean(b);
  if (!x || !y) return false;
  if (x===y || (Math.min(x.length,y.length)>=4 && (x.includes(y) || y.includes(x)))) return true;
  const pairs=value=>new Set(Array.from({length:value.length-1},(_,i)=>value.slice(i,i+2)));
  const left=pairs(x), right=pairs(y), count=left.size+right.size;
  return !!count && 2*[...left].filter(pair=>right.has(pair)).length/count>=0.7;
}

export function staffName(basic,modifier) {
  const value=normal(basic), suffix='('+(normal(modifier) || 'SRE')+')';
  const name=value && (key(value).endsWith(key(suffix)) ? value : value+' '+suffix);
  return name;
}
