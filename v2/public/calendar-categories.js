import { validateCategories } from './suite-calendar-policy.js';
import { el, modal } from './ui.js';

export function categoryPlan(entry, text) {
  const lanes = text.split(/\r\n?|\n/).map(name => name.trim()).filter(Boolean);
  validateCategories(lanes);
  const kept = new Set(lanes);
  const event = entry.events.find(row => !kept.has(row.lane));
  if (event) throw Error(event.lane + ' still has events. Move them before removing the category.');
  const rule = entry.formatting?.find(row => row.type === 'lane' && !kept.has(row.value));
  if (rule) throw Error(rule.value + ' has a formatting rule. Update it in Conditional Formatting first.');

  // Shift names and times belong to a category, regardless of its row number.
  // The published copy retains its own settings until explicitly published.
  const removed = entry.lanes.filter(name => !kept.has(name));
  const changes = { lanes };
  if (entry.laneSchedule)
    changes.laneSchedule = Object.fromEntries(Object.entries(entry.laneSchedule).filter(([lane]) => kept.has(lane)));
  if (entry.shifts) changes.shifts = entry.shifts.filter(row => kept.has(row.lane));
  return { removed, changes };
}

const settings = year => JSON.stringify([year.lanes,year.laneSchedule,year.shifts]);

export function editCategories(current, save) {
  const original = settings(current);
  const dialog = modal('Categories');
  const label = el('label','One category per line'), input = el('textarea');
  input.rows = 10;
  input.value = current.lanes.join('\n');
  label.append(input);
  const notice = el('div',null,'cal-category-removal');
  const confirm = el('label',null,'cal-shift-toggle'), agreed = el('input');
  agreed.type = 'checkbox';
  confirm.append(agreed,'Remove these categories and their settings.');
  const list = el('ul');
  notice.append(el('strong','Settings to remove'),list,confirm);
  dialog.add(el('p','Use 1 to 50 distinct names. Reorder names to move categories. A renamed category loses its old settings.','hint'),label,notice);
  let reviewed;
  input.oninput = () => {
    dialog.error.textContent = '';
    agreed.checked = false;
    notice.hidden = true;
    reviewed = undefined;
    try {
      const { removed } = categoryPlan(current,input.value);
      if (!removed.length) return;
      list.replaceChildren();
      for (const name of removed) {
        const split = current.shifts?.find(row => row.lane===name);
        const details = [name];
        if (Object.hasOwn(current.laneSchedule || {},name)) details.push('category schedule');
        if (split) details.push('split shifts ' + split.first + ' and ' + split.second);
        list.append(el('li',details.join(' · ')));
      }
      reviewed = input.value;
      notice.hidden = false;
    } catch {
      // Validate on submit so a partially typed label never interrupts editing.
    }
  };
  input.oninput();
  dialog.submit('Apply changes',()=>save(year=>{
    if (settings(year)!==original) throw Error('Category settings changed. Close and review them again.');
    const { removed, changes } = categoryPlan(year,input.value);
    if (removed.length && (!agreed.checked || reviewed!==input.value))
      throw Error('Check the categories and settings to remove, then confirm.');
    Object.assign(year,changes);
  }));
  dialog.show();
}
