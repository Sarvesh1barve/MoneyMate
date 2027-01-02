import { test, expect } from '@playwright/test';

test('group an existing trip, review pending payments and settle through one coordinator', async ({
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
  await person.locator('[name=guests]').fill('2');
  await person.getByRole('button', { name: 'Save participant' }).click();
  await owner.getByRole('button', { name: /Add person by name/ }).click();
  await person.getByLabel('Name', { exact: true }).fill('Neha');
  await person.getByRole('button', { name: 'Save participant' }).click();
  await owner.getByRole('tab', { name: 'Expenses' }).click();
  await owner
    .locator('.trip-header')
    .getByRole('button', { name: /Add expense/ })
    .click();
  const expense = owner.getByRole('dialog');
  await expense.getByLabel('Description').fill('Family lunch');
  await expense.getByLabel('Amount', { exact: true }).fill('500');
  await expense.getByRole('button', { name: 'Save expense' }).click();
  await owner.getByRole('tab', { name: 'Settlements' }).click();
  const sync = async () => {
    await owner.getByRole('button', { name: 'Sync now', exact: true }).first().click();
    await expect(owner.locator('.status')).toHaveText('Synced', { timeout: 30000 });
  };
  await sync();
  const payments = owner.locator('.settlement-suggestion');
  await expect(payments).toHaveCount(2);
  await payments.filter({ hasText: 'Rani' }).getByRole('button').click();
  await sync();
  await owner.getByRole('button', { name: 'Add family', exact: true }).click();
  await owner.getByLabel('Family name').fill('Home');
  const roster = owner.locator('.family-roster');
  await roster.getByRole('checkbox', { name: /Rani/ }).check();
  await roster.getByRole('checkbox', { name: /Alice/ }).check();
  await expect(owner.getByRole('alert').filter({ hasText: /review/ })).toBeVisible();
  expect(await owner.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await owner.getByRole('button', { name: 'Confirm family changes' }).click();
  await sync();
  await owner.reload();
  await owner.getByRole('tab', { name: 'Settlements' }).click();
  await expect(payments).toHaveCount(1);
  await expect(payments).toContainText('Neha');
  await expect(payments).toContainText('Home (Rani)');
  await expect(payments).toContainText('100.00');
  await expect(owner.getByText(/Review required/)).toBeVisible();
  await expect(owner.getByRole('button', { name: 'Mark Paid' })).toBeDisabled();
  await owner.getByRole('button', { name: 'Cancel', exact: true }).click();
  await sync();
  await owner.locator('summary').filter({ hasText: 'Home' }).click();
  await expect(owner.locator('.families details')).toContainText('300.00');
  await expect(owner.locator('.families details')).toContainText('400.00');
  await payments.getByRole('button').click();
  await sync();
  await owner.getByRole('button', { name: 'Mark Paid' }).click();
  await sync();
  await owner.getByRole('button', { name: 'Confirm receipt' }).click();
  await sync();
  await expect(payments).toHaveCount(0);
  await owner.getByRole('button', { name: 'Edit families' }).click();
  await owner.getByText('Dissolve family').click();
  await owner.getByRole('button', { name: 'Confirm family changes' }).click();
  await sync();
  await expect(payments).toHaveCount(1);
  await expect(payments).toContainText('400.00');
  await expect(owner.getByText(/Confirmed/).last()).toBeVisible();
  await ownerContext.close();
});
