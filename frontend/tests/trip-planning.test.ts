import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate } from '../src/app/finance';
import { mapsUrl, planningRows } from '../src/app/trip-planning';
import { Entry } from '../src/app/models';

test('plan validation preserves local overnight dates and rejects invalid links/times', () => {
  const plan = {
    title: 'Train',
    planType: 'TRAVEL',
    status: 'Booked',
    date: '2027-01-03',
    time: '23:00',
    endDate: '2027-01-04',
    endTime: '06:00',
    bookingUrl: 'https://example.com/ticket',
  };
  validate('plan', plan);
  assert.equal(plan.date, '2027-01-03');
  for (const change of [
    { time: '24:10' },
    { endDate: '2027-01-02' },
    { date: '' },
    { bookingUrl: 'javascript:alert(1)' },
    { bookingUrl: 'https://user:pass@example.com' },
    { phone: '<script>' },
  ])
    assert.throws(() => validate('plan', { ...plan, ...change }));
  assert.doesNotThrow(() =>
    validate('plan', {
      title: 'Packing',
      planType: 'NOTE',
      status: 'Planned',
      notes: 'Medicine\nCharger',
    }),
  );
});

test('itinerary sorting uses local date then time with undated notes last, scoped by trip', () => {
  const row = (id: string, date: string, time: string, tripId = 'trip'): Entry => ({
    id,
    tripId,
    kind: 'plan',
    ownerId: 'a',
    version: 1,
    deleted: false,
    createdAt: '2026-01-01',
    updatedAt: '',
    body: { title: id, date, time, planType: 'ACTIVITY' },
  });
  const entries = [
    row('late', '2027-01-01', '21:00'),
    row('note', '', ''),
    row('early', '2027-01-01', '06:00'),
    row('other', '2026-01-01', '', 'other'),
    { ...row('deleted', '2026-01-01', ''), deleted: true },
  ];
  assert.deepEqual(
    planningRows(entries, 'trip').map((e) => e.id),
    ['early', 'late', 'note'],
  );
  assert.deepEqual(
    planningRows(entries, 'trip', '', 'late').map((e) => e.id),
    ['late'],
  );
});

test('Google Maps encodes user places without changing the trusted origin', () => {
  const url = new URL(mapsUrl('Goa & hotel #2', true, 'Mumbai station'));
  assert.equal(url.origin, 'https://www.google.com');
  assert.equal(url.searchParams.get('api'), '1');
  assert.equal(url.searchParams.get('destination'), 'Goa & hotel #2');
  assert.equal(url.searchParams.get('origin'), 'Mumbai station');
});
