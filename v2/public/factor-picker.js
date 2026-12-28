import { el } from './ui.js';
import { optionsFor } from './offloads.js';

export function factorPicker(box, plan, suffix) {
  const options = optionsFor(plan);
  const select = el('select', null, 'factor-select');
  select.setAttribute('aria-label', 'Applies to' + suffix);
  select.add(new Option('Choose…', ''));
  for (const kind of ['Appointment', 'Employment', 'Group']) {
    const choices = options.filter((o) => o.kind === kind);
    if (!choices.length) continue;
    const section = el('optgroup');
    section.label = kind;
    for (const o of choices) {
      const item = new Option(o.label + (o.name ? ' · ' + o.name : ''), o.key);
      section.append(item);
    }
    select.append(section);
  }
  box.append(select);
}
