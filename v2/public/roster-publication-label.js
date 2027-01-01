// Ordinals change when a reader cannot see intervening releases. Use the
// immutable identifier and the publication transaction's server clock.
export function publicationLabel({id,publishedAt}) {
  const clock = Number.isSafeInteger(publishedAt) && publishedAt > 0 && Number.isFinite(new Date(publishedAt).getTime())
    ? new Date(publishedAt).toLocaleString('en-SG',{timeZone:'Asia/Singapore'}) + ' SGT' : 'Time unverified';
  return 'Publication ' + id + ' · ' + clock;
}
