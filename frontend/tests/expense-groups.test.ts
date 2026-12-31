import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expenseGroups } from '../src/app/trip-expenses';

test('old group bills use the original parts even when allocations are ordered differently', () => {
  const body = {
    method: 'GROUP',
    parts: [
      { participantId: 'r', value: 3 },
      { participantId: 'a', value: 2 },
    ],
    allocations: [
      { participantId: 'a', amount: 20000 },
      { participantId: 'r', amount: 30000 },
    ],
  };
  const [a, r] = expenseGroups(body);
  assert.deepEqual(a.people, [10000, 10000]);
  assert.deepEqual(r.people, [10000, 10000, 10000]);
  assert.equal(r.amount, 30000);
  assert.equal(a.size, 2);
  assert.equal(r.size, 3);
  assert.equal(body.parts[0].value, 3);
});
test('rounding within each historical total reconciles including a zero share', () => {
  for (const amount of [0, 1, 2, 101, 70001]) {
    const [row] = expenseGroups({
      method: 'GROUP',
      parts: [{ participantId: 'a', value: 3 }],
      allocations: [{ participantId: 'a', amount }],
    });
    assert.equal(
      row.people.reduce((sum, n) => sum + n, 0),
      amount,
    );
    assert.equal(row.people[0] - row.people[2], Number(amount % 3 !== 0));
  }
});
test('shares, exact values and percentages never imply a number of guests', () => {
  for (const method of ['SHARES', 'PERCENT', 'EXACT']) {
    const body = {
      method,
      parts: [{ participantId: 'a', value: 50 }],
      allocations: [{ participantId: 'a', amount: 5000 }],
    };
    const [legacy] = expenseGroups(body);
    assert.equal(legacy.size, null);
    assert.deepEqual(legacy.people, []);
    const [saved] = expenseGroups({ ...body, parts: [{ ...body.parts[0], headcount: 4 }] });
    assert.equal(saved.size, 4);
    assert.equal(saved.amount, 5000);
    assert.deepEqual(saved.people, []);
  }
});
