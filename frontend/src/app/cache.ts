import { DBSchema, IDBPDatabase, openDB } from 'idb';
import {
  Entry,
  Member,
  Operation,
  Pending,
  Snapshot,
  User,
  TicketFile,
  SavedTicket,
} from './models';

interface CacheSchema extends DBSchema {
  records: {
    key: [string, string];
    value: { userId: string; id: string; entry: Entry };
    indexes: { user: string };
  };
  outbox: { key: [string, string]; value: Pending; indexes: { user: string } };
  meta: { key: string; value: any };
  tickets: { key: [string, string]; value: SavedTicket; indexes: { user: string } };
  ticketBytes: { key: [string, string]; value: Blob };
}
export class Cache {
  private db: Promise<IDBPDatabase<CacheSchema>>;
  constructor(name = 'moneymate-v1') {
    this.db = openDB<CacheSchema>(name, 2, {
      upgrade(db, oldVersion) {
        if (oldVersion < 1) {
          const r = db.createObjectStore('records', { keyPath: ['userId', 'id'] });
          r.createIndex('user', 'userId');
          const o = db.createObjectStore('outbox', { keyPath: ['userId', 'operationId'] });
          o.createIndex('user', 'userId');
          db.createObjectStore('meta');
        }
        if (oldVersion < 2) {
          db.createObjectStore('tickets', { keyPath: ['userId', 'id'] }).createIndex(
            'user',
            'userId',
          );
          db.createObjectStore('ticketBytes');
        }
      },
      blocking: () => {
        void this.db.then((db) => db.close());
      },
      blocked: () => {
        if (typeof window !== 'undefined')
          window.dispatchEvent(new Event('moneymate-storage-blocked'));
      },
    });
  }
  async meta<T>(key: string): Promise<T | undefined> {
    return (await this.db).get('meta', key);
  }
  async setMeta(key: string, value: any) {
    return (await this.db).put('meta', value, key);
  }
  async deleteMeta(key: string) {
    return (await this.db).delete('meta', key);
  }
  async records(user: string) {
    return (await (await this.db).getAllFromIndex('records', 'user', user)).map((r) => r.entry);
  }
  async pending(user: string) {
    return (await (await this.db).getAllFromIndex('outbox', 'user', user)).sort(
      (a, b) => a.sequence - b.sequence,
    );
  }
  async savedTickets(user: string) {
    return (await this.db).getAllFromIndex('tickets', 'user', user);
  }
  async saveTicket(user: string, file: TicketFile, blob: Blob) {
    if (blob.size !== file.size || blob.size > 5 * 1024 * 1024 || blob.size < 1)
      throw Error('The ticket download was incomplete. Try saving it again.');
    const tx = (await this.db).transaction(
      ['tickets', 'ticketBytes', 'records', 'meta'],
      'readwrite',
    );
    const current = await tx.objectStore('meta').get('lastUser');
    const plan = await tx.objectStore('records').get([user, file.planId]);
    const trip = await tx.objectStore('records').get([user, file.tripId]);
    const manifest: TicketFile[] = (await tx.objectStore('meta').get(`attachments:${user}`)) || [];
    if (
      current?.id !== user ||
      !plan ||
      plan.entry.deleted ||
      !trip ||
      trip.entry.deleted ||
      plan.entry.tripId !== file.tripId ||
      !manifest.some(
        (f) =>
          f.id === file.id &&
          f.planId === file.planId &&
          f.tripId === file.tripId &&
          f.size === file.size &&
          f.mediaType === file.mediaType,
      )
    ) {
      await tx.done;
      throw Error('Ticket access changed. Sync the trip before saving it.');
    }
    const saved = await tx.objectStore('tickets').index('user').getAll(user);
    if (
      saved.filter((t) => t.id !== file.id).reduce((sum, t) => sum + t.file.size, 0) + blob.size >
      100 * 1024 * 1024
    ) {
      await tx.done;
      throw Error(
        'Offline tickets use up to 100 MiB per account on this device. Remove an offline copy first.',
      );
    }
    await tx
      .objectStore('tickets')
      .put({ userId: user, id: file.id, file, savedAt: new Date().toISOString() });
    await tx.objectStore('ticketBytes').put(blob, [user, file.id]);
    await tx.done;
  }
  async ticket(user: string, id: string): Promise<Blob | undefined> {
    const tx = (await this.db).transaction(['tickets', 'ticketBytes', 'records', 'meta']);
    if ((await tx.objectStore('meta').get('lastUser'))?.id !== user) return undefined;
    const saved = await tx.objectStore('tickets').get([user, id]);
    if (!saved) return undefined;
    const plan = await tx.objectStore('records').get([user, saved.file.planId]);
    const trip = await tx.objectStore('records').get([user, saved.file.tripId]);
    if (!plan || plan.entry.deleted || !trip || trip.entry.deleted) return undefined;
    return tx.objectStore('ticketBytes').get([user, id]);
  }
  async removeTicket(user: string, id: string) {
    const tx = (await this.db).transaction(['tickets', 'ticketBytes'], 'readwrite');
    await tx.objectStore('tickets').delete([user, id]);
    await tx.objectStore('ticketBytes').delete([user, id]);
    await tx.done;
  }
  async save(user: User, entry: Entry) {
    return this.saveBatch(user, [entry]);
  }
  async saveBatch(user: User, entries: Entry[]) {
    const db = await this.db,
      tx = db.transaction(['records', 'outbox', 'meta', 'tickets', 'ticketBytes'], 'readwrite');
    for (const entry of entries) {
      const previous = await tx.objectStore('records').get([user.id, entry.id]);
      if (
        (entries.length > 1 || entry.kind === 'trip') &&
        entry.version !== (previous?.entry.version || 0)
      ) {
        tx.abort();
        await tx.done.catch(() => {});
        throw Error('Records changed. Reopen the editor and review the current values.');
      }
      const baseVersion = previous?.entry.version || 0;
      const operation: Operation = {
        operationId: crypto.randomUUID(),
        id: entry.id,
        kind: entry.kind,
        tripId: entry.tripId,
        baseVersion,
        deleted: entry.deleted,
        body: entry.body,
      };
      const sequence = ((await tx.objectStore('meta').get('sequence')) || 0) + 1;
      await tx.objectStore('meta').put(sequence, 'sequence');
      const local = { ...entry, version: baseVersion + 1 };
      await tx.objectStore('records').put({ userId: user.id, id: entry.id, entry: local });
      if (entry.deleted && ['trip', 'plan'].includes(entry.kind))
        for (const saved of await tx.objectStore('tickets').index('user').getAll(user.id))
          if (saved.file.planId === entry.id || saved.file.tripId === entry.id) {
            await tx.objectStore('tickets').delete([user.id, saved.id]);
            await tx.objectStore('ticketBytes').delete([user.id, saved.id]);
          }
      await tx
        .objectStore('outbox')
        .put({ userId: user.id, operationId: operation.operationId, operation, sequence });
      if (entry.kind === 'trip' && !previous) {
        const participant: Entry = {
          id: entry.body['ownerParticipantId'],
          kind: 'participant',
          ownerId: user.id,
          tripId: entry.id,
          version: 1,
          deleted: false,
          body: { name: entry.body['ownerName'] },
          createdAt: entry.createdAt,
          updatedAt: entry.updatedAt,
        };
        await tx
          .objectStore('records')
          .put({ userId: user.id, id: participant.id, entry: participant });
      }
    }
    await tx.done;
  }
  async confirm(user: string, pending: Pending, server: Entry) {
    const tx = (await this.db).transaction(['outbox', 'records'], 'readwrite');
    await tx.objectStore('outbox').delete([user, pending.operationId]);
    const remaining = await tx.objectStore('outbox').index('user').getAll(user);
    if (!remaining.some((p) => p.operation.id === server.id))
      await tx.objectStore('records').put({ userId: user, id: server.id, entry: server });
    await tx.done;
  }
  async fail(p: Pending, error: string, server?: Entry) {
    await (await this.db).put('outbox', { ...p, error, server });
  }
  async reconcile(user: string, snapshot: Snapshot) {
    const tx = (await this.db).transaction(
      ['records', 'outbox', 'meta', 'tickets', 'ticketBytes'],
      'readwrite',
    );
    const pending = await tx.objectStore('outbox').index('user').getAll(user);
    const protectedIds = new Set(pending.map((p) => p.operation.id));
    const allowedTrips = new Set(
      snapshot.records.filter((e) => e.kind === 'trip').map((e) => e.id),
    );
    const pendingTrips = new Set(
      pending
        .filter((p) => p.operation.kind === 'trip' && p.operation.baseVersion === 0 && !p.error)
        .map((p) => p.operation.id),
    );
    for (const local of await tx.objectStore('records').index('user').getAll(user)) {
      const trip = local.entry.kind === 'trip' ? local.id : local.entry.tripId;
      if (trip && !allowedTrips.has(trip) && !pendingTrips.has(trip)) {
        await tx.objectStore('records').delete([user, local.id]);
        for (const p of pending.filter((p) => p.operation.id === local.id))
          await tx.objectStore('outbox').put({
            ...p,
            error:
              'Trip access is unavailable. Your draft is retained for copying; it cannot be uploaded.',
          });
      } else if (!protectedIds.has(local.id) && !snapshot.records.some((e) => e.id === local.id))
        await tx.objectStore('records').delete([user, local.id]);
    }
    for (const entry of snapshot.records)
      if (!protectedIds.has(entry.id))
        await tx.objectStore('records').put({ userId: user, id: entry.id, entry });
    await tx.objectStore('meta').put(snapshot.members, `members:${user}`);
    await tx.objectStore('meta').put(snapshot.activity, `activity:${user}`);
    await tx.objectStore('meta').put(snapshot.serverTime, `lastSync:${user}`);
    const plans = new Set(
      snapshot.records.filter((e) => e.kind === 'plan' && !e.deleted).map((e) => e.id),
    );
    const manifest: TicketFile[] = (
      snapshot.attachments ??
      (await tx.objectStore('meta').get(`attachments:${user}`)) ??
      []
    ).filter((f: TicketFile) => plans.has(f.planId) && allowedTrips.has(f.tripId));
    await tx.objectStore('meta').put(manifest, `attachments:${user}`);
    for (const saved of await tx.objectStore('tickets').index('user').getAll(user)) {
      if (
        !manifest.some(
          (f) =>
            f.id === saved.id && f.planId === saved.file.planId && f.tripId === saved.file.tripId,
        )
      ) {
        await tx.objectStore('tickets').delete([user, saved.id]);
        await tx.objectStore('ticketBytes').delete([user, saved.id]);
      }
    }
    await tx.done;
  }
  async resolve(user: string, id: string, server?: Entry) {
    const tx = (await this.db).transaction(['outbox', 'records'], 'readwrite');
    for (const p of await tx.objectStore('outbox').index('user').getAll(user))
      if (p.operation.id === id) await tx.objectStore('outbox').delete([user, p.operationId]);
    if (server) await tx.objectStore('records').put({ userId: user, id, entry: server });
    else await tx.objectStore('records').delete([user, id]);
    await tx.done;
  }
  async forget(user: string) {
    const tx = (await this.db).transaction(
      ['records', 'outbox', 'meta', 'tickets', 'ticketBytes'],
      'readwrite',
    );
    for (const saved of await tx.objectStore('tickets').index('user').getAll(user)) {
      await tx.objectStore('tickets').delete([user, saved.id]);
      await tx.objectStore('ticketBytes').delete([user, saved.id]);
    }
    for (const r of await tx.objectStore('records').index('user').getAll(user))
      await tx.objectStore('records').delete([user, r.id]);
    for (const p of await tx.objectStore('outbox').index('user').getAll(user))
      await tx.objectStore('outbox').delete([user, p.operationId]);
    for (const key of ['members:', 'activity:', 'lastSync:', 'attachments:'])
      await tx.objectStore('meta').delete(key + user);
    await tx.objectStore('meta').delete('lastUser');
    await tx.done;
  }
}
