import {plannerScope} from './roster-membership.js';
import {periods} from './roster-periods.js';
import {el} from './ui.js';
import {describeCards} from './stapler-comparison.js';
import {draftSetup} from './stapler-tab.js';

// Compare the same card across three revisions. A class and its group flag
// travel together, as do a placement and its parked or suspended status.
// Never splice the two sides of a linked replacement into one new card.
const fields=[
  ['Subject',['subject']],
  ['Class or TG',['className','groupOnly']],
  ['Venue',['venue']],
  ['Teacher team',['teachers']],
  ['Placement',['periods','suspended','pit']],
];
function stable(value) {
  return JSON.stringify(value,(_,v)=>v && typeof v==='object' && !Array.isArray(v) ?
    Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0)) : v);
}
const equal=(a,b)=>stable(a)===stable(b);
const project=(card,keys)=>Object.fromEntries(keys.filter(k=>Object.hasOwn(card,k)).map(k=>[k,card[k]]));
const ordinary=new Set(['id',...fields.flatMap(([,keys])=>keys)]);
function keyed(rows) {
  const map=new Map();
  for (const row of rows) {
    if (!row?.id || map.has(row.id)) throw Error('A card is missing its unique reference. Review the source copy.');
    map.set(row.id,row);
  }
  return map;
}

// Fresh IDs do not show that both planners created the same suspension
// or lesson. Use the same target and period equality as the board.
function creationKey(row) {
  const slots=periods(row.periods);
  if (row.mat) return stable([row.mat,row.mat==='teacher' ? row.teachers[0] : plannerScope(row),slots]);
  return stable(['lesson',plannerScope(row),slots,[...row.teachers].sort(),row.subject,row.venue || '',
    !!row.pit,!!row.suspended,!!row.recess]);
}

export function mergeCards(base,local,online) {
  const [prior,mine,current]=[base,local,online].map(keyed);
  // A split keeps the old ID on one piece and gives the rest fresh IDs.
  // Those IDs carry no parent reference, so field choices on the remaining
  // piece cannot safely reconcile both copies of the same moved period.
  const additions=rows=>rows.filter(row=>!prior.has(row.id));
  const splitPossible=(original,copy)=>!copy || original.periods!==copy.periods ||
    (original.teachers?.length>1 && !equal(original.teachers,copy.teachers));
  const localNew=additions(local),onlineNew=additions(online);
  if (!equal(localNew,onlineNew)) {
    const created=new Set(localNew.filter(row=>!current.has(row.id)).map(creationKey));
    for (const row of onlineNew) {
      if (!mine.has(row.id) && created.has(creationKey(row)))
        throw Error('Both planners added the same '+(row.mat?'suspension':'lesson')+'. Compare the complete copies and choose one before editing.');
    }
    for (const [id,original] of prior) {
      const a=mine.get(id),b=current.get(id);
      if (equal(a,original) || equal(b,original)) continue;
      if (!a && !b && periods(original.periods).length<2 && !(original.teachers?.length>1)) continue;
      if ((localNew.length && splitPossible(original,a)) || (onlineNew.length && splitPossible(original,b)))
        throw Error('Both copies changed the same lesson and one may have split it. Compare the complete copies and choose one before editing.');
    }
  }
  const ids=new Set([...current.keys(),...mine.keys()]);
  const rows=[],conflicts=[];
  function choose(field,card,original,draft,latest) {
    if (equal(draft,latest) || equal(draft,original)) return ()=>latest;
    if (equal(latest,original)) return ()=>draft;
    const index=conflicts.push({field,card,original,draft,latest})-1;
    return selections=>{
      if (!['draft','latest','original'].includes(selections[index]))
        throw Error('Choose a value for every conflict.');
      return conflicts[index][selections[index]];
    };
  }
  for (const id of ids) {
    const a=prior.get(id),b=mine.get(id),c=current.get(id);
    const card=c || b;
    if (![a,b,c].every(row=>row && Object.keys(row).every(k=>ordinary.has(k)))) {
      rows.push(choose('Whole card',card,a,b,c));
      continue;
    }
    const parts=fields.map(([label,keys])=>
      choose(label,card,project(a,keys),project(b,keys),project(c,keys)));
    rows.push(picks=>Object.assign({id},...parts.map(part=>part(picks))));
  }
  return {conflicts,resolve:(picks=[])=>structuredClone(rows.map(row=>row(picks)).filter(Boolean))};
}

// Show linked cover targets from their own revision. Different links
// and staff can share a name. Never present indistinguishable choices.
export function mergeChoices(conflicts,base,local,online,names) {
  const labels={
    original:describeCards(base,names),
    draft:describeCards(local,names),
    latest:describeCards(online,names),
  };
  function label(key,field,item) {
    if (!item) return 'Removed';
    if (field==='Whole card') return labels[key](item);
    if (field==='Teacher team') return item.teachers?.map(id=>names.get(id) || 'Unknown teacher').join(', ') || 'Unassigned';
    if (field==='Placement') return [item.pit && 'Card Pit',item.periods && 'P'+item.periods,
      item.suspended && 'Suspended'].filter(Boolean).join(' · ') || 'Unplaced';
    if (field==='Class or TG') return (item.groupOnly?'TG ':'')+(item.className || 'No class');
    return item.subject || item.venue || 'Blank';
  }
  return conflicts.map(conflict=>{
    const title=conflict.field+' · '+(conflict.latest?labels.latest:labels.draft)(conflict.card);
    const values=Object.fromEntries(Object.keys(labels).map(key=>[key,label(key,conflict.field,conflict[key])]));
    const distinct=new Set(Object.values(values).map(value=>value.normalize('NFKC').trim().replace(/\s+/g,' ')));
    if (distinct.size<3) throw Error('Two different changes have the same label. Compare the complete copies before choosing a draft.');
    return {title,values};
  });
}

const changed='The plan or editing access changed. Refresh and compare the copies again.';
const setupChanged='The teachers, classes or hours changed. Check both setups before choosing a complete copy.';

export async function reviewMerge({dialog,pending,state,check,request,ready,school,keep}) {
  const {date,version}=state;
  const current=()=>{
    if (!ready()) throw Error(changed);
  };
  if (pending.version>=version || pending.classImport || !pending.setup ||
      !equal(pending.setup,draftSetup(state,null,school))) throw Error(setupChanged);
  async function read(action,data) {
    current();
    const result=await request({date,action,...check,...data});
    current();
    if (!result?.validated || result.date!==date || result.version!==version ||
        result.revision!==check.revision || !result.canEdit || !Array.isArray(result.preview)) throw Error(changed);
    return result;
  }
  const base=await read('preview',{targetVersion:pending.version});
  const setup=base.previewSetup;
  if (!setup || setup.staffChanged || setup.timesChanged || setup.customClasses || setup.emptyClasses)
    throw Error(setupChanged);
  const names=new Map(state.staff.map(row=>[row.id,row.name]));
  const merged=mergeCards(base.preview,pending.lessons,state.lessons);
  const choices=mergeChoices(merged.conflicts,base.preview,pending.lessons,state.lessons,names);
  const d=dialog('Merge changes');
  const fields=[];
  d.add(el('p','Compare your copy from version '+pending.version+' with online version '+version+
    '. Changes to different fields stay together. This creates an unsaved draft. Review it before saving.'));
  if (!merged.conflicts.length) d.add(el('p','No conflicting edits. Your changes and the other planner’s changes can be combined.'));
  for (const [index,{title,values}] of choices.entries()) {
    const item=el('fieldset',null,'stapler-choice');
    item.append(el('legend',(index+1)+'. '+title));
    const options=[];
    for (const [key,label] of [['original','Originally loaded'],['draft','Your change'],['latest','Current online']]) {
      const choice=el('input');
      choice.type='radio';
      choice.name='keep-'+index;
      choice.value=key;
      choice.required=true;
      const line=el('label');
      line.append(choice,el('strong',label),el('span',values[key]));
      item.append(line);
      options.push(choice);
    }
    fields.push(options);
    d.add(item);
  }
  d.submit('Create merged draft',async()=>{
    const picks=fields.map(options=>options.find(choice=>choice.checked)?.value);
    const lessons=merged.resolve(picks);
    const reviewed=await read('validate',{lessons});
    current();
    keep(reviewed.preview);
  });
  d.show();
}
