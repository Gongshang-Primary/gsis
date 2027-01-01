// Keep the reviewed source on each field. A later manual correction must
// not inherit the file label from an earlier import.
export const openingSources = {
  manual:'Manual entry',paste:'Manual paste',csv:'Dated CSV or text file',drive:'CSV from Drive',
  proposal:'Classic archive proposal',workbook:'Opening workbook',copy:'Published carry forward',
  staff:'Staff editor or import',
};
export const balanceFields={quota:'Weekly R left',given:'Annual R given',entitlement:'Annual R quota',annual:'Annual utilisation %'};
export function knownOpening(value,field) {
  const limit=field==='quota'?100:field==='annual'?10000:100000;
  return (typeof value==='number' || typeof value==='string') &&
    /^\d+(\.\d+)?$/.test(String(value)) && +value<=limit;
}
export const openingValue=(person,field)=>String(person?.[field] ?? '');
export function openingDifferences(before,after,fields=Object.keys(balanceFields)) {
  const existing=new Map((before || []).map(p=>[p.id,p]));
  const incoming=new Map((after || []).map(p=>[p.id,p]));
  const changes=[];
  for (const id of new Set([...existing.keys(),...incoming.keys()])) {
    for (const field of fields) {
      const a=openingValue(existing.get(id),field), b=openingValue(incoming.get(id),field);
      if (a!==b) changes.push({id,field,before:a,after:b});
    }
  }
  return changes;
}
