// Keep one request for the lifetime of the confirmation, including a
// retry when the server committed but the first reply never arrived.
export function confirmPublication(dialog, ctx, label, target, success) {
  const request = { ...structuredClone(target), operationId: crypto.randomUUID() };
  dialog.submit(label, async () => {
    const result = await ctx.mutate(label.toLowerCase(), request);
    if (!result?.publicationReplay) return ctx.status(success);
    const edition = 'Edition ' + result.publicationReceipt.edition;
    if (result.publicationCurrent) ctx.status(edition + ' was already published. No duplicate created.');
    else ctx.status(edition + ' was published earlier. A newer edition remains live.');
  });
}
