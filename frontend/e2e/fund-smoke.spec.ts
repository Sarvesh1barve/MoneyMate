import { test, expect } from '@playwright/test';

test('remember the owner, collect group contributions and spend from the fund', async ({
  browser,
}) => {
  const ownerContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const owner = await ownerContext.newPage();
  const suffix = Date.now();
  await owner.goto('./');
  await owner.getByRole('button', { name: 'New here? Create an account' }).click();
  await owner.getByLabel('Your name').fill('Alice');
  await owner.getByLabel('Email').fill(`alice-flow-${suffix}@test.invalid`);
  await owner.getByLabel('Password').fill('MoneyMate-flow-password!');
  await owner.getByRole('button', { name: /^Create account/ }).click();
  await expect(owner.getByRole('heading', { name: 'A clearer picture.' })).toBeVisible();
  await owner.reload();
  await expect(owner.locator('.status')).toHaveText('Synced', { timeout: 30000 });
  await owner.locator('.mobile-nav').getByRole('link', { name: 'Trips' }).click();
  for (const name of ['Group trip']) {
    await expect(owner.getByRole('button', { name: '＋ Create group' })).toBeVisible();
    await owner.getByRole('button', { name: '＋ Create group' }).click();
    const dialog = owner.getByRole('dialog');
    await dialog.getByLabel('Name', { exact: true }).fill(name);
    await dialog.getByRole('button', { name: 'Save trip' }).click();
    await expect(dialog).not.toBeVisible();
    await owner.getByRole('button', { name: 'Sync now', exact: true }).click();
    await expect(owner.locator('.status')).toHaveText('Synced', { timeout: 30000 });
  }

  await owner.getByRole('tab', { name: 'Participants' }).click();
  await owner.getByRole('button', { name: /Add person by name/ }).click();
  const person = owner.getByRole('dialog');
  await person.getByLabel('Name', { exact: true }).fill('Rani');
  await person.locator('[name=guests]').fill('5');
  await person.getByRole('button', { name: 'Save participant' }).click();
  await owner.getByRole('tab', { name: 'Expenses' }).click();
  await owner.locator('summary').filter({ hasText: 'Trip fund' }).click();
  await owner.getByLabel('Amount per person').fill('100');
  await owner.getByText('Fill for everyone').click();
  await expect(owner.getByLabel('Rani +5', { exact: true })).toHaveValue('600.00');
  await owner.getByText('Record money received').click();
  await expect(owner.locator('summary').filter({ hasText: 'Trip fund' })).toContainText('700');
  await owner
    .locator('.trip-header')
    .getByRole('button', { name: /Add expense/ })
    .click();
  const expense = owner.getByRole('dialog');
  await expense.getByLabel('Description').fill('Dinner');
  await expense.getByLabel('Amount', { exact: true }).fill('350');
  await expense.getByLabel('Paid by').selectOption({ label: 'Trip fund' });
  await expense.getByText('Clear all').click();
  await expect(expense.getByRole('checkbox', { name: 'Rani +5' })).not.toBeChecked();
  await expense.getByText('Select all').click();
  await expense.getByRole('button', { name: 'Save expense' }).click();
  await owner.getByRole('button', { name: 'Sync now', exact: true }).click();
  await expect(owner.locator('.status')).toHaveText('Synced', { timeout: 30000 });
  await owner.reload();
  await owner.getByRole('tab', { name: 'Expenses' }).click();
  await expect(owner.locator('summary').filter({ hasText: 'Trip fund' })).toContainText('350');
  const dinner = owner.locator('mm-expense-shares').first();
  await dinner.locator('summary').first().click();
  await expect(dinner).toContainText('Rani +5');
  const rani = dinner.locator('.allocation').filter({ hasText: 'Rani +5' });
  await expect(rani).toContainText('300.00');
  await expect(rani).toContainText('50.00 each');
  await expect(rani).toContainText('Covered by trip fund');
  await rani.locator('summary').click();
  await expect(rani.locator('.person')).toHaveCount(6);
  await expect(rani.locator('.person').last()).toContainText('Guest 5');
  await expect(rani.locator('.person').last()).toContainText('50.00');
  await owner.getByRole('tab', { name: 'Participants' }).click();
  await owner
    .locator('.transaction-row')
    .filter({ hasText: 'Rani' })
    .getByText('Edit person')
    .click();
  await person.locator('[name=guests]').fill('7');
  await person.locator('[name=scope]').click();
  await owner.locator('.choice-list').getByText('All previous expenses').click();
  await expect(person.getByText('Balance changes')).toBeVisible();
  owner.once('dialog', (d) => d.accept());
  await person.getByRole('button', { name: 'Save participant' }).click();
  await expect(person).not.toBeVisible();
  await owner.getByRole('tab', { name: 'Expenses' }).click();
  await owner.locator('summary').filter({ hasText: 'Trip fund' }).click();
  const group = owner.locator('.fund-line').filter({ hasText: 'Rani +7' });
  await expect(group).toContainText('800');
  await expect(group).toContainText('600');
  await expect(group).toContainText('200');
  await owner.getByLabel('Transfer to').selectOption({ label: 'Rani +7' });
  await owner.getByLabel('Cash handed over').fill('150');
  await owner.getByText('Record handover').click();
  await expect(group).toContainText('150');
  await owner.getByRole('button', { name: 'Sync now', exact: true }).click();
  await expect(owner.locator('.status')).toHaveText('Synced', { timeout: 30000 });
  await owner.reload();
  await owner.getByRole('tab', { name: 'Expenses' }).click();
  await owner.locator('summary').filter({ hasText: 'Trip fund' }).click();
  await expect(group).toContainText('150');
  await owner
    .locator('.trip-header')
    .getByRole('button', { name: /Add expense/ })
    .click();
  await expense.getByLabel('Description').fill('Taxi');
  await expense.getByLabel('Amount', { exact: true }).fill('90');
  await expense.locator('[name=payer]').click();
  await owner.locator('.choice-list').getByText('Trip fund', { exact: true }).click();
  const custodian = expense.locator('[name=holder]');
  await custodian.selectOption({
    label: await custodian.locator('option').filter({ hasText: 'Rani' }).first().innerText(),
  });
  await expense.getByRole('button', { name: 'Save expense' }).click();
  await expect(group).toContainText('60.00');
  await owner.getByRole('tab', { name: 'Participants' }).click();
  await owner.getByRole('button', { name: /Add person by name/ }).click();
  await person.getByLabel('Name', { exact: true }).fill('Neha');
  await person.locator('[name=scope]').selectOption('pick');
  await person.locator('section').filter({ hasText: 'Taxi' }).getByRole('checkbox').check();
  await expect(person.getByText(/Neha.*→/).first()).toBeVisible();
  owner.once('dialog', (d) => d.accept());
  await person.getByRole('button', { name: 'Save participant' }).click();
  await expect(person).not.toBeVisible();
  await owner.getByRole('button', { name: 'Sync now', exact: true }).click();
  await expect(owner.locator('.status')).toHaveText('Synced', { timeout: 30000 });
  for (const width of [320, 390, 768, 1280]) {
    await owner.setViewportSize({ width, height: 820 });
    for (const tab of ['Participants', 'Expenses', 'Overview', 'Settlements']) {
      await owner.getByRole('tab', { name: tab, exact: true }).click();
      expect(
        await owner.evaluate(() => document.documentElement.scrollWidth),
        tab + ' width ' + width,
      ).toBeLessThanOrEqual(width + 1);
    }
  }
  await ownerContext.close();
});
