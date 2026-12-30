// The native select remains the form control and the authority on eligible options.
// A single temporary list filters it without changing the current selection.
let dismiss;
const normal = value => value.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '');
const enabled = option => option && !option.disabled && !option.hidden &&
  !option.closest('optgroup[disabled], optgroup[hidden]');

export function enhanceStaffSelect(select, { placeholder = 'Search staff' } = {}) {
  if (select.multiple || select.hasAttribute('data-staff-picker')) return select;
  select.setAttribute('data-staff-picker', '');
  select.setAttribute('aria-expanded', 'false');
  select.setAttribute('aria-description', 'Type part of a name or open to search staff.');
  function open(seed = '') {
    if (!select.isConnected || select.matches(':disabled')) return;
    dismiss?.();
    select.focus({ preventScroll: true });
    if (!select.isConnected || document.activeElement !== select) return;
    const box = document.createElement('div');
    box.dataset.staffSearch = '';
    box.popover = 'manual';
    box.style.cssText = 'position:fixed;inset:auto;margin:0;padding:6px;box-sizing:border-box;display:flex;flex-direction:column;gap:4px;background:white;color:#172b40;border:1px solid #9bafbe;border-radius:8px;box-shadow:0 6px 24px #13294033;z-index:2147483647;font:normal 14px/1.4 system-ui;text-align:left';
    const input = document.createElement('input');
    input.type = 'search';
    input.placeholder = placeholder;
    input.autocomplete = 'off';
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-label', 'Search staff');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'true');
    input.style.cssText = 'box-sizing:border-box;width:100%;min-width:0;flex:none;height:40px;padding:6px 10px;font-size:16px;color:#172b40;background:white;border:1px solid #57748a;border-radius:4px';
    const list = document.createElement('div');
    list.id = 'gsis-staff-options';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', 'Staff matches');
    list.style.cssText = 'overflow-y:auto;overscroll-behavior:contain;min-height:0';
    input.setAttribute('aria-controls', list.id);
    const status = document.createElement('div');
    status.setAttribute('role', 'status');
    box.append(input, list, status);
    const dialog = select.closest('dialog');
    (dialog || document.body).append(box);
    box.showPopover?.();
    select.setAttribute('aria-expanded', 'true');
    const abort = new AbortController();
    const { signal } = abort;
    function close() {
      if (signal.aborted) return;
      abort.abort();
      observer.disconnect();
      dismiss = undefined;
      select.setAttribute('aria-expanded', 'false');
      if (box.contains(document.activeElement) && select.isConnected) select.focus({ preventScroll: true });
      box.remove();
    }
    dismiss = close;
    function position() {
      const r = select.getBoundingClientRect();
      const view = window.visualViewport;
      const left = view?.offsetLeft || 0, top = view?.offsetTop || 0;
      const width = view?.width || innerWidth, height = view?.height || innerHeight;
      const w = Math.min(Math.max(300, r.width), width - 16);
      const below = top + height - r.bottom - 12, above = r.top - top - 12;
      const up = below < 225 && above > below;
      const h = Math.min(348, height - 16, Math.max(150, up ? above : below));
      box.style.width = w + 'px';
      box.style.maxHeight = h + 'px';
      box.style.left = Math.max(left + 8, Math.min(r.left, left + width - w - 8)) + 'px';
      box.style.top = Math.max(top + 8, Math.min(top + height - h - 8, up ? r.top - box.offsetHeight - 4 : r.bottom + 4)) + 'px';
    }
    let matches = [], active = -1;
    function mark(index) {
      if (active >= 0) list.children[active].style.background = '';
      active = index;
      const row = list.children[index];
      if (!row) return input.removeAttribute('aria-activedescendant');
      row.style.background = '#dceffb';
      input.setAttribute('aria-activedescendant', row.id);
      row.scrollIntoView({ block: 'nearest' });
    }
    function choose(option) {
      if (!select.isConnected || select.matches(':disabled') || !enabled(option) ||
          option.closest('select') !== select) return close();
      const changed = !option.selected;
      option.selected = true;
      close();
      if (changed) {
        select.dispatchEvent(new Event('input', { bubbles: true }));
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    function render() {
      const words = normal(input.value).trim().split(/\s+/);
      const options = Array.from(select.options).filter(enabled);
      const labels = new Set(), repeated = new Set();
      matches = options.filter(option => {
        const label = normal(option.label);
        if (labels.has(label)) repeated.add(label);
        labels.add(label);
        const text = label + ' ' + normal(option.dataset.search || '');
        return words.every(word => text.includes(word));
      });
      active = -1;
      list.replaceChildren(...matches.map((option, index) => {
        const row = document.createElement('div');
        row.id = list.id + '-' + index;
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', String(option.selected));
        row.style.cssText = 'cursor:pointer;white-space:normal;overflow-wrap:anywhere;padding:10px 9px;min-height:40px;box-sizing:border-box;border-radius:4px';
        row.textContent = (option.label || 'Clear selection') +
          (repeated.has(normal(option.label)) ? ' · ' + option.value : '');
        if (option.selected) row.style.fontWeight = '700';
        row.onmousedown = e => e.preventDefault();
        row.onmousemove = () => { if (active !== index) mark(index); };
        row.onclick = () => choose(option);
        return row;
      }));
      status.textContent = matches.length ? '' : 'No matching staff';
      position();
      mark(words[0] ? -1 : matches.indexOf(select.selectedOptions[0]));
      if (active < 0) list.scrollTop = 0;
    }
    const observer = new MutationObserver(() => {
      if (!select.isConnected || !box.isConnected || select.matches(':disabled')) close();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    observer.observe(select, { attributes: true, attributeFilter: ['disabled'] });
    dialog?.addEventListener('close', close, { signal });
    document.addEventListener('pointerdown', e => { if (!box.contains(e.target)) close(); }, { capture: true, signal });
    document.addEventListener('focusin', e => { if (!box.contains(e.target)) close(); }, { signal });
    window.addEventListener('resize', position, { signal });
    window.visualViewport?.addEventListener('resize', position, { signal });
    window.addEventListener('scroll', e => { if (!box.contains(e.target)) position(); }, { capture: true, signal });
    input.oninput = e => { e.stopPropagation(); render(); };
    input.onchange = e => e.stopPropagation();
    input.onkeydown = e => {
      e.stopPropagation();
      if (e.isComposing) return;
      if (e.key === 'Tab') return close();
      if (!['ArrowDown','ArrowUp','Enter','Escape'].includes(e.key)) return;
      e.preventDefault();
      if (e.key === 'Escape') return close();
      if (!matches.length) return;
      if (e.key === 'Enter') {
        if (active >= 0) choose(matches[active]);
        else if (matches.length === 1) choose(matches[0]);
        return;
      }
      mark(e.key === 'ArrowDown' ? (active + 1) % matches.length :
        active <= 0 ? matches.length - 1 : active - 1);
    };
    input.value = seed;
    render();
    input.focus({ preventScroll: true });
  }
  select.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    open();
  });
  select.addEventListener('mousedown', e => { if (e.button === 0) e.preventDefault(); });
  select.addEventListener('click', e => {
    e.preventDefault();
    if (!dismiss) open();
  });
  select.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.isComposing) return;
    const trigger = ['Enter', ' ', 'ArrowDown', 'ArrowUp', 'F4'].includes(e.key);
    if (!trigger && (e.key.length !== 1 || e.altKey)) return;
    e.preventDefault();
    e.stopPropagation();
    open(trigger ? '' : e.key);
  });
  return select;
}
