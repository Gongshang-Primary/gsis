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
        const active = name === mode;
        const select = () => {
          // Keep the active camera, route and map zoom. Allow retry after a failed load.
          if (!active || (name === '3D' && !root.querySelector('.campus-viewer'))) show(name);
          else current.update();
        };
        const b = button(name, select, active ? 'primary' : '');
        b.setAttribute('aria-pressed', String(active));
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
