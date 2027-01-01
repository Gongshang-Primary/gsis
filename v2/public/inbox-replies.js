// Keep unresolved submissions across Inbox navigation in this page only.
// The session and the selected number scope every request. A lookup never
// includes reply content, template fields, or links.
let sessions = new WeakMap();
globalThis.addEventListener?.('gsis-session-ended', () => {
  sessions = new WeakMap();
});

export function replySession(ctx) {
  const { email, role } = ctx.user;
  const previous = sessions.get(ctx);
  if (previous?.current()) return previous;
  previous?.clear();
  const drafts = new Map(),
    pending = new Map();
  const session = {
    drafts,
    pending,
    current: () =>
      !!email &&
      sessions.get(ctx) === session &&
      ctx.user?.email === email &&
      ctx.user.role === role &&
      (role === 'admin' || role === 'power' || (role === 'user' && ctx.rosterInbox === true)),
    clear() {
      drafts.clear();
      pending.clear();
      if (sessions.get(ctx) === session) sessions.delete(ctx);
    },
    forget(phone) {
      drafts.delete(phone);
      pending.delete(phone);
    },
    enter(phone, firstId) {
      const draft = drafts.get(phone);
      const replaced = !!draft?.firstId && !!firstId && draft.firstId !== firstId;
      if (replaced) session.forget(phone);
      session.draft(phone).firstId = firstId || draft?.firstId;
      return replaced;
    },
    draft(phone) {
      if (!drafts.has(phone)) drafts.set(phone, { text: '', template: {}, mode: 'text' });
      return drafts.get(phone);
    },
    start(phone, through, payload, preview) {
      if (!session.current() || pending.has(phone) || !Number.isSafeInteger(through) || through < 1)
        throw Error('Check the conversation before sending another reply.');
      const requestId = crypto.randomUUID();
      const request = {
        payload: structuredClone({ ...payload, phone, through, requestId }),
        lookup: { phone, through, requestId },
        preview,
      };
      pending.set(phone, request);
      return request;
    },
    require(request) {
      if (!session.current() || !request || pending.get(request.lookup.phone) !== request)
        throw Error('This reply review has expired. Open the conversation again.');
    },
    retry(request) {
      session.require(request);
      if (request.status !== 'missing') throw Error('Check the original reply first.');
      request.status = undefined;
      request.retried = true;
      return request.payload;
    },
    finish(request, result, lookup) {
      session.require(request);
      if (lookup && result?.status === 'missing' && !request.id && result.id === undefined) {
        request.status = 'missing';
        return;
      }
      const { id, status } = result || {};
      if (
        !Number.isSafeInteger(id) ||
        id <= request.lookup.through ||
        (request.id && request.id !== id) ||
        !['sending', 'uncertain', 'accepted', 'sent', 'delivered', 'read', 'failed', 'rejected'].includes(
          status,
        )
      )
        throw Error('The reply outcome could not be verified.');
      request.id = id;
      request.status = status;
      if (!['uncertain', 'sending'].includes(status))
        session.release(request, !['failed', 'rejected'].includes(status));
    },
    release(request, clearSubmitted) {
      session.require(request);
      const { phone, name } = request.payload;
      pending.delete(phone);
      const draft = drafts.get(phone);
      if (!draft || !clearSubmitted) return;
      if (name === undefined) draft.text = '';
      else {
        draft.template = {};
        draft.mode = 'text';
      }
    },
  };
  sessions.set(ctx, session);
  return session;
}
