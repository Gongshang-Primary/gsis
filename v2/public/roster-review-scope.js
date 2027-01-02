// The review stays scoped while choosing dates, confirming relief and
// receiving live changes. Only the server grants access to each day's draft.
export function inReview({reviewDate,reviewUntil=reviewDate},date) {
  return typeof date==='string' && !!reviewDate && date>=reviewDate && date<=reviewUntil;
}

export function validReview({reviewDate,reviewUntil=reviewDate}) {
  const valid=value=>typeof value==='string' && /^20\d\d-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value;
  return valid(reviewDate) && valid(reviewUntil) && reviewUntil>=reviewDate;
}
