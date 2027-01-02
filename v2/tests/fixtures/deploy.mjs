// Exercise the real review endpoint in workflows that do not change any bookings.
import assert from 'node:assert/strict';

export function reviewedAction(store, user, action, body, locks) {
  if (action === 'publish') {
    const target = { ...body, operationId: crypto.randomUUID() };
    const review = store.apply(user, 'publication-review', target);
    assert.equal(review.venueReview.count, 0);
    body = { ...target, ...review };
  }
  return store.apply(user, action, body, locks);
}

export async function reviewDraft(post, { id, revision }) {
  const target = { id, revision, operationId: crypto.randomUUID() };
  const review = await post('publication-review', target);
  assert.equal(review.venueReview.count, 0);
  return { ...target, ...review };
}
