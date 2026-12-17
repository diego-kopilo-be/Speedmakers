import { createHmac, timingSafeEqual } from 'node:crypto';
import { availableSlots, brusselsTime, uuidPattern } from './booking-server.mjs';
import { isHalfHour, slots } from './workshop.mjs';
import { rpc, supabase, WorkshopError } from './workshop-server.mjs';

export function signedStatusToken(id, nonce, secret) {
  if (!secret) throw new WorkshopError(503, 'De werkplaats is tijdelijk niet beschikbaar.');
  const signature = createHmac('sha256', secret).update('customer-status:' + id + ':' + nonce).digest('base64url');
  return id + '.' + signature;
}

export function customerStatusUrl(id, nonce, secret, base) {
  const url = new URL('/reservatiestatus/', base);
  url.hash = signedStatusToken(id, nonce, secret);
  return url.href;
}

function statusLinkActive(booking, now) {
  return Boolean(booking?.status_nonce) && Date.parse(booking.status_expires_at) > +now;
}

export async function attachPickupUrls(bookings, config, now = new Date()) {
  const readyIds = bookings.filter(booking => booking.status === 'ready' && uuidPattern.test(booking.id))
    .map(booking => booking.id);
  if (!readyIds.length || !config.statusSecret || !config.appBaseUrl) return bookings;
  let base;
  try {
    base = new URL(config.appBaseUrl);
  } catch {
    return bookings;
  }
  if (base.protocol !== 'https:' || base.username || base.password) return bookings;

  const params = new URLSearchParams({
    select: 'id,status_nonce,status_expires_at',
    id: 'in.(' + readyIds.join(',') + ')',
    status: 'eq.ready',
  });
  const rows = await supabase('/rest/v1/bookings?' + params, config);
  const links = new Map(rows.filter(booking => statusLinkActive(booking, now)).map(booking => [
    booking.id, customerStatusUrl(booking.id, booking.status_nonce, config.statusSecret, base),
  ]));
  return bookings.map(booking => links.has(booking.id) ? { ...booking, pickup_url: links.get(booking.id) } : booking);
}

function statusLinkError() {
  return new WorkshopError(404, 'Deze persoonlijke link is ongeldig of verlopen.');
}

export async function customerBooking(token, config, now = new Date()) {
  if (typeof token !== 'string' || !/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/.test(token)) throw statusLinkError();
  const id = token.split('.')[0];
  if (!uuidPattern.test(id)) throw statusLinkError();
  const [booking] = await supabase('/rest/v1/bookings?id=eq.' + id +
    '&select=id,reference_number,status,drop_at,due_date,pickup_at,skis,snowboards,status_nonce,status_expires_at', config);
  if (!statusLinkActive(booking, now) ||
      !timingSafeEqual(Buffer.from(token), Buffer.from(signedStatusToken(id, booking.status_nonce, config.statusSecret)))) {
    throw statusLinkError();
  }
  return booking;
}

export async function customerStatus(input, config) {
  const booking = await customerBooking(input.token, config);
  if (input.action === 'slots') {
    if (booking.status !== 'ready') throw new WorkshopError(409, 'Je materiaal is nog niet klaar om af te halen.');
    return { slots: await availableSlots(input.date, config) };
  }
  if (input.action === 'pickup') {
    const { date, time } = input;
    if (!slots(date).length || !isHalfHour(time)) throw new WorkshopError(422, 'Kies een geldig afhaalmoment.');
    const pickup = brusselsTime(date, time);
    if (!pickup) throw new WorkshopError(422, 'Kies een geldig afhaalmoment.');
    await rpc('workshop_customer_pickup_with_notice', { p_id: booking.id, p_nonce: booking.status_nonce, p_slot: pickup }, config);
    return { saved: true, booking: publicBooking({ ...booking, pickup_at: pickup }) };
  }
  if (input.action !== 'status') throw new WorkshopError(400, 'Ongeldige aanvraag.');
  return { booking: publicBooking(booking) };
}

function publicBooking(booking) {
  const { reference_number, status, drop_at, due_date, pickup_at, skis, snowboards } = booking;
  return { reference_number, status, drop_at, due_date, pickup_at, skis, snowboards };
}
