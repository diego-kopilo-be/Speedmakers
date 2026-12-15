import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const url = 'http://127.0.0.1:4321';
const server = spawn(process.execPath, ['node_modules/astro/astro.js', 'preview', '--host', '127.0.0.1'], { stdio: 'inherit' });
let browser;
try {
  for (let attempt = 0; attempt < 30; attempt++) {
    if (await fetch(url).then(response => response.ok).catch(() => false)) break;
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 2, hasTouch: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let creates = 0;
  let previousId;
  await page.route('**/api/workshop-booking**', async route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { slots: [{ start: '18:00', end: '18:30' }] } });
    const data = route.request().postDataJSON();
    assert.equal(data.email, 'test@example.test');
    assert.equal(data.skis, 1);
    creates++;
    if (creates === 1) {
      previousId = data.requestId;
      return route.abort('failed');
    }
    assert.equal(data.requestId, previousId);
    return route.fulfill({ json: { reference: '42' } });
  });
  const future = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const preferred = new Date(Date.now() + 8 * 86400000).toISOString().slice(0, 10);
  await page.goto(url);
  await page.getByRole('link', { name: 'Plan je onderhoud' }).click();
  await page.getByRole('heading', { name: 'Plan je onderhoud' }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByLabel('Naam', { exact: true }).fill('Mobiele klant');
  await page.getByLabel('E-mailadres').fill('test@example.test');
  await page.getByLabel('Gsm-nummer').fill('0470000000');
  await page.getByLabel('Paar ski’s').fill('1');
  await page.getByLabel('Afleverdatum').fill(future);
  await page.getByLabel('Aflevertijdslot').selectOption('18:00');
  await page.getByLabel('Gewenste afhaaldatum of vertrekdatum').fill(preferred);
  const reserve = page.getByRole('button', { name: 'Reserveer onderhoud' });
  await reserve.click();
  await page.waitForFunction(() => !document.querySelector('#booking button').disabled);
  await reserve.click();
  await page.getByText('Reservatie ontvangen (SM-42).').waitFor();
  assert.equal(creates, 2);

  await page.route('**/api/workshop-admin**', route => route.fulfill({ status: 401, json: { error: 'Meld je aan als beheerder.' } }));
  await page.goto(url + '/werkplaats/');
  await page.getByRole('button', { name: 'Aanmelden' }).waitFor();
  assert.equal(await page.getByRole('heading', { name: 'Reservaties' }).isVisible(), false);

  let pickup = 0;
  await page.route('**/api/workshop-status', route => {
    const data = route.request().postDataJSON();
    assert.equal(data.token, 'test-status-token');
    if (data.action === 'slots') return route.fulfill({ json: { slots: [{ start: '18:00', end: '18:30' }] } });
    if (data.action === 'pickup') pickup++;
    return route.fulfill({ json: { booking: {
      reference_number: '42', status: 'ready', drop_at: future + 'T17:00:00Z', due_date: preferred,
      skis: 1, snowboards: 0, pickup_at: pickup ? preferred + 'T17:00:00Z' : null,
    } } });
  });
  await page.goto(url + '/reservatiestatus/#test-status-token');
  await page.getByRole('heading', { name: 'Kies je afhaalmoment' }).waitFor();
  assert.ok(!page.url().includes('test-status-token'));
  await page.getByLabel('Datum', { exact: true }).fill(preferred);
  await page.getByRole('combobox', { name: 'Tijdslot' }).selectOption('18:00');
  await page.getByRole('button', { name: 'Bevestig afhaalmoment' }).click();
  await page.getByText('Je afhaalmoment is opgeslagen.').waitFor();
  assert.equal(pickup, 1);
  await page.setViewportSize({ width: 820, height: 1180 });
  for (const [path, name] of [['/', 'Ski- en snowboard'], ['/faq/', 'Veelgestelde vragen'], ['/contactgegevens/', 'Contact']]) {
    const response = await page.goto(url + path);
    assert.ok(response.ok());
    await page.getByRole('heading', { name: new RegExp(name, 'i') }).first().waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.kill();
}
