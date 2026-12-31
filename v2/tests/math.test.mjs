import test from 'node:test';
import assert from 'node:assert/strict';
import { math, equation } from '../public/math.js';
import { pages } from '../public/roster-home.js';

test('Native equations preserve subscripts, decimal operands and escape user content', () => {
  const eq = equation('<img>', 'Tᵢ = 1.25 × 2');
  assert.match(eq, /<msub><mi>T<\/mi><mi>i<\/mi><\/msub>/);
  assert.match(eq, /<mn>1.25<\/mn>/);
  assert.doesNotMatch(eq + math('</math><script>'), /<img|<script/);
});
test('Shared planning takes the primary STAPLER position across roles', () => {
  for (const admin of [false, true]) {
    const list = pages(admin, admin, admin, admin, admin);
    assert.equal(list.find(x => x.key === 'Stapler').primary, true);
    assert.equal(list.find(x => x.key === 'Download').primary, false);
  }
});
