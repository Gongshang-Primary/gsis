import { el } from './ui.js';
import { optionsFor } from './offloads.js';

export function factorPicker(box, plan, suffix) {
  const options = optionsFor(plan);
  const counts = new Map();
  for (const { short } of options) {
    const key = short.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const select = el('select', null, 'factor-select');
  select.setAttribute('aria-label', 'Applies to' + suffix);
  select.add(new Option('Choose…', ''));
  for (const kind of ['Appointment', 'Employment', 'Group']) {
    const choices = options.filter((o) => o.kind === kind);
    if (!choices.length) continue;
    const section = el('optgroup');
    section.label = kind;
    for (const o of choices) {
      const shared = counts.get(o.short.toLowerCase()) > 1;
      const item = new Option(shared ? o.short + ' (' + kind + ')' : o.short, o.key);
      item.title = o.name;
      section.append(item);
    }
    select.append(section);
  }
  box.append(select);
}
