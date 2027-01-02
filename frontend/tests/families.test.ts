import { test } from 'node:test';
import assert from 'node:assert/strict';
import { familyPlan, familyError } from '../src/app/families';
import { Entry } from '../src/app/models';

const home = { name: 'Home', coordinatorId: 'r', members: ['r', 'a'] };
const balances = [
  { id: 'a', net: 80000 },
  { id: 'r', net: -50000 },
  { id: 'p', net: -30000 },
];
test('coordinator collects even when personally in debt and guests are already counted', () => {
  const plan = familyPlan(balances, [home]);
  assert.deepEqual(plan.transfers, [{ from: 'p', to: 'r', amount: 30000 }]);
  assert.equal(plan.valid({ from: 'p', to: 'r', amount: 30001 }), false);
  assert.equal(plan.valid({ from: 'r', to: 'a', amount: 1 }), false);
  assert.equal(plan.valid({ from: 'p', to: 'r', amount: 30000 }), true);
  assert.equal(balances[0].net, 80000);
  assert.equal(familyPlan(balances, []).transfers.length, 2);
});
test('fund and individual accounts stay separate and two families can settle via coordinators', () => {
  const plan = familyPlan(
    [...balances, { id: 'q', net: 10000 }, { id: 'fund', net: -10000 }],
    [home, { name: 'Other', coordinatorId: 'q', members: ['p', 'q'] }],
  );
  assert.equal(plan.grouped.get('fund'), -10000);
  assert.deepEqual(plan.transfers, [
    { from: 'q', to: 'r', amount: 20000 },
    { from: 'fund', to: 'r', amount: 10000 },
  ]);
  assert.deepEqual(
    familyPlan(
      [
        { id: 'r', net: 1 },
        { id: 'a', net: -1 },
      ],
      [home],
    ).transfers,
    [],
  );
});
test('review only affected open payments and catch a coordinator change', () => {
  const plan = familyPlan(balances, [home]);
  const b = { status: 'Pending', from: 'p', to: 'r', amount: 30000, familyRoute: '/a,r' };
  assert.equal(plan.route('p', 'r'), b.familyRoute);
  assert.equal(plan.review(b), false);
  assert.equal(plan.review({ ...b, familyRoute: '' }), true);
  assert.equal(plan.review({ ...b, amount: 30001 }), true);
  assert.equal(plan.review({ ...b, status: 'Confirmed', familyRoute: '' }), false);
  const changed = familyPlan(balances, [{ ...home, coordinatorId: 'a' }]);
  assert.equal(changed.review({ ...b, status: 'Paid' }), true);
  assert.equal(changed.valid(b), false);
});
test('groups reject repeated members, inactive names and non-member coordinators', () => {
  const people = ['a', 'r', 'p'].map((id) => ({ id, body: { guests: 5 } }) as Entry);
  assert.equal(familyError([home], people), '');
  assert.ok(familyError([home, { ...home, name: 'My family' }], people));
  assert.ok(familyError([{ ...home, coordinatorId: 'p' }], people));
  people[0].body['active'] = false;
  assert.ok(familyError([home], people));
});
