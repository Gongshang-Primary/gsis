export function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
export function button(label, action, cls) {
  const b = el('button', label, cls);
  b.type = 'button';
  b.onclick = action;
  return b;
}
export function modal(title, wide = false) {
  const dialog = el('dialog', null, wide ? 'wide' : '');
  dialog.setAttribute('aria-label', title);
  const form = el('form'),
    error = el('p', null, 'error'),
    actions = el('div', null, 'buttons');
  error.setAttribute('role', 'alert');
  const close = () => dialog.close();
  const cancel = button('Close', close);
  actions.append(cancel);
  form.append(el('h2', title), error, actions);
  dialog.append(form);
  document.body.append(dialog);
  dialog.onclose = () => dialog.remove();
  form.onsubmit = (e) => e.preventDefault();
  const add = (...nodes) => error.before(...nodes);
  function field(label, value = '', type = 'text') {
    const wrapper = el('label', label),
      input = el('input');
    input.type = type;
    input.value = value;
    wrapper.append(input);
    add(wrapper);
    return input;
  }
  function submit(label, fn, cancelLabel = 'Cancel') {
    cancel.textContent = cancelLabel;
    const send = el('button', label, 'primary');
    actions.append(send);
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (send.disabled) return;
      for (const control of actions.children) control.disabled = true;
      dialog.oncancel = (e) => e.preventDefault();
      try {
        await fn();
        close();
      } catch (err) {
        error.textContent = err.message;
      } finally {
        for (const control of actions.children) control.disabled = false;
        dialog.oncancel = null;
      }
    };
    return send;
  }
  return { add, close, field, submit, error, actions, show: () => dialog.showModal() };
}

export function alias(email) {
  const name = String(email || '')
    .split('@')[0]
    .replaceAll('.', ' ')
    .toLowerCase();
  return name.replace(/(^| )\p{L}/gu, (initial) => initial.toUpperCase());
}

const abilityNames = { HA: 'Higher Ability', MA: 'Middle Ability', LA: 'Lower Ability' };
export function formClassLabel(name, source, level) {
  const label = el('strong', name);
  const code = source?.levels[Number(level.slice(1)) - 1];
  if (Object.hasOwn(abilityNames, code)) {
    const pill = el('span', code, 'class-ability');
    pill.dataset.ability = code;
    pill.title = abilityNames[code];
    pill.setAttribute('aria-label', pill.title);
    label.append(' ', pill);
  }
  return label;
}
