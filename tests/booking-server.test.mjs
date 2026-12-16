import { test } from 'node:test';
import assert from 'node:assert/strict';
import { availableSlots, bookingFields, brusselsTime, saveBooking } from '../src/lib/booking-server.mjs';
import { bookingHistory, requireAdmin } from '../src/lib/admin-server.mjs';
import { whatsAppUrl } from '../src/lib/workshop-browser.mjs';

const input = {
  requestId: '4eb33593-d91b-43f9-aeec-63e6f4a987fa', name: 'Test klant', email: 'klant@example.com',
  phone: '0470 00 00 00', address: 'Testadres', skis: 1, snowboards: 0,
  dropDate: '2027-01-08', dropSlot: '18:00', dueDate: '2027-01-10', notes: '',
};
const config = { url: 'https://db.example.com', key: 'server-only' };

test('Belgian standard time, summer time, and skipped local time', () => {
  assert.equal(brusselsTime('2027-01-08', '18:00').toISOString(), '2027-01-08T17:00:00.000Z');
  assert.equal(brusselsTime('2027-07-09', '18:00').toISOString(), '2027-07-09T16:00:00.000Z');
  assert.equal(brusselsTime('2027-03-28', '02:30'), null);
});
test('a booking accepts either contact channel and normalizes the unused field', () => {
  const emailOnly = bookingFields({ ...input, phone: undefined });
  assert.equal(emailOnly.email, input.email);
  assert.equal(emailOnly.phone, '');
  const phoneOnly = bookingFields({ ...input, email: '  ' });
  assert.equal(phoneOnly.email, '');
  assert.equal(phoneOnly.phone, input.phone);
});

test('a booking rejects missing contact details, invalid contact values and empty material', () => {
  assert.throws(() => bookingFields({ ...input, email: '', phone: '  ' }), { status: 422 });
  assert.throws(() => bookingFields({ ...input, email: 'geen-adres', phone: '' }), { status: 422 });
  assert.throws(() => bookingFields({ ...input, email: '', phone: '123' }), { status: 422 });
  assert.throws(() => bookingFields({ ...input, skis: 0 }), { status: 422 });
});
test('network retries preserve the request ID sent to the database', async () => {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push(JSON.parse(options.body));
    if (calls.length === 1) throw new Error('Connection interrupted');
    return Response.json({ reference: '42', duplicate: true });
  };
  await assert.rejects(saveBooking(input, { ...config, fetcher }, 'hashed-client'));
  assert.deepEqual(await saveBooking(input, { ...config, fetcher }, 'hashed-client'), { reference: '42', duplicate: true });
  assert.deepEqual(calls[0], calls[1]);
});
test('availability excludes the blocked and elapsed handover slots', async () => {
  const fetcher = async (url, options) => {
    assert.match(url, /workshop_handover_times$/);
    assert.equal(JSON.parse(options.body).p_day, input.dropDate);
    return Response.json(['2027-01-08T17:00:00+00:00', '2027-01-08T17:30:00+00:00',
      '2027-01-08T18:30:00+00:00', '2027-01-08T19:00:00+00:00']);
  };
  const result = await availableSlots(input.dropDate, { ...config, fetcher }, new Date('2027-01-08T17:29Z'));
  assert.deepEqual(result.map(slot => slot.start), ['18:30', '19:30', '20:00']);
});
test('custom handover slots outside the original evening window are offered', async () => {
  const localBooking = bookingFields({ ...input, dropSlot: '12:00' });
  assert.equal(localBooking.drop_at, '2027-01-08T11:00:00.000Z');
  const fetcher = async () => Response.json([localBooking.drop_at]);
  assert.deepEqual(await availableSlots(input.dropDate, { ...config, fetcher }, new Date('2027-01-08T10:00Z')), [{ start: '12:00', end: '12:30' }]);
});
test('an absent day has no handover slots', async () => {
  const fetcher = async () => Response.json([]);
  const result = await availableSlots(input.dropDate, { ...config, fetcher }, new Date('2027-01-08T17:00Z'));
  assert.deepEqual(result, []);
});
test('authentication without the explicit allowlist is denied', async () => {
  const fetcher = async url => Response.json(url.includes('/auth/') ? { id: input.requestId } : []);
  await assert.rejects(requireAdmin('access-token', { ...config, fetcher }), { status: 401 });
});
test('server search receives the search term, filter and page', async () => {
  const fetcher = async (url, options) => {
    assert.match(url, /workshop_search_bookings$/);
    assert.deepEqual(JSON.parse(options.body), { p_query: 'SM-1050', p_status: 'history', p_page: 2 });
    return Response.json(Array.from({ length: 26 }, (_, index) => ({ reference_number: index })));
  };
  const page = await bookingHistory({ ...config, fetcher }, new URLSearchParams('q=SM-1050&status=history&page=2'));
  assert.equal(page.bookings.length, 25);
  assert.equal(page.hasNext, true);
});

test('WhatsApp drafts normalize Belgian and international numbers', () => {
  const draft = whatsAppUrl('0470 00 00 00', 'Je materiaal is klaar (SM-42).');
  assert.equal(new URL(draft).pathname, '/32470000000');
  assert.equal(new URL(draft).searchParams.get('text'), 'Je materiaal is klaar (SM-42).');
  assert.equal(new URL(whatsAppUrl('0033 6 12 34 56 78', 'Test')).pathname, '/33612345678');
  assert.equal(whatsAppUrl('', 'Test'), null);
  assert.equal(whatsAppUrl('0470', 'Test'), null);
});
