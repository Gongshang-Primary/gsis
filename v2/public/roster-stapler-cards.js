import { el, button } from './ui.js';
import { periods } from './suite-roster-policy.js';

// Split multi period lessons only when the selection cuts through a block.
export function changeCards(lessons, match, period, values) {
  let count=0;
  const rows=lessons.flatMap(row=>{
    if (row.pit || !match(row)) return [row];
    const slots=periods(row.periods);
    if (period!==null && !slots.includes(period)) return [row];
    count++;
    if (period===null || slots.length===1) return [{...row,...values}];
    return [
      {...row,periods:slots.filter(n=>n!==period).join(',')},
      {...row,...values,id:crypto.randomUUID(),periods:String(period)},
    ];
  });
  if (!count) throw Error('No placed cards match this selection.');
  return rows;
}

export function bulkCards(dialog,lessons,names,edit) {
  const d=dialog('Edit multiple cards');
  function select(label,items) {
    const wrapper=el('label',label), input=el('select');
    for (const [key,text] of items) input.add(new Option(text,key));
    wrapper.append(input);
    d.add(wrapper);
    return input;
  }
  const teacher=select('Teacher',[['','All teachers'],...names]);
  const groups=[...new Set(lessons.filter(l=>!l.pit).map(l=>l.className).filter(Boolean))].sort();
  const group=select('Class / TG',[['','All classes'],...groups.map(g=>[g,g])]);
  const period=select('Period',[['','All periods'],...Array.from({length:17},(_,p)=>[String(p),'P'+p])]);
  const action=select('Action',[['suspend','Suspend'],['resume','Resume'],['park','Move to Card Pit'],['update','Change fields']]);
  const fields=['Subject','Venue','Class / TG'].map(label=>d.field('New '+label,''));
  function describe() {
    for (const input of fields) input.closest('label').hidden=action.value!=='update';
  }
  action.onchange=describe;
  describe();
  d.add(el('p','Applies to matching lesson cards, including all co teachers. Blank fields keep their values. Undo reverses this edit.'));
  d.submit('Update draft',()=>{
    if (!teacher.value && !group.value && !period.value) throw Error('Select a teacher, class or period.');
    const values=action.value==='park' ? {pit:true} : action.value==='update' ?
      Object.fromEntries(fields.map((input,i)=>[['subject','venue','className'][i],input.value.trim()]).filter(([,v])=>v)) :
      {suspended:action.value==='suspend'};
    if (!Object.keys(values).length) throw Error('Enter at least one replacement value.');
    const rows=changeCards(lessons,l=>(!teacher.value || l.teachers.includes(teacher.value)) &&
      (!group.value || l.className===group.value),period.value===''?null:Number(period.value),values);
    if (!edit(rows)) throw Error('Refresh before editing.');
  });
  d.show();
}

export function cardPit(host,lessons,names,editCard,edit) {
  const cards=lessons.filter(l=>l.pit);
  const panel=el('details',null,'stapler-pit');
  panel.open=cards.length>0;
  panel.append(el('summary','Card Pit ('+cards.length+')'));
  panel.append(el('p','Unplaced cards stay with the saved plan. They do not count as lessons or require cover.','hint'));
  const search=el('input'), list=el('div',null,'toolbar');
  search.type='search';
  search.placeholder='Find an unplaced card';
  search.setAttribute('aria-label',search.placeholder);
  function draw() {
    list.replaceChildren();
    for (const card of cards) {
      const label=[card.subject,card.className,card.venue,card.teachers.map(id=>names.get(id)).join(', '),
        card.periods && 'P'+card.periods].filter(Boolean).join(' · ');
      if (label.toLowerCase().includes(search.value.toLowerCase().trim()))
        list.append(edit ? button('Place or edit · '+label,()=>editCard(card)) : el('span',label));
    }
  }
  if (cards.length) { panel.append(search,list); search.oninput=draw; draw(); }
  host.append(panel);
}
