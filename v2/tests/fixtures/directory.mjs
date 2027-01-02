import { DatabaseSync } from 'node:sqlite';
import { Store } from '../../server/store.mjs';
import { Contacts } from '../../server/contacts.mjs';

export const admin = { role: 'admin', email: 'planner@gsps.edu.sg' };
export const teacher = { role: 'user', email: 'teacher@gsps.edu.sg' };
export const id = () => crypto.randomUUID();

export function directory(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {
    exec(query, ...args) {
      const all = db.prepare(query).all(...args);
      all.toArray = () => all.slice();
      return all;
    },
  };
  function transaction(fn) {
    db.exec('BEGIN');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  const store = new Store(sql);
  const source = new Contacts(sql, store, { ADMIN_EMAILS: admin.email + ',second@gsps.edu.sg' });
  const deploy = (action, body, who = admin) =>
    transaction(() => store.apply(who, action, { expectedActor: who.email, ...body }));
  const contact = (action, body, who = admin) =>
    transaction(() =>
      source.run(who, action, body && { requestId: id(), expectedActor: who.email, ...body }),
    );
  const refresh = (p, independent = false) =>
    transaction(() =>
      source.refreshTeachers(admin, {
        planId: p.id,
        expectedActor: admin.email,
        independent,
      }),
    );
  const target = (p) => ({ id: p.id, revision: p.revision });
  const request = (p, edition) => {
    const body = { operationId: id(), ...(edition ? { edition } : target(p)) };
    return { ...body, ...deploy('publication-review', body) };
  };
  const publish = (req) => deploy(req.edition ? 'republish' : 'publish', req);
  const change = (p, values) =>
    deploy('teachers', { ...target(p), edits: [{ id: p.teachers[0].id, values }] }).plans.find(
      (r) => r.id === p.id,
    );
  const make = (name = 'First term') => deploy('create', { name }).plans.at(-1);
  const add = () => contact('add-contact', { name: 'Monday', email: teacher.email, status: 'Active' });
  const link = (p) => {
    const [entry] = refresh(p, true).contacts;
    return deploy('link-teacher', {
      ...target(p),
      contactId: entry.id,
      expectedName: entry.name,
      expectedBasicName: entry.basicName,
      expectedStatus: entry.status,
      basicName: entry.basicName,
    }).plans.find((r) => r.id === p.id);
  };
  function initial() {
    add();
    const linked = link(make());
    const first = publish(request(linked));
    const current = first.plans[0];
    const draft = deploy('duplicate', { ...target(current), name: 'Next term' }).plans[1];
    const row = draft.teachers[0];
    const diy = (value, expected = '', field = 'Preferred Name', requestId = id()) =>
      contact(
        'save-diy',
        {
          requestId,
          changes: [{ id: row.id, field, expected, value }],
        },
        teacher,
      );
    return { current, draft, row, diy, edition: first.publicationReceipt.edition };
  }
  return {
    db,
    sql,
    store,
    source,
    deploy,
    contact,
    refresh,
    target,
    request,
    publish,
    change,
    make,
    add,
    link,
    initial,
  };
}
