// Physical card IDs stay available for editing. Only Apply can establish
// that a particular period continues a prior lesson in the same slot.
export function lessonOrigins(day) {
  const map=new Map();
  for (const [id,p,source] of day.staplerOrigins?.slots || []) map.set(id+'_'+p,source);
  return (id,p)=>map.get(id+'_'+p) ?? id;
}
