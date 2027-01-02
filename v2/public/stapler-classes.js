import {membership,classNames,plannerClassNames,legacyClassKey} from './roster-membership.js';
import {periods} from './roster-periods.js';
import {el,button} from './ui.js';

export {legacyClassKey};
const validName=name=>typeof name==='string' && name===name.trim() && name.length>0 && name.length<=120 &&
  !/[\x00-\x1f]/.test(name) && !name.includes(' · ') && !name.includes(',');
export const validClasses=(names,limit=500)=>Array.isArray(names) && names.length<=limit &&
  names.every(validName) && new Set(names.map(legacyClassKey)).size===names.length;

// Older V2 releases accepted literal slash and semicolon characters in
// custom names. During repair, keep those names and all co memberships.
function planMembers(plan) {
  const literals=new Set([...(plan.customClasses || []),...(plan.emptyClasses || [])]
    .filter(name=>/[;/]/.test(name)).map(legacyClassKey));
  return row=>classNames(row).flatMap(name=>literals.has(legacyClassKey(name))
    ? [name] : plannerClassNames({className:name}));
}

export function changeClass(plan,{action,name,next}={}) {
  const custom=plan.customClasses || [];
  const membersOf=planMembers(plan);
  const add=action==='add', remove=action==='delete';
  if (!add && !remove && action!=='rename') throw Error('Choose a class action.');
  if (!add && !custom.includes(name)) throw Error('Only a custom class can be changed.');
  if (action==='rename' && next===name) throw Error('Enter a different class name.');
  const label=add ? name : next;
  if (!remove) {
    if (!validName(label) || /[;/]/.test(label)) throw Error('Enter one class name of up to 120 characters without commas, slashes, semicolons or a teaching group.');
    const known=[...custom,...(plan.emptyClasses || []),...plan.lessons.flatMap(membersOf)];
    if (known.some(value=>(add || legacyClassKey(value)!==legacyClassKey(name)) && legacyClassKey(value)===legacyClassKey(label)))
      throw Error('This class is already in the plan.');
  }
  const customClasses=add ? [...custom,name] : remove ? custom.filter(n=>n!==name) : custom.map(n=>n===name?next:n);
  if (!validClasses(customClasses)) throw Error('Use up to 500 distinct custom classes.');
  const lessons=add ? plan.lessons : plan.lessons.flatMap(row=>{
    const members=membersOf(row);
    const match=n=>legacyClassKey(n)===legacyClassKey(name);
    if (!members.some(match)) return [row];
    const updated=remove ? members.filter(n=>!match(n)) : members.map(n=>match(n) ? next : n);
    const group=membership(row)[1];
    const className=[updated.join(', '),group].filter(Boolean).join(' · ');
    if (remove) {
      if (row.mat || row.recess) return [];
      // The Pit uses the old periods for the length and spacing of a block.
      // Only a newly parked single lesson needs no placement information.
      const block=row.pit || periods(row.periods).length>1 ? row.periods : '';
      return [{...row,pit:true,className,periods:block,...(!updated.length && group ? {groupOnly:true} : {})}];
    }
    return [{...row,className}];
  });
  return {...plan,customClasses,lessons};
}

export function classControls(tools,dialog,state,configure) {
  tools.append(button('Plan classes',()=>{
    const d=dialog('Plan classes');
    const current=el('select'), action=el('select');
    const classes=state.customClasses || [];
    const membersOf=planMembers(state);
    action.setAttribute('aria-label','Class action');
    current.setAttribute('aria-label','Custom class');
    action.add(new Option('Add class','add'));
    if (classes.length) {
      action.add(new Option('Rename class','rename'));
      action.add(new Option('Delete class','delete'));
      for (const name of classes) current.add(new Option(name,name));
    }
    d.add(action,current);
    const name=d.field('Class name');
    name.maxLength=120;
    const detail=el('p');
    d.add(detail);
    action.onchange=current.onchange=()=>{
      const remove=action.value==='delete';
      current.hidden=action.value==='add';
      name.disabled=name.closest('label').hidden=remove;
      name.required=!remove;
      name.value=action.value==='rename'?current.value:'';
      const affected=state.lessons.filter(row=>membersOf(row).some(n=>legacyClassKey(n)===legacyClassKey(current.value)));
      const cards=affected.filter(row=>!row.mat && !row.recess).length;
      detail.className=remove?'ops-warning':'hint';
      detail.textContent=remove ?
        'Move '+cards+' cards to the Pit. Keep any remaining classes and teaching group. Remove '+(affected.length-cards)+' recess and suspension markers. The previous revision stays in History.' :
        action.value==='rename' ? 'Update '+affected.length+' matching cards and markers in this plan.' :
        'Add an empty row to Classes. Only classes added here can be renamed or deleted.';
      if (action.value!=='add' && state.worksheet?.entries.length && cards)
        detail.textContent+=' Instructions for changed duties will stay in Planning notes with the original class.';
    };
    action.onchange();
    d.submit('Save class revision',()=>{
      const classEdit={action:action.value,name:current.hidden?name.value.trim():current.value};
      if (action.value==='rename') classEdit.next=name.value.trim();
      changeClass(state,classEdit);
      return configure({classEdit});
    });
    d.show();
  }));
}
