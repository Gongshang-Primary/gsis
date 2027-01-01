import {membership,classNames} from './roster-membership.js';
import {el,button} from './ui.js';

// Match Classic's class aliases before accepting a name that cannot round trip.
export const legacyClassKey=name=>name.trim().normalize('NFKC').toLowerCase()
  .replace(/^(?:primary|pri|p)\s*(?=[1-6])/,'').replace(/\s+/g,'');
const validName=name=>typeof name==='string' && name===name.trim() && name.length>0 && name.length<=120 &&
  !/[\x00-\x1f]/.test(name) && !name.includes(' · ') && !name.includes(',');
export const validClasses=(names,limit=500)=>Array.isArray(names) && names.length<=limit &&
  names.every(validName) && new Set(names.map(legacyClassKey)).size===names.length;

export function changeClass(plan,{action,name,next}={}) {
  const custom=plan.customClasses || [];
  const add=action==='add', remove=action==='delete';
  if (!add && !remove && action!=='rename') throw Error('Choose a class action.');
  if (!add && !custom.includes(name)) throw Error('Only a custom class can be changed.');
  const label=add ? name : next;
  if (!remove) {
    if (!validName(label)) throw Error('Enter a class name of up to 120 characters without commas or a teaching group.');
    const known=[...custom,...(plan.emptyClasses || []),...plan.lessons.flatMap(classNames)];
    if (known.some(value=>(add || value!==name) && legacyClassKey(value)===legacyClassKey(label)))
      throw Error('This class is already in the plan.');
  }
  const customClasses=add ? [...custom,name] : remove ? custom.filter(n=>n!==name) : custom.map(n=>n===name?next:n);
  if (!validClasses(customClasses)) throw Error('Use up to 500 distinct custom classes.');
  const lessons=add ? plan.lessons : plan.lessons.flatMap(row=>{
    const members=classNames(row);
    if (!members.includes(name)) return [row];
    const updated=remove ? members.filter(n=>n!==name) : members.map(n=>n===name ? next : n);
    const group=membership(row)[1];
    const className=[updated.join(', '),group].filter(Boolean).join(' · ');
    if (remove) return row.mat || row.recess ? [] : [{...row,pit:true,className,periods:'',
      ...(!updated.length && group ? {groupOnly:true} : {})}];
    return [{...row,className}];
  });
  return {...plan,customClasses,lessons};
}

export function classControls(tools,dialog,state,configure) {
  tools.append(button('Plan classes',()=>{
    const d=dialog('Plan classes');
    const current=el('select'), action=el('select');
    const classes=state.customClasses || [];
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
      const affected=state.lessons.filter(row=>classNames(row).includes(current.value));
      const cards=affected.filter(row=>!row.mat && !row.recess).length;
      detail.className=remove?'ops-warning':'hint';
      detail.textContent=remove ?
        'Move '+cards+' cards to the Pit. Keep any remaining classes and teaching group. Remove '+(affected.length-cards)+' recess and suspension markers. The previous revision stays in History.' :
        action.value==='rename' ? 'Update '+affected.length+' matching cards and markers in this plan.' :
        'Add an empty row to Classes. Only classes added here can be renamed or deleted.';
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
