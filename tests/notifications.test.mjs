import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachPickupUrls, customerStatusUrl, signedStatusToken, customerBooking, customerStatus } from '../src/lib/status-server.mjs';
import { deliverNotification } from '../src/lib/outbox-server.mjs';

const id = 'fd6b2cf4-ef66-45a3-b7d7-3f2648d0f898';
const nonce = '24b065d6-b169-49e1-8a2d-12674d97b03f';
const token = signedStatusToken(id, nonce, 'secret-for-test');
const record = {
  status_nonce: nonce, status_expires_at: '2099-12-30T00:00:00.000Z',
  id, reference_number: '42', status: 'ready', drop_at: '2027-01-08T17:00:00Z',
  due_date: '2027-01-09', pickup_at: null, skis: 1, snowboards: 0,
};
const config = {
  statusSecret: 'secret-for-test', url: 'https://db.example.test', key: 'stub',
  fetcher: async () => Response.json([record]),
};
const event = {
  id, lease: 'stub-lease', nonce, booking_id: id, kind: 'booked', event_key: 'workshop/' + id + '/booked',
  payload: { reference: '42', name: 'Testklant', email: 'klant@example.test', drop: record.drop_at, due: record.due_date, skis: 1, snowboards: 0 },
};

test('customer sees one booking and no authentication material', async () => {
  const { booking } = await customerStatus({ action: 'status', token }, config);
  assert.equal(booking.reference_number, '42');
  assert.equal(booking.status_nonce, undefined);
  assert.equal(booking.id, undefined);
  assert.equal(booking.email, undefined);
});
test('revoked, expired and modified status links are rejected', async () => {
  for (const change of [{ status_nonce: null }, { status_expires_at: null }, { status_expires_at: '2025-01-01T00:00:00Z' }]) {
    const fetcher = async () => Response.json([{ ...record, ...change }]);
    await assert.rejects(customerBooking(token, { ...config, fetcher }), { status: 404 });
  }
  const firstSignatureCharacter = token.indexOf('.') + 1;
  const modified = token.slice(0, firstSignatureCharacter) +
    (token[firstSignatureCharacter] === 'a' ? 'b' : 'a') + token.slice(firstSignatureCharacter + 1);
  await assert.rejects(customerBooking(modified, config), { status: 404 });
});
test('ambiguous resend failure is retried using the same idempotency key and preview recipient', async () => {
  const results = [];
  const deliveries = [];
  const db = { ...config, fetcher: async (url, options) => {
    assert.match(url, /workshop_finish_notification$/);
    results.push(JSON.parse(options.body));
    return new Response(null, { status: 204 });
  } };
  const resend = async (url, options) => {
    assert.equal(url, 'https://api.resend.com/emails');
    deliveries.push(options);
    if (deliveries.length === 1) throw new Error('Temporary interruption');
    return Response.json({ id: 'mail-id' });
  };
  const settings = { apiKey: 'staff-only', from: 'workshop@example.test', base: new URL('https://preview.example.test'), recipient: 'preview@example.test' };
  assert.equal(await deliverNotification(event, db, settings, resend), false);
  assert.equal(await deliverNotification(event, db, settings, resend), true);
  assert.equal(results[0].p_error, 'retry');
  assert.equal(results[1].p_delivery, 'mail-id');
  assert.equal(deliveries[0].headers['Idempotency-Key'], deliveries[1].headers['Idempotency-Key']);
  const payload = JSON.parse(deliveries[1].body);
  assert.deepEqual(payload.to, ['preview@example.test']);
  assert.match(payload.text, /SM-42/);
  assert.match(payload.text, /reservatiestatus\/#/);
});

test('ready admin reservations receive a private link shared by WhatsApp and email', async () => {
  const planned = { id: '649c64cb-3a65-4f34-9295-da49f32bb667', status: 'planned' };
  const ready = { id, status: 'ready', reference_number: '42' };
  const appBaseUrl = 'https://speedmakers.example.test';
  const fetcher = async address => {
    const params = new URL(address).searchParams;
    assert.equal(params.get('status'), 'eq.ready');
    assert.equal(params.get('id'), 'in.(' + id + ')');
    return Response.json([record]);
  };
  const [booked, waiting] = await attachPickupUrls([ready, planned], { ...config, appBaseUrl, fetcher });
  assert.equal(booked.pickup_url, customerStatusUrl(id, nonce, config.statusSecret, appBaseUrl));
  assert.equal(new URL(booked.pickup_url).hash.slice(1), token);
  assert.equal(booked.status_nonce, undefined);
  assert.equal(waiting.pickup_url, undefined);
  for (const change of [{ status_nonce: null }, { status_expires_at: null }, { status_expires_at: '2025-01-01T00:00:00Z' }]) {
    const expired = await attachPickupUrls([ready], { ...config, appBaseUrl, fetcher: async () => Response.json([{ ...record, ...change }]) });
    assert.equal(expired[0].pickup_url, undefined);
  }

  let deliveredText;
  const settings = { apiKey: 'staff-only', from: 'workshop@example.test', base: new URL(appBaseUrl), recipient: 'preview@example.test' };
  const deliveryDb = { ...config, fetcher: async () => new Response(null, { status: 204 }) };
  await deliverNotification({ ...event, kind: 'ready' }, deliveryDb, settings, async (address, options) => {
    deliveredText = JSON.parse(options.body).text;
    return Response.json({ id: 'mail-id' });
  });
  assert.ok(deliveredText.includes(booked.pickup_url));
});

test('web reservation notice uses the administrator recipient and the signed-in workshop page', async () => {
  const settings = { apiKey: 'staff-only', from: 'workshop@example.test', base: new URL('https://speedmakers.example.test') };
  const db = { ...config, fetcher: async () => new Response(null, { status: 204 }) };
  const { name, ...payload } = event.payload;
  const notice = { ...event, nonce: null, kind: 'admin_booked', payload: { ...payload, email: 'beheer@example.test' } };
  for (const recipient of [undefined, 'preview@example.test']) {
    await deliverNotification(notice, db, { ...settings, recipient }, async (url, options) => {
      const body = JSON.parse(options.body);
      assert.deepEqual(body.to, [recipient ?? 'beheer@example.test']);
      assert.match(body.subject, /Nieuwe webreservatie SM-42/);
      assert.match(body.text, /https:\/\/speedmakers\.example\.test\/werkplaats\//);
      assert.doesNotMatch(body.text, /reservatiestatus|Testklant/);
      return Response.json({ id: 'mail-id' });
    });
  }
});

test('pickup notice directs a workshop administrator to the scheduled pickups', async () => {
  const settings = { apiKey: 'staff-only', from: 'workshop@example.test', base: new URL('https://speedmakers.example.test') };
  const db = { ...config, fetcher: async () => new Response(null, { status: 204 }) };
  const notice = { ...event, nonce: null, kind: 'admin_pickup',
    payload: { reference: '42', email: 'beheer@example.test', pickup: '2027-01-08T17:30:00Z' } };
  assert.equal(await deliverNotification(notice, db, settings, async (url, options) => {
    const body = JSON.parse(options.body);
    assert.deepEqual(body.to, ['beheer@example.test']);
    assert.match(body.subject, /Afhaalmoment gekozen voor SM-42/);
    assert.ok(body.text.includes('https://speedmakers.example.test/werkplaats/#afhalen-gepland'));
    return Response.json({ id: 'mail-id' });
  }), true);
});
