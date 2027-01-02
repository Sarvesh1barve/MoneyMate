import { test, expect } from '@playwright/test';

function ticketPdf() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 7 0 R >> >> /Contents 4 0 R >>',
    '',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>',
    '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (const [index, text] of [
    [3, 'Train ticket page one'],
    [5, 'Return ticket page two'],
  ] as const) {
    const stream = `BT /F1 14 Tf 20 240 Td (${text}) Tj ET`;
    objects[index] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  }
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.slice(1).forEach((offset) => (pdf += `${String(offset).padStart(10, '0')} 00000 n \n`));
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf);
}

test('saved PDF and image open after a fully offline reload; sync deletion and logout clear copies', async ({
  browser,
  request,
}) => {
  const api = `http://127.0.0.1:${process.env['MM_TEST_PORT']}/api`,
    password = 'Offline-ticket-test!';
  const email = `tickets-${Date.now()}@test.invalid`;
  const response = await request.post(`${api}/auth/register`, {
    data: { name: 'Traveller', email, password },
  });
  expect(response.ok()).toBe(true);
  const session = await response.json(),
    headers = { Authorization: `Bearer ${session.token}` };
  const trip = crypto.randomUUID(),
    plan = crypto.randomUUID(),
    pdfId = crypto.randomUUID(),
    imageId = crypto.randomUUID();
  for (const entry of [
    {
      id: trip,
      kind: 'trip',
      tripId: null,
      body: {
        name: 'Offline journey',
        currency: 'INR',
        groupType: 'Trip',
        ownerParticipantId: crypto.randomUUID(),
        ownerName: 'Traveller',
      },
    },
    {
      id: plan,
      kind: 'plan',
      tripId: trip,
      body: { title: 'Travel tickets', planType: 'NOTE', status: 'Booked' },
    },
  ])
    expect(
      (
        await request.post(`${api}/sync`, {
          headers,
          data: { ...entry, operationId: crypto.randomUUID(), baseVersion: 0, deleted: false },
        })
      ).ok(),
    ).toBe(true);
  const path = `${api}/trips/${trip}/plans/${plan}/files`;
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
    'base64',
  );
  for (const [id, name, data] of [
    [
      pdfId,
      'GoaTrainTicketForTheEntireFamily_WithAdditionalGuests_RoundTrip_ConfirmedSeatsCoachDetailsAndBoardingInformation.pdf',
      ticketPdf(),
    ],
    [imageId, 'hotel.png', png],
  ] as const)
    expect(
      (
        await request.post(`${path}/${id}?name=${name}`, {
          headers: { ...headers, 'Content-Type': 'application/octet-stream' },
          data,
        })
      ).ok(),
    ).toBe(true);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } }),
    page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in →', exact: true }).click();
  await expect(page.locator('.status')).toHaveText('Synced');
  await page.goto(`./#/trips?trip=${trip}`);
  await page.getByRole('tab', { name: 'Planning', exact: true }).click();
  await page.getByRole('button', { name: 'Ticket files', exact: true }).click();
  const row = (name: string) =>
    page.locator('.ticket-panel .transaction-row').filter({ hasText: name });
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    const fullName = page
      .locator('.full-filename')
      .filter({ hasText: 'BoardingInformation.pdf' })
      .first();
    await expect(fullName).toBeVisible();
    expect(
      await fullName.evaluate(
        (el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1,
      ),
    ).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width + 1,
    );
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await row(
    'GoaTrainTicketForTheEntireFamily_WithAdditionalGuests_RoundTrip_ConfirmedSeatsCoachDetailsAndBoardingInformation.pdf',
  )
    .getByRole('button', { name: 'Preview', exact: true })
    .click();
  await expect(page.locator('mm-ticket-viewer canvas')).toBeVisible({ timeout: 30000 });
  await page.keyboard.press('Escape');
  for (const name of [
    'GoaTrainTicketForTheEntireFamily_WithAdditionalGuests_RoundTrip_ConfirmedSeatsCoachDetailsAndBoardingInformation.pdf',
    'hotel.png',
  ]) {
    await row(name).getByRole('button', { name: 'Save offline', exact: true }).click();
    await expect(row(name)).toContainText('Saved offline');
  }
  // Wait for the entire PWA shell, including PDF code/worker/fonts, to be installed.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('tab', { name: 'Planning', exact: true }).click();
  await page.getByRole('button', { name: 'Ticket files', exact: true }).click();
  await row(
    'GoaTrainTicketForTheEntireFamily_WithAdditionalGuests_RoundTrip_ConfirmedSeatsCoachDetailsAndBoardingInformation.pdf',
  )
    .getByRole('button', { name: 'Open offline', exact: true })
    .click();
  const viewer = page.getByRole('dialog', {
    name: 'GoaTrainTicketForTheEntireFamily_WithAdditionalGuests_RoundTrip_ConfirmedSeatsCoachDetailsAndBoardingInformation.pdf',
    exact: true,
  });
  await expect(viewer.getByText('Page 1 of 2', { exact: true })).toBeVisible({ timeout: 30000 });
  await expect(viewer.locator('canvas')).toBeVisible();
  await viewer.getByText('Page text', { exact: true }).click();
  await expect(viewer).toContainText('Train ticket page one');
  await viewer.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(viewer).toContainText('Return ticket page two');
  await page.screenshot({ path: '../output/playwright/offline-ticket-mobile.png' });
  await viewer.getByRole('button', { name: 'Close ticket', exact: true }).click();
  await row('hotel.png').getByRole('button', { name: 'Open offline', exact: true }).click();
  const image = page.getByRole('dialog', { name: 'hotel.png', exact: true }).getByRole('img');
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
  await page.getByRole('button', { name: 'Close ticket', exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  // A server deletion is learned and purged at the next successful sync.
  expect((await request.delete(`${path}/${pdfId}`, { headers })).ok()).toBe(true);
  await context.setOffline(false);
  await page.getByRole('button', { name: 'Sync now', exact: true }).click();
  await expect(page.locator('.status')).toHaveText('Synced', { timeout: 30000 });
  await page.getByRole('button', { name: 'Ticket files', exact: true }).click();
  await expect(
    row(
      'GoaTrainTicketForTheEntireFamily_WithAdditionalGuests_RoundTrip_ConfirmedSeatsCoachDetailsAndBoardingInformation.pdf',
    ),
  ).toHaveCount(0);
  await expect(row('hotel.png')).toContainText('Saved offline');
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto('./#/settings');
  await page.getByRole('button', { name: 'Sign out & clear local data', exact: true }).click();
  await expect(page.locator('.status')).toHaveText('Signed out · local data cleared');
  const count = await page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('moneymate-v1');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const read = db.transaction('tickets').objectStore('tickets').count();
          read.onsuccess = () => {
            resolve(read.result);
            db.close();
          };
        };
      }),
  );
  expect(count).toBe(0);
  expect(errors).toEqual([]);
  await context.close();
});
