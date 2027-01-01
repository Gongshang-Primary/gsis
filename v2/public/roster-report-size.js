// Preserve the original request format so existing receipt IDs can replay.
// Do this before allocating a pending receipt or running any write.
export function reportPayload({revision,absenceEntry:input,before}) {
  const payload=JSON.stringify([revision,input,before]);
  const noteEdit=editsGeneralNote(input);
  const extended=Array.isArray(input.ids) || input.plan || input.aliases ||
    input.generalNotes || input.instructions || noteEdit || before?.plan;
  return payload.length <= (extended ? 524288 : 4096) ? payload : null;
}

export const editsGeneralNote=input=>Object.hasOwn(input,'id') && Object.hasOwn(input,'generalNote');

// The receipt stores the request string a second time inside JSON, plus the
// resulting records. An empty result is a lower bound for local preflight.
// Measure the stored UTF8 bytes, including escaping and repeated notes.
export function reportReceipt(payload, expected) {
  const receipt=JSON.stringify({payload,expected});
  return new TextEncoder().encode(receipt).length<=1500000 ? receipt : null;
}

export function reportSizeWarning(input, local=false) {
  const outcome=local ? 'Nothing was sent.' : 'Nothing was saved for any teacher or date.';
  const retry=input.cancel ? 'Select fewer reports and review each group before deleting.' :
    'Your entries remain in this form. Shorten notes or select fewer teachers or dates and review again. '+
    'A successful save clears the form. Check the receipt before entering another group.';
  return 'Report too large. '+outcome+' '+retry;
}
