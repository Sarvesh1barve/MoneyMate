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
  await expect(owner.getByLabel('Rani +5')).toHaveValue('600.00');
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
  await expect(expense.getByLabel('Rani +5')).not.toBeChecked();
  await expense.getByText('Select all').click();
  await expense.getByRole('button', { name: 'Save expense' }).click();
  await owner.getByRole('button', { name: 'Sync now', exact: true }).click();
  await expect(owner.locator('.status')).toHaveText('Synced', { timeout: 30000 });
  await owner.reload();
  await owner.getByRole('tab', { name: 'Expenses' }).click();
  await expect(owner.locator('summary').filter({ hasText: 'Trip fund' })).toContainText('350');
  await ownerContext.close();
});
