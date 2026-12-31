import { button, el } from './ui.js';

// Keep a single editable location for existing events, exports and Google sync.
// Commas are common in addresses, so only semicolons separate room codes.
export function venuePicker(input, rooms = []) {
  input.placeholder = 'Type a custom venue';
  if (!rooms.length) return;
  const field = input.closest('label');
  const row = el('div', null, 'cal-venue-field');
  const panel = el('div', null, 'cal-venue-options');
  panel.hidden = true;
  panel.id = 'calendar-venue-options';
  const toggle = button('▾', () => show(panel.hidden));
  toggle.title = 'Choose venues';
  toggle.setAttribute('aria-label', toggle.title);
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', panel.id);
  field.before(row);
  row.append(field, toggle);
  row.after(panel);

  const search = el('input');
  search.type = 'search';
  search.placeholder = 'Search by unit or room name';
  search.setAttribute('aria-label', 'Search venues');
  const list = el('div', null, 'cal-venue-list');
  const status = el('small');
  status.setAttribute('role', 'status');
  const custom = button('Add custom', () => {
    if (!write([...parts(), search.value.trim()])) return;
    show(true);
  });
  panel.append(search, custom, list, status, button('Done', () => show(false)));

  const parts = () => input.value.split(';').map(s => s.trim()).filter(Boolean);
  const key = s => s.trim().toLowerCase();
  // Fold typographic apostrophes for searching only. Store the original unit or user text.
  const searchKey = s => key(s).replace(/[‘’]/g, "'");
  function write(next) {
    const value = next.join('; ');
    if (value.length > input.maxLength) {
      status.textContent = 'Keep venues within ' + input.maxLength + ' characters.';
      return false;
    }
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }
  const choices = new Map();
  for (const room of rooms) {
    const unit = room.unit?.trim();
    if (!unit || choices.has(key(unit))) continue;
    const label = el('label');
    const check = el('input');
    check.type = 'checkbox';
    label.append(check, [unit, room.name].filter(Boolean).join(' · '));
    list.append(label);
    choices.set(key(unit), { label, check, text: searchKey(label.textContent + ' ' + (room.short || '')) });
    check.onchange = () => {
      const next = parts().filter(value => key(value) !== key(unit));
      if (check.checked) next.push(unit);
      if (!write(next)) check.checked = !check.checked;
    };
  }
  function refresh() {
    const selected = new Set(parts().map(key));
    const query = searchKey(search.value);
    const duplicate = [...selected].some(value => searchKey(value) === query);
    let found = 0;
    for (const [unit, choice] of choices) {
      choice.check.checked = selected.has(unit);
      choice.label.hidden = !choice.text.includes(query);
      if (!choice.label.hidden) found++;
    }
    custom.disabled = !query || query.includes(';') || duplicate || choices.has(key(search.value));
    if (query.includes(';')) status.textContent = 'Enter multiple venues directly in Venue, separated by semicolons.';
    else if (duplicate) status.textContent = 'This venue is already selected.';
    else if (!found && !custom.disabled) status.textContent = 'No match. Use Add custom or type directly in Venue.';
    else status.textContent = 'Select rooms or type directly in Venue.';
  }
  function show(open) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    search.value = '';
    if (open) {
      refresh();
      list.scrollTop = 0;
      search.focus({ preventScroll: true });
      // Leave room below the search box when the on-screen keyboard opens.
      panel.scrollIntoView({ block: matchMedia('(max-width: 480px)').matches ? 'start' : 'nearest' });
    } else toggle.focus();
  }
  input.addEventListener('input', refresh);
  search.oninput = () => {
    list.scrollTop = 0;
    refresh();
  };
  input.form.addEventListener('keydown', event => {
    if (panel.hidden) return;
    if (event.key === 'Enter' && (event.target === search || list.contains(event.target))) {
      // Enter on a checkbox would otherwise submit the entire event form.
      event.preventDefault();
      if (!event.repeat && event.target.type === 'checkbox') event.target.click();
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      show(false);
    }
  });
}
