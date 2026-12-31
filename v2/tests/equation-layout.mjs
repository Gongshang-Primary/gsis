import { expect } from '@playwright/test';

// Test rendered glyph bounds. Hiding a scrollbar alone can still clip a subscript.
export async function checkEquationLayout(formulas) {
  const sizes = await formulas.evaluateAll(nodes => nodes.map(math => {
    const box = math.closest('.school-math') || math;
    const content = math.querySelector('mrow').getBoundingClientRect();
    const outer = box.getBoundingClientRect();
    return {
      label: math.getAttribute('aria-label'),
      top: content.top - outer.top,
      bottom: outer.top + box.clientHeight - content.bottom,
      overflow: box.scrollHeight - box.clientHeight,
      horizontal: box.scrollWidth - box.clientWidth,
      scroll: getComputedStyle(box).overflowX,
    };
  }));
  expect(sizes.length).toBeGreaterThan(0);
  for (const size of sizes) {
    expect(size.overflow, size.label).toBe(0);
    expect(Math.min(size.top, size.bottom), size.label).toBeGreaterThanOrEqual(4);
    if (size.horizontal > 1) expect(size.scroll, size.label).toMatch(/^(auto|scroll)$/);
  }
}
