import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Cache } from '../src/app/cache';
import { Entry, Snapshot, TicketFile, User } from '../src/app/models';

const user: User = { id: 'alice', name: 'Alice', email: 'a@test.invalid' };
const trip: Entry = {
  id: 'trip',
  kind: 'trip',
  tripId: null,
  ownerId: user.id,
  version: 1,
  deleted: false,
  body: { name: 'Holiday' },
  createdAt: '',
  updatedAt: '',
};
const plan: Entry = { ...trip, id: 'plan', kind: 'plan', tripId: 'trip', body: { title: 'Train' } };
const file: TicketFile = {
  id: 'ticket',
  tripId: 'trip',
  planId: 'plan',
  name: 'ticket.pdf',
  size: 8,
  mediaType: 'application/pdf',
};
const bytes = new Blob(['%PDF-1.4']);
const snapshot: Snapshot = {
  records: [trip, plan],
  members: [],
  activity: [],
  serverTime: 'now',
  attachments: [file],
};
async function setup() {
  const name = crypto.randomUUID(),
    cache = new Cache(name);
  await cache.setMeta('lastUser', user);
  await cache.reconcile(user.id, snapshot);
  return { name, cache };
}
test('offline bytes persist across reopen, stay user-scoped and cannot return after logout', async () => {
  const { name, cache } = await setup();
  await cache.saveTicket(user.id, file, bytes);
  const reopened = new Cache(name);
  assert.equal(await (await reopened.ticket(user.id, file.id))?.text(), '%PDF-1.4');
  assert.deepEqual(await reopened.savedTickets('bob'), []);
  assert.equal(await reopened.ticket('bob', file.id), undefined);
  await reopened.setMeta('lastUser', { ...user, id: 'bob' });
  assert.equal(await reopened.ticket(user.id, file.id), undefined);
  await reopened.setMeta('lastUser', user);
  await reopened.forget(user.id);
  await assert.rejects(() => cache.saveTicket(user.id, file, bytes), /access changed/);
  assert.equal(await reopened.ticket(user.id, file.id), undefined);
  assert.deepEqual(await reopened.savedTickets(user.id), []);
});
test('sync purges deleted tickets and revoked trips, even with a pending local plan edit', async () => {
  const { cache } = await setup();
  await cache.saveTicket(user.id, file, bytes);
  await cache.reconcile(user.id, { ...snapshot, attachments: [] });
  assert.equal(await cache.ticket(user.id, file.id), undefined);
  await cache.reconcile(user.id, snapshot);
  await cache.saveTicket(user.id, file, bytes);
  await cache.save(user, { ...plan, body: { title: 'Unsent edit' } });
  await cache.reconcile(user.id, { ...snapshot, records: [], attachments: [] });
  assert.deepEqual(await cache.savedTickets(user.id), []);
  assert.match((await cache.pending(user.id))[0].error!, /access is unavailable/);
  await assert.rejects(() => cache.saveTicket(user.id, file, bytes), /access changed/);
});
test('removing only an offline copy preserves shared metadata; deleting its plan prevents late saves', async () => {
  const { cache } = await setup();
  await cache.saveTicket(user.id, file, bytes);
  await cache.removeTicket(user.id, file.id);
  assert.equal((await cache.meta<TicketFile[]>(`attachments:${user.id}`))?.length, 1);
  await cache.saveTicket(user.id, file, bytes);
  await cache.save(user, { ...plan, deleted: true });
  assert.equal(await cache.ticket(user.id, file.id), undefined);
  await assert.rejects(() => cache.saveTicket(user.id, file, bytes), /access changed/);
});
test('incomplete downloads never receive a saved-offline record', async () => {
  const { cache } = await setup();
  await assert.rejects(() => cache.saveTicket(user.id, file, new Blob(['bad'])), /incomplete/);
  assert.deepEqual(await cache.savedTickets(user.id), []);
});
test('version-one upgrade preserves cached records and outbox', async () => {
  const name = crypto.randomUUID();
  const old = await openDB(name, 1, {
    upgrade(db) {
      db.createObjectStore('records', { keyPath: ['userId', 'id'] }).createIndex('user', 'userId');
      db.createObjectStore('outbox', { keyPath: ['userId', 'operationId'] }).createIndex(
        'user',
        'userId',
      );
      db.createObjectStore('meta');
    },
  });
  await old.put('records', { userId: user.id, id: plan.id, entry: plan });
  await old.put('outbox', {
    userId: user.id,
    operationId: 'op',
    sequence: 1,
    operation: { id: plan.id },
  });
  old.close();
  const cache = new Cache(name);
  assert.equal((await cache.records(user.id))[0].id, plan.id);
  assert.equal((await cache.pending(user.id))[0].operationId, 'op');
  assert.deepEqual(await cache.savedTickets(user.id), []);
});
