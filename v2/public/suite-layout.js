import { layout, viewer } from './layout.js';
import { button, el } from './ui.js';

export function mount(root, ctx) {
  const bar = document.querySelector('#suite-actions');
  const modes = el('div', null, 'layout-modes');
  const routes = el('div', null, 'layout-routes');
  const graphics = el('div', null, 'layout-graphics');
  const mapTools = el('div', null, 'layout-map-tools');
  bar.append(modes, routes, graphics, mapTools);
  let current;
  function show(mode) {
    current?.destroy();
    root.replaceChildren();
    for (const group of [routes, graphics, mapTools]) group.replaceChildren();
    modes.replaceChildren(
      ...['Campus map', '3D'].map((name) => {
        const b = button(name, () => show(name), mode === name ? 'primary' : '');
        b.setAttribute('aria-pressed', String(name === mode));
        return b;
      }),
    );
    current = (mode === 'Campus map' ? layout : viewer)(root, {
      ...ctx,
      mapTools,
      mountViewerTools: (paths) => paths?.mountToolbar?.(routes, graphics),
      go: () => show('Campus map'),
      plan: ctx.plan || { name: 'Campus', revision: 1, venues: [] },
    });
  }
  show(ctx.plan ? 'Campus map' : '3D');
  return {
    destroy() {
      current?.destroy();
      for (const group of [modes, routes, graphics, mapTools]) group.remove();
    },
  };
}
