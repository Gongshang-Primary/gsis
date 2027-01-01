// Compare the exact receipt text, including the previous state on an edit.
// Do this before allocating a pending receipt or running any write.
export function reportPayload({revision,absenceEntry:input,before}) {
  const payload=JSON.stringify([revision,input,before]);
  const noteEdit=editsGeneralNote(input);
  const extended=Array.isArray(input.ids) || input.plan || input.aliases ||
    input.generalNotes || input.instructions || noteEdit || before?.plan;
  return payload.length <= (extended ? 524288 : 4096) ? payload : null;
}

export const editsGeneralNote=input=>Object.hasOwn(input,'id') && Object.hasOwn(input,'generalNote');
