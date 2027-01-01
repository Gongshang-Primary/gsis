// HTML maxlength and JavaScript string length both count UTF16 units.
// This field limit is independent of the aggregate command and receipt limits.
export const reportNoteLimit=8000;
export const reportStorageBytes=1500000;
export const validReportNote=value=>typeof value==='string' && value.length<=reportNoteLimit;

// Preserve the original request format so existing receipt IDs can replay.
// Do this before allocating a pending receipt or running any write.
export function reportPayload({revision,absenceEntry:input,before}) {
  const payload=JSON.stringify([revision,input,before]);
  const extended=Array.isArray(input.ids) || input.plan || input.aliases ||
    input.generalNotes || input.instructions || input.proposals || Object.hasOwn(input,'generalNote') || before?.generalNote || before?.plan;
  return payload.length <= (extended ? 524288 : 4096) ? payload : null;
}

export const editsGeneralNote=input=>Object.hasOwn(input,'id') && Object.hasOwn(input,'generalNote');

// The receipt stores the request string a second time inside JSON, plus the
// resulting records. An empty result is a lower bound for local preflight.
// Measure the stored UTF8 bytes, including escaping and repeated notes.
export function reportReceipt(payload, expected, peerDates) {
  // One common note can expand to 366 escaped copies. Stop measuring at
  // the byte budget. Keep the request string intact for retries. Only
  // affected dates need a private refresh hint in the receipt wrapper.
  const encoder=new TextEncoder();
  const empty=JSON.stringify({payload,...(peerDates?.length && {peerDates}),expected:[]});
  let bytes=encoder.encode(empty).length;
  if (bytes>reportStorageBytes) return null;
  if (!expected.length) return empty;
  const rows=[];
  for (const row of expected) {
    const text=JSON.stringify(row);
    bytes+=encoder.encode(text).length+(rows.length ? 1 : 0);
    if (bytes>reportStorageBytes) return null;
    rows.push(text);
  }
  return empty.slice(0,-2)+rows.join(',')+']}';
}

export function reportSizeWarning(input, local=false) {
  const outcome=local ? 'Nothing was sent.' : 'Nothing was saved for any teacher or date.';
  const retry=input.cancel ? 'Select fewer reports and review each group before deleting.' :
    'Your entries remain in this form. Shorten notes or select fewer teachers or dates and review again. '+
    'A successful save clears the form. Check the receipt before entering another group.';
  return 'Report too large. '+outcome+' '+retry;
}
