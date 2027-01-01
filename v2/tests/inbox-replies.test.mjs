import test from 'node:test';
import assert from 'node:assert/strict';
import { replySession } from '../public/inbox-replies.js';

const phone = '6581110000';
const account = () => ({ user: { email: 'sample@example.org', role: 'admin' } });
const payload = () => ({ name: 'test', language: 'en', fields: { token: 'original' }, updatedAt: 20 });

test('Only an explicit check reporting no record allows the same request and a private copy of its original fields', () => {
  const replies = replySession(account());
  const draft = replies.draft(phone);
  Object.assign(draft, {
    text: 'Separate note',
    mode: 'template',
    template: { key: 'test:en', values: { token: 'original' } },
  });
  const values = payload(),
    action = replies.start(phone, 10, values, 'Preview');
  const original = structuredClone(action.payload);
  values.fields.token = 'modified';
  assert.throws(() => replies.retry(action), /Check the original/);
  assert.throws(() => replies.finish(action, { status: 'missing' }, false), /verified/);
  assert.throws(() => replies.finish(action, { status: 'missing', id: 14 }, true), /verified/);
  assert.throws(() => replies.finish(action, { status: 'accepted', id: 10 }, true), /verified/);
  replies.finish(action, { status: 'missing' }, true);
  assert.deepEqual(replies.retry(action), original);
  assert.throws(() => replies.retry(action), /Check the original/);
  replies.finish(action, { status: 'sending', id: 14 }, false);
  assert.throws(() => replies.retry(action), /Check the original/);
  assert.throws(() => replies.finish(action, { status: 'missing' }, true), /verified/);
  assert.throws(() => replies.finish(action, { status: 'accepted', id: 77 }, true), /verified/);
  replies.finish(action, { status: 'uncertain', id: 14 }, true);
  assert.throws(() => replies.retry(action), /Check the original/);
  assert.throws(() => replies.start(phone, 14, { text: 'Other' }), /conversation/);
  replies.finish(action, { status: 'read', id: 14 }, true);
  assert.equal(replies.pending.size, 0);
  assert.equal(draft.text, 'Separate note');
  assert.deepEqual(draft.template, {});
  assert.equal(draft.mode, 'text');
});

test('Failed and rejected replies keep the text and the template draft, including a second number', () => {
  for (const status of ['failed', 'rejected']) {
    const replies = replySession(account());
    const draft = replies.draft(phone);
    draft.text = 'Keep me';
    draft.template = { key: 'hello:en', values: { name: 'Keep me too' } };
    const other = replies.draft('6582220000');
    other.text = 'Another conversation';
    const request = replies.start(phone, 1, { text: draft.text }, draft.text);
    replies.finish(request, { id: 2, status }, false);
    assert.equal(draft.text, 'Keep me');
    assert.equal(draft.template.values.name, 'Keep me too');
    assert.equal(other.text, 'Another conversation');
    assert.equal(replies.pending.size, 0);
  }
});

test('A changed account, role or duty assignment cannot reuse another pending identity or stored fields', () => {
  for (const change of [
    (ctx) => (ctx.user.email = 'other@example.org'),
    (ctx) => (ctx.user.role = 'admin'),
    (ctx) => (ctx.rosterInbox = false),
  ]) {
    const ctx = { user: { ...account().user, role: 'user' }, rosterInbox: true };
    const prior = replySession(ctx);
    prior.draft(phone).text = 'Private';
    const action = prior.start(phone, 7, payload(), 'Preview');
    prior.finish(action, { status: 'missing' }, true);
    change(ctx);
    assert.equal(prior.current(), false);
    assert.throws(() => prior.retry(action), /expired/);
    const next = replySession(ctx);
    assert.equal(prior.drafts.size, 0);
    assert.equal(prior.pending.size, 0);
    assert.equal(next.pending.size, 0);
    assert.equal(next.draft(phone).text, '');
  }
});

test('Reusing a number after deletion starts a fresh draft and invalidates earlier references', () => {
  const replies = replySession(account());
  replies.enter(phone, 1);
  replies.draft(phone).text = 'Private';
  const action = replies.start(phone, 10, payload(), 'Preview');
  assert.equal(replies.enter(phone, 1), false);
  assert.equal(replies.enter(phone, 30), true);
  assert.equal(replies.draft(phone).text, '');
  assert.throws(() => replies.require(action), /expired/);
});

test('A role without a signed in identity cannot resume a conversation',()=>{
  const ctx={user:{role:'power'}};
  const prior=replySession(ctx);
  assert.equal(prior.current(),false);
  ctx.user.email='router@example.test';
  const current=replySession(ctx);
  assert.equal(current.current(),true);
  assert.notEqual(prior,current);
  assert.equal(prior.current(),false);
  assert.equal(current.pending.size,0);
});
