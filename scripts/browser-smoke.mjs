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
    assert.equal(data.email, '');
    assert.equal(data.phone, '0470000000');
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
  const later = new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10);
  const pickupUrl = url + '/reservatiestatus/#test-status-token';
  await page.goto(url);
  assert.equal(await page.getByRole('link', { name: 'Plan je onderhoud' }).count(), 0);
  assert.equal(await page.getByRole('link', { name: /Stuur ons een WhatsApp-bericht/ }).isVisible(), true);
  await page.goto(url + '/reservatie/');
  await page.getByRole('heading', { name: 'Plan je onderhoud' }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByLabel('Naam', { exact: true }).fill('Mobiele klant');
  await page.getByLabel('Paar ski’s').fill('1');
  await page.getByLabel('Afleverdatum').fill(future);
  await page.getByLabel('Aflevertijdslot').selectOption('18:00');
  await page.getByLabel('Gewenste afhaaldatum of vertrekdatum').fill(preferred);
  const reserve = page.getByRole('button', { name: 'Reserveer onderhoud' });
  await reserve.click();
  await page.getByText('Vul je e-mailadres of gsm-nummer in.').waitFor();
  assert.equal(creates, 0);
  await page.getByLabel('Gsm-nummer').fill('0470000000');
  await reserve.click();
  await page.waitForFunction(() => !document.querySelector('#booking button').disabled);
  await reserve.click();
  await page.getByText('Reservatie ontvangen (SM-42).').waitFor();
  assert.equal(creates, 2);

  await page.route('**/api/workshop-admin**', route => route.fulfill({ status: 401, json: { error: 'Meld je aan als beheerder.' } }));
  await page.goto(url + '/werkplaats/');
  assert.equal(await page.locator('link[rel="manifest"]').getAttribute('href'), '/werkplaats/manifest.webmanifest');
  const manifestResponse = await page.request.get(url + '/werkplaats/manifest.webmanifest');
  assert.equal(manifestResponse.ok(), true);
  const manifest = await manifestResponse.json();
  assert.equal(manifest.start_url, '/werkplaats/');
  assert.equal(manifest.scope, '/werkplaats/');
  assert.equal(manifest.display, 'standalone');
  assert.deepEqual(manifest.icons.map(icon => icon.sizes), ['192x192', '512x512']);
  for (const icon of manifest.icons) {
    const response = await page.request.get(url + icon.src);
    assert.equal(response.ok(), true);
    const png = await response.body();
    const [width, height] = icon.sizes.split('x').map(Number);
    assert.equal(png.readUInt32BE(16), width);
    assert.equal(png.readUInt32BE(20), height);
  }
  await page.waitForFunction(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return registration?.active?.scriptURL.endsWith('/werkplaats/sw.js');
  });
  await page.getByRole('button', { name: 'Aanmelden' }).waitFor();
  assert.equal(await page.getByRole('heading', { name: 'Reservaties' }).isVisible(), false);

  await page.unroute('**/api/workshop-admin**');
  let authorized = false;
  const booking = {
    id: '649c64cb-3a65-4f34-9295-da49f32bb667', reference_number: '42', name: 'Mobiele klant',
    email: 'test@example.test', phone: '0470000000', drop_at: future + 'T17:00:00Z',
    due_date: preferred, status: 'planned', skis: 2, snowboards: 0, priority: 0, notes: '', items: [],
  };
  const readyBooking = { ...booking, id: 'existing-ready', reference_number: '41', name: 'Klant klaar voor afhaling', status: 'ready', pickup_at: preferred + 'T17:00:00Z',
    items: [{ id: 'ready-1', label: '91', type: 'ski', status: 'ready' }] };
  const allBookings = [booking, readyBooking];
  let kpiSettings = null;
  let kpiNewSkis = 0;
  let kpiExtras = [];
  const kpi = () => kpiSettings ? {
    settings:kpiSettings, new_skis:kpiNewSkis, new_snowboards:0, total_skis:kpiSettings.baseline_skis+kpiNewSkis,
    total_snowboards:kpiSettings.baseline_snowboards, ski_total_cents:(kpiSettings.baseline_skis+kpiNewSkis)*kpiSettings.ski_cents,
    snowboard_total_cents:kpiSettings.baseline_snowboards*kpiSettings.snowboard_cents,
    extra_total_cents:kpiSettings.baseline_extra_cents+kpiExtras.reduce((s,e)=>s+e.amount_cents,0),
    total_cents:(kpiSettings.baseline_skis+kpiNewSkis)*kpiSettings.ski_cents+kpiSettings.baseline_snowboards*kpiSettings.snowboard_cents+kpiSettings.baseline_extra_cents+kpiExtras.reduce((s,e)=>s+e.amount_cents,0), extras:kpiExtras
  } : {settings:null,extras:[]};
  const week = { available: 2, used: 1, total: 2, sessions: [], blocked: [], late: [], absences: [], absence_conflicts: [], handover: {} };
  await page.route('**/api/workshop-admin**', async route => {
    const req = route.request();
    if (req.method() === 'POST') {
      const data = req.postDataJSON();
      if (data.action === 'login') {
        authorized = true;
        return route.fulfill({ json: { signedIn: true } });
      }
      if (!authorized) return route.fulfill({ status: 401, json: { error: 'Meld je aan als beheerder.' } });
      if (data.area === 'kpi') {
        if (data.action === 'save-settings') {
          assert.equal(data.revision,0);
          kpiSettings = { cutover_at:new Date().toISOString(), baseline_skis:data.skis,baseline_snowboards:data.snowboards,
            ski_cents:data.skiCents,snowboard_cents:data.snowboardCents,baseline_extra_cents:data.extraCents,revision:1 };
        } else if (data.action === 'add-extra') {
          kpiExtras.push({id:data.id,description:data.description,amount_cents:data.amountCents,created_at:new Date().toISOString()});
        } else if (data.action === 'void-extra') {
          kpiExtras = kpiExtras.filter(e=>e.id!==data.id);
        } else throw new Error('Unexpected KPI action');
        return route.fulfill({ json:kpi() });
      }
      if (data.action === 'schedule-pickup') {
        assert.equal(data.id, readyBooking.id);
        assert.equal(data.previous, readyBooking.pickup_at);
        assert.equal(data.date, later);
        assert.equal(data.time, '18:00');
        readyBooking.pickup_at = data.date + 'T17:00:00Z';
        return route.fulfill({ json: { saved: true } });
      }
      if (data.action === 'save-note') {
        assert.equal(data.id, readyBooking.id);
        assert.equal(data.previous, readyBooking.internal_notes ?? '');
        readyBooking.internal_notes = data.notes;
        return route.fulfill({ json: { saved: true } });
      }
      if (data.action === 'search-bookings') {
        return route.fulfill({ json: { bookings: allBookings.filter(row => data.status === 'active' || (data.status === 'history' && row.status === 'collected') ||
          (data.status === 'pickup-scheduled' && row.status === 'ready' && row.pickup_at) || row.status === data.status), hasNext: false } });
      }
      if (data.action === 'search-queue') {
        const open = allBookings.filter(row => row.status !== 'collected');
        const list = data.stage === 'all' ? open :
          data.stage === 'ready' ? allBookings.filter(row => row.status === 'ready') :
          allBookings.map(row => ({ ...row, items: row.items.filter(item => item.status === data.stage) })).filter(row => row.items.length);
        return route.fulfill({ json: { bookings: list, labels: ['1', '2'], unfinished: booking.items.filter(item => item.status !== 'ready').length } });
      }
      if (data.action === 'calendar-slot') {
        const day = (week.handover[data.date] || []).filter(time => time !== data.start);
        if (data.enabled) day.push(data.start);
        week.handover[data.date] = day;
        return route.fulfill({ json: { saved: true } });
      }
      if (data.action === 'calendar-absence') {
        week.absences = data.enabled ? [data.date] : [];
        return route.fulfill({ json: { saved: true } });
      }
      if (data.action === 'item-status') {
        assert.equal(data.id, 'item-1');
        if (data.status === 'collected' && booking.items[0].status !== 'collected' && kpiSettings) kpiNewSkis++;
        booking.items[0].status = data.status;
        booking.status = data.status;
        if (data.status === 'ready') booking.pickup_url = pickupUrl;
        if (data.status === 'collected') booking.collected_items = [{ label: '1', type: 'ski' }];
        return route.fulfill({ json: { status: data.status } });
      }
      assert.equal(data.action, 'receive');
      assert.equal(data.id, booking.id);
      assert.equal(data.skis, 1);
      assert.deepEqual(data.items, [{ label: '1', brand: 'Testmerk', color: '', notes: 'Controleer de bindingen' }]);
      booking.skis = data.skis;
      booking.status = 'received';
      booking.items = [{ id: 'item-1', ...data.items[0], type: 'ski', status: 'received' }];
      return route.fulfill({ json: { saved: true } });
    }
    if (!authorized) return route.fulfill({ status: 401, json: { error: 'Meld je aan als beheerder.' } });
    const params = new URL(req.url()).searchParams;
    if (params.has('kpi')) return route.fulfill({ json:kpi() });
    if (params.has('week')) return route.fulfill({ json: week });
    if (params.has('overview')) return route.fulfill({ json: {
      drop: [], pickup: [], planned: Number(booking.status === 'planned'),
      received: booking.items.filter(item => item.status === 'received').length,
      working: booking.items.filter(item => item.status === 'working').length,
      ready_pickups: allBookings.filter(row => row.status === 'ready').length,
      scheduled_pickups: allBookings.filter(row => row.status === 'ready' && row.pickup_at).length,
      next_work: allBookings.filter(row => ['received','working'].includes(row.status)), week,
    } });
    if (params.has('notifications')) return route.fulfill({ json: [] });
    return route.fulfill({ json: { bookings: [booking], hasNext: false } });
  });
  await page.locator('#workshop-login').getByLabel('E-mailadres', { exact: true }).fill('beheer@example.test');
  await page.getByLabel('Wachtwoord').fill('uitsluitend-test');
  await page.getByRole('button', { name: 'Aanmelden' }).click();
  const tiles = page.getByRole('navigation', { name: 'Werkplaatstaken' });
  await tiles.waitFor();
  assert.equal(await tiles.getByRole('link').count(), 5);
  assert.equal(await page.locator('.workshop-brand').evaluate(el => getComputedStyle(el).color), 'rgb(184, 32, 24)');
  assert.equal(await tiles.locator('.workshop-tile-symbol').first().evaluate(el => getComputedStyle(el).color), 'rgb(184, 32, 24)');
  await page.locator('#workshop-overview .workshop-flow-link[data-status="ready"]').first().waitFor();
  assert.equal(await page.locator('#workshop-overview .workshop-flow-link[data-status="ready"] .workshop-badge').first().evaluate(el => getComputedStyle(el).color), 'rgb(22, 72, 45)');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await tiles.getByRole('link',{name:'KPI',exact:true}).click();
  await page.getByRole('heading',{name:'KPI',exact:true}).waitFor();
  await page.getByLabel('Beginaantal paren ski’s').fill('32');
  await page.getByLabel('Beginaantal snowboards').fill('31');
  page.once('dialog',dialog=>dialog.accept());
  await page.getByRole('button',{name:'Beginsituatie activeren'}).click();
  await page.getByText('Beginsituatie en tarieven opgeslagen.').waitFor();
  assert.equal(await page.locator('#kpi-skis').textContent(),'32');
  assert.equal(await page.locator('#kpi-snowboards').textContent(),'31');
  await page.getByLabel('Omschrijving (zonder klantgegevens)').fill('Herstelling belag');
  await page.getByLabel('Extra bedrag (€)',{exact:true}).fill('7.50');
  await page.getByRole('button',{name:'Bedrag toevoegen'}).click();
  await page.getByText('Extra bedrag toegevoegd.').waitFor();
  assert.ok((await page.locator('#kpi-extra-total').textContent()).includes('7,50'));
  page.once('dialog',dialog=>dialog.accept());
  await page.getByRole('button',{name:'Corrigeer registratie: Herstelling belag'}).click();
  await page.getByText('Extra bedrag ingetrokken.').waitFor();
  assert.ok((await page.locator('#kpi-extra-total').textContent()).includes('0,00'));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByRole('link',{name:'Overzicht'}).click();
  await page.getByRole('link', { name: /Afhalen gepland/ }).click();
  await page.getByRole('heading', { name: 'Afhalen gepland' }).waitFor();
  await page.locator('#booking-results').getByText(/Afhalen ·/).waitFor();
  const pickupCard = page.locator('#booking-results > details').first();
  await pickupCard.locator(':scope > summary').click();
  assert.equal(await pickupCard.getByText('Contactgegevens', { exact: true }).isVisible(), true);
  assert.equal(await pickupCard.getByRole('link', { name: '0470000000' }).isVisible(), true);
  assert.equal(await pickupCard.getByRole('link', { name: 'test@example.test' }).isVisible(), true);
  assert.equal(await pickupCard.getByRole('link', { name: '0470000000' }).getAttribute('href'), 'tel:0470000000');
  assert.equal(await pickupCard.getByRole('link', { name: 'test@example.test' }).getAttribute('href'), 'mailto:test@example.test');
  await pickupCard.getByText('Interne notitie toevoegen', { exact: true }).click();
  await pickupCard.getByRole('textbox', { name: 'Interne notitie' }).fill('Controleer de bindingen');
  await pickupCard.getByRole('button', { name: 'Notitie opslaan' }).click();
  await pickupCard.getByText('Notitie opgeslagen.', { exact: true }).waitFor();
  assert.equal(readyBooking.internal_notes, 'Controleer de bindingen');
  await pickupCard.getByText('Afhaling wijzigen', { exact: true }).click();
  await pickupCard.getByLabel('Afhaaldatum').fill(later);
  await pickupCard.getByLabel('Afhaaltijdslot').selectOption('18:00');
  await pickupCard.getByRole('button', { name: 'Afhaling opslaan' }).click();
  await page.getByText('Afhaling ingepland.', { exact: true }).waitFor();
  assert.equal(readyBooking.pickup_at, later + 'T17:00:00Z');
  assert.equal(await page.locator('#booking-results').getByText('Mobiele klant', { exact: true }).count(), 0);
  await page.getByRole('link', { name: 'Overzicht' }).click();
  await tiles.getByRole('link', { name: 'Instellingen' }).click();
  await page.getByRole('heading', { name: 'Instellingen' }).waitFor();
  assert.equal(await page.locator('#outbox-refresh').isVisible(), false);
  await page.getByText('E-mailverzendingen', { exact: true }).click();
  assert.equal(await page.locator('#outbox-refresh').isVisible(), true);
  await page.getByRole('link', { name: 'Overzicht' }).click();
  await tiles.getByRole('link', { name: 'Planning' }).click();
  await page.getByRole('heading', { name: 'Planning', exact: true }).waitFor();
  await page.locator('#planning-calendar').waitFor();
  const capacity = await page.locator('#planning-summary').textContent();
  const halfHour = page.getByRole('button', { name: '18:30', exact: true });
  await halfHour.click();
  await page.waitForFunction(() => {
    const button = document.querySelector('[data-start="18:30"]');
    return button?.getAttribute('aria-pressed') === 'true' && !button.disabled;
  });
  await halfHour.click();
  await page.waitForFunction(() => {
    const button = document.querySelector('[data-start="18:30"]');
    return button?.getAttribute('aria-pressed') === 'false' && !button.disabled;
  });
  assert.equal(await page.locator('#planning-summary').textContent(), capacity);
  await page.getByRole('button', { name: 'Afwezig', exact: true }).click();
  await page.getByText('Afwezig. Geen onderhoud, afleveringen of afhalingen.').waitFor();
  assert.equal(await halfHour.isDisabled(), true);
  await page.getByRole('button', { name: 'Afwezig opheffen' }).click();
  await page.waitForFunction(() => !document.querySelector('[data-start="18:30"]').disabled);
  const oldWeek = await page.locator('#planning-range').textContent();
  await page.getByRole('button', { name: 'Volgende week' }).click();
  assert.notEqual(await page.locator('#planning-range').textContent(), oldWeek);
  await page.getByRole('link', { name: 'Overzicht' }).click();
  await tiles.getByRole('link', { name: 'Reservaties' }).click();
  await page.locator('#booking-results .workshop-record > summary').click();
  assert.equal(await page.locator('#booking-results .workshop-record > summary').count(), 1);
  assert.equal(await page.locator('#booking-results').getByText('Klant klaar voor afhaling').count(), 0);
  await page.getByRole('button', { name: 'Wijzigen' }).click();
  assert.equal(await page.locator('#admin-booking').isVisible(), true);
  assert.equal(await page.locator('#admin-booking').getByLabel('Adres (optioneel)').isVisible(), false);
  await page.getByRole('button', { name: 'Sluiten', exact: true }).click();
  await page.getByRole('link', { name: 'Overzicht' }).click();
  await tiles.getByRole('link', { name: 'Werkvoorraad' }).click();
  assert.equal(await page.getByRole('heading', { name: 'Reservaties', exact: true }).isVisible(), false);
  const bench = page.locator('#werkvoorraad');
  await bench.getByText('Mobiele klant', { exact: true }).click();
  await bench.locator('summary').filter({ hasText: /^Ontvangen$/ }).click();
  await bench.getByText(/paar ski’s.*aanpassen/).click();
  assert.equal(await bench.getByLabel('Merk').first().isVisible(), false);
  await bench.getByLabel('Ontvangen paar ski’s').fill('1');
  await page.waitForFunction(() => document.querySelectorAll('#werkvoorraad input[name=label]').length === 1);
  await bench.getByText('Meer gegevens', { exact: true }).tap();
  await bench.getByLabel('Merk', { exact: true }).fill('Testmerk');
  await bench.getByLabel('Opmerking', { exact: true }).fill('Controleer de bindingen');
  const saving = page.waitForResponse(response => response.url().endsWith('/api/workshop-admin') &&
    response.request().method() === 'POST' && response.request().postDataJSON().action === 'receive');
  await bench.getByRole('button', { name: 'Ontvangst bevestigen' }).tap();
  assert.ok((await saving).ok());
  await bench.getByRole('heading', { name: 'Label 1 · Paar ski’s' }).waitFor();
  await bench.getByText('Testmerk · Controleer de bindingen', { exact: true }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const working = bench.getByRole('button', { name: 'In onderhoud', exact: true });
  assert.equal(await working.getAttribute('data-status'), 'working');
  assert.equal(await bench.getByRole('link', { name: 'Stuur WhatsApp' }).count(), 0);
  assert.equal(await bench.locator('.workshop-item button:visible').count(), 1);
  await working.click();
  await bench.locator('.workshop-item .workshop-badge[data-status="working"]').waitFor();
  assert.equal(await bench.locator('.workshop-item button:visible').count(), 1);
  await page.getByRole('link', { name: 'Overzicht' }).click();
  await tiles.getByRole('link', { name: 'Planning' }).click();
  await page.locator('#planning-work').getByRole('link', { name: /SM-42/ }).waitFor();
  await page.getByRole('link', { name: 'Overzicht' }).click();
  await page.getByRole('link', { name: /Klaar en nog af te halen/ }).click();
  await bench.getByText('Klant klaar voor afhaling', { exact: true }).waitFor();
  await bench.getByText('Mobiele klant', { exact: true }).waitFor({ state: 'hidden' });
  await bench.getByRole('link', { name: 'In onderhoud', exact: true }).click();
  await bench.getByText('Mobiele klant', { exact: true }).click();
  await bench.getByRole('button', { name: 'Klaar', exact: true }).click();
  await bench.getByText('Geen open reservaties gevonden.').waitFor();
  await bench.getByRole('link', { name: 'Klaar voor afhaling', exact: true }).click();
  await bench.getByText('Mobiele klant', { exact: true }).click();
  const whatsapp = bench.getByRole('link', { name: 'Stuur WhatsApp' });
  const draft = new URL(await whatsapp.getAttribute('href'));
  assert.equal(draft.pathname, '/32470000000');
  assert.match(draft.searchParams.get('text'), /klaar om af te halen \(SM-42\)/);
  assert.ok(draft.searchParams.get('text').includes(pickupUrl));
  const customerLink = draft.searchParams.get('text').match(/http[^\s]+/)[0];
  await bench.getByRole('button', { name: 'Afgehaald', exact: true }).click();
  await bench.getByText('Mobiele klant', { exact: true }).waitFor({ state: 'hidden' });
  await page.getByRole('link', { name: 'Overzicht' }).click();
  await tiles.getByRole('link', { name: 'Reservaties' }).click();
  await page.locator('#booking-search summary').click();
  await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('history');
  await page.locator('#booking-results .workshop-record > summary').click();
  await page.getByText('Label 1 · Paar ski’s · Afgehaald', { exact: true }).waitFor();
  await page.getByRole('link',{name:'Overzicht'}).click();
  await tiles.getByRole('link',{name:'KPI',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#kpi-skis').textContent==='33');

  let pickup = 0;
  let pickupAt = null;
  await page.route('**/api/workshop-status', route => {
    const data = route.request().postDataJSON();
    assert.equal(data.token, 'test-status-token');
    if (data.action === 'slots') return route.fulfill({ json: { slots: [{ start: '18:00', end: '18:30' }] } });
    if (data.action === 'pickup') {
      pickup++;
      pickupAt = data.date + 'T17:00:00Z';
    }
    return route.fulfill({ json: { booking: {
      reference_number: '42', status: 'ready', drop_at: future + 'T17:00:00Z', due_date: preferred,
      skis: 1, snowboards: 0, pickup_at: pickupAt,
    } } });
  });
  await page.goto(customerLink);
  await page.getByRole('heading', { name: 'Kies je afhaalmoment' }).waitFor();
  assert.ok(!page.url().includes('test-status-token'));
  await page.getByRole('heading', { name: 'Reservatie SM-42' }).waitFor();
  await page.getByLabel('Afhaaldatum', { exact: true }).fill(preferred);
  await page.getByRole('combobox', { name: 'Tijdslot' }).selectOption('18:00');
  await page.getByRole('button', { name: 'Bevestig afhaalmoment' }).click();
  await page.getByText('Je afhaalmoment is opgeslagen.').waitFor();
  assert.equal(pickup, 1);
  assert.equal(await page.locator('#customer-pickup').isVisible(), false);
  await page.getByRole('button', { name: 'Afhaalmoment wijzigen' }).click();
  await page.getByLabel('Afhaaldatum', { exact: true }).fill(later);
  await page.getByRole('combobox', { name: 'Tijdslot' }).selectOption('18:00');
  await page.getByRole('button', { name: 'Bevestig afhaalmoment' }).click();
  await page.getByText('Je afhaalmoment is opgeslagen.').waitFor();
  assert.equal(pickup, 2);
  assert.equal(pickupAt, later + 'T17:00:00Z');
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
