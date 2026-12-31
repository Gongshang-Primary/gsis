import { expect } from '@playwright/test';

// Test rendered glyph bounds. Hiding a scrollbar alone can still clip a subscript.
export async function checkEquationLayout(formulas) {
  const sizes = await formulas.evaluateAll(nodes => nodes.map(math => {
    const box = math.closest('.school-math') || math;
    const content = math.querySelector('mrow').getBoundingClientRect();
    const outer = box.getBoundingClientRect();
    const glyphs = math.querySelectorAll('mi, mn, mo');
    const bounds = Array.from(glyphs, node => node.getBoundingClientRect());
    const left = glyphs[0].getBoundingClientRect().left - outer.left;
    box.scrollLeft = box.scrollWidth;
    const right = outer.right - glyphs[glyphs.length - 1].getBoundingClientRect().right;
    box.scrollLeft = 0;
    return {
      label: math.getAttribute('aria-label'),
      left, right,
      top: Math.min(content.top, ...bounds.map(r => r.top)) - outer.top,
      bottom: outer.top + box.clientHeight - Math.max(content.bottom, ...bounds.map(r => r.bottom)),
      overflow: box.scrollHeight - box.clientHeight,
      horizontal: box.scrollWidth - box.clientWidth,
      scroll: getComputedStyle(box).overflowX,
    };
  }));
  expect(sizes.length).toBeGreaterThan(0);
  for (const size of sizes) {
    expect(size.overflow, size.label).toBe(0);
    expect(Math.min(size.left, size.right), size.label).toBeGreaterThanOrEqual(-1);
    expect(Math.min(size.top, size.bottom), size.label).toBeGreaterThanOrEqual(4);
    if (size.horizontal > 1) expect(size.scroll, size.label).toMatch(/^(auto|scroll)$/);
  }
}

// Double text independently of device scale, including fixed-size labels.
// Long expressions may scroll inside their own wrapper, never the whole panel.
export async function checkLargeEquations(page, containers) {
  await page.evaluate(() => {
    const elements = [...document.querySelectorAll('*')].filter(node => node instanceof HTMLElement);
    const sizes = elements.map(node => parseFloat(getComputedStyle(node).fontSize));
    elements.forEach((node, i) => node.style.fontSize = (sizes[i] * 2) + 'px');
  });
  for (const width of [320, 360, 960]) {
    await page.setViewportSize({ width, height: 800 });
    await checkEquationLayout(containers.locator('math'));
    const overflow = await containers.evaluateAll(nodes => nodes
      .filter(node => node.scrollWidth > node.clientWidth + 1)
      .map(node => node.className || node.tagName));
    expect(overflow, 'Overflow at ' + width + 'px').toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
}
