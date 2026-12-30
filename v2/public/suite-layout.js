import { layout, viewer } from './layout.js';
import { button, el } from './ui.js';
export function mount(root, ctx) {
  const tools = el('div', null, 'toolbar'),
    content = el('div');
  root.append(tools, content);
  let current;
  function show(mode) {
    current?.destroy();
    content.replaceChildren();
    tools.replaceChildren(
      ...['Campus map', '3D'].map((name) => button(name, () => show(name), mode === name ? 'primary' : '')),
    );
    current = (mode === 'Campus map' ? layout : viewer)(content, {
      ...ctx,
      go: () => show('Campus map'),
      plan: ctx.plan || { name: 'Campus', revision: 1, venues: [] },
    });
  }
  show(ctx.plan ? 'Campus map' : '3D');
  return { destroy: () => current?.destroy() };
}
