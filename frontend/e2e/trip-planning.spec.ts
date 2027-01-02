import { test, expect, Page } from '@playwright/test';

test('shared itinerary, tickets, offline notes and mobile layout', async ({ browser, request }) => {
  const api = `http://127.0.0.1:${process.env['MM_TEST_PORT']}/api`;
  const password = 'Planning-test-password!';
  const suffix = Date.now();
  async function register(name: string) {
    const email = `${name.toLowerCase()}-planning-${suffix}@test.invalid`;
    const response = await request.post(`${api}/auth/register`, {
      data: { name, email, password },
    });
    expect(response.ok()).toBe(true);
    return { ...(await response.json()), email };
  }
  const alice = await register('Alice'),
    bob = await register('Bob');
  const trip = crypto.randomUUID();
  const headers = { Authorization: `Bearer ${alice.token}` };
  expect(
    (
      await request.post(`${api}/sync`, {
        headers,
        data: {
          operationId: crypto.randomUUID(),
          id: trip,
          kind: 'trip',
          tripId: null,
          baseVersion: 0,
          deleted: false,
          body: {
            name: 'Planning weekend',
            currency: 'INR',
            groupType: 'Trip',
            ownerParticipantId: crypto.randomUUID(),
            ownerName: 'Alice',
          },
        },
      })
    ).ok(),
  ).toBe(true);
  const invite = await request.post(`${api}/trips/${trip}/invitations`, {
    headers,
    data: { participantId: null },
  });
  expect(
    (
      await request.post(`${api}/invitations/join`, {
        headers: { Authorization: `Bearer ${bob.token}` },
        data: { token: (await invite.json()).token },
      })
    ).ok(),
  ).toBe(true);
  const contextA = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const contextB = await browser.newContext();
  const a = await contextA.newPage(),
    b = await contextB.newPage();
  const errors: string[] = [];
  a.on('pageerror', (error) => errors.push(error.message));
  b.on('pageerror', (error) => errors.push(error.message));
  async function login(page: Page, user: { email: string }) {
    await page.goto('./');
    await page.getByLabel('Email', { exact: true }).fill(user.email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in →', exact: true }).click();
    await expect(page.locator('.status')).toHaveText('Synced');
    await page.goto(`./#/trips?trip=${trip}`);
    await page.getByRole('tab', { name: 'Planning', exact: true }).click();
  }
  async function synced(page: Page) {
    await page.getByRole('button', { name: 'Sync now', exact: true }).click();
    await expect(page.locator('.status')).toHaveText('Synced', { timeout: 30000 });
  }
  await login(a, alice);
  await login(b, bob);
  await a.getByRole('button', { name: '＋ Add plan or note' }).click();
  const dialog = a.getByRole('dialog', { name: 'Add plan or note' });
  await dialog.getByLabel('Title', { exact: true }).fill('Overnight train to Goa');
  await dialog.getByRole('combobox', { name: 'Plan type', exact: true }).selectOption('TRAVEL');
  await dialog.getByLabel('Start date', { exact: true }).fill('2027-01-03');
  await dialog.getByLabel('Start time', { exact: true }).fill('23:15');
  await dialog.getByLabel('End date (optional)', { exact: true }).fill('2027-01-04');
  await dialog.getByLabel('End time (optional)', { exact: true }).fill('07:30');
  await dialog.getByLabel('Train number / travel service').fill('10111 Konkan Kanya');
  await dialog.getByLabel('Departure station / place').fill('Mumbai CSMT');
  await dialog.getByLabel('Arrival station / place').fill('Madgaon Goa');
  await dialog.getByLabel('Contact name', { exact: true }).fill('Cab driver');
  await dialog.getByLabel('Phone number', { exact: true }).fill('+91 90000 12345');
  await dialog.getByLabel('Booking reference / PNR').fill('TEST123');
  await dialog.getByLabel('Booking link', { exact: true }).fill('https://example.com/ticket');
  await dialog.getByLabel('Notes', { exact: true }).fill('Meet at the station.');
  await dialog.getByRole('button', { name: 'Save plan', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await synced(a);
  await synced(b);
  await expect(b.locator('.plan-card')).toContainText('Overnight train to Goa');
  await expect(b.locator('.plan-card')).toContainText('2027-01-03 23:15');
  await expect(a.getByRole('link', { name: 'Directions' })).toHaveAttribute(
    'href',
    /destination=Madgaon\+Goa/,
  );
  expect(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await a.getByRole('button', { name: 'Ticket files', exact: true }).click();
  await expect(a.getByText('No ticket files in the latest synced list.', { exact: true })).toBeVisible();
  await a
    .getByLabel('Choose ticket file')
    .setInputFiles({
      name: 'ticket.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\nTest ticket\n%%EOF'),
    });
  await a.getByRole('button', { name: 'Upload ticket', exact: true }).click();
  await expect(a.locator('.ticket-panel')).toContainText('ticket.pdf');
  await b.getByRole('button', { name: 'Ticket files', exact: true }).click();
  await expect(b.locator('.ticket-panel')).toContainText('ticket.pdf');
  const downloadEvent = b.waitForEvent('download');
  await b.getByRole('button', { name: 'Download', exact: true }).click();
  expect((await downloadEvent).suggestedFilename()).toBe('ticket.pdf');
  await contextB.route('**/api/**', (route) => route.abort());
  await b.getByRole('button', { name: 'Edit plan', exact: true }).click();
  const edit = b.getByRole('dialog', { name: 'Edit plan', exact: true });
  await edit.getByLabel('Notes', { exact: true }).fill('Bob added: bring water.');
  await edit.getByRole('button', { name: 'Save plan', exact: true }).click();
  await expect(b.locator('.plan-card')).toContainText('Bob added: bring water.');
  await expect(b.locator('.status')).toHaveText('Server unavailable');
  await contextB.unroute('**/api/**');
  await synced(b);
  await synced(a);
  await expect(a.locator('.plan-card')).toContainText('Bob added: bring water.');
  const snapshot = await request.get(`${api}/sync`, { headers });
  expect(
    (await snapshot.json()).records.filter((e: any) => e.kind === 'plan' && e.tripId === trip),
  ).toHaveLength(1);
  await a.screenshot({ path: '../output/playwright/trip-planning-mobile.png', fullPage: true });
  expect(errors).toEqual([]);
  await contextA.close();
  await contextB.close();
});
