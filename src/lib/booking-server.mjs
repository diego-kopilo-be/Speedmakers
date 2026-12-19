import { isHalfHour, slots, validateBooking } from './workshop.mjs';
import { rpc, WorkshopError } from './workshop-server.mjs';

export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const requestPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const localTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Brussels', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

export function brusselsTime(date, time) {
  const local = date + 'T' + time + ':00';
  const nominal = Date.parse(local + 'Z');
  if (!Number.isFinite(nominal)) return null;
  return [1, 2].map(hours => new Date(nominal - hours * 3600000))
    .find(candidate => localTime.format(candidate).replace(' ', 'T') === local) || null;
}

export function pickupSlot(date, time) {
  const pickup = typeof date === 'string' && slots(date).length && isHalfHour(time) ? brusselsTime(date, time) : null;
  if (!pickup) throw new WorkshopError(422, 'Kies een geldig afhaalmoment.');
  return pickup;
}

export function bookingFields(input) {
  const address = input?.address ?? '';
  if (!validateBooking(input) || typeof address !== 'string' || address.length > 300) {
    throw new WorkshopError(422, 'Controleer je contactgegevens, materiaalaantallen en datums.');
  }
  const email = input.email?.trim() ?? '';
  const phone = input.phone?.trim() ?? '';
  if (phone && (!/^[+0-9 ()./-]+$/.test(phone) || phone.replace(/\D/g, '').length < 7)) {
    throw new WorkshopError(422, 'Controleer je contactgegevens, materiaalaantallen en datums.');
  }
  const drop = brusselsTime(input.dropDate, input.dropSlot);
  if (!drop) throw new WorkshopError(422, 'Kies een geldig tijdslot.');
  return {
    name: input.name.trim(), email, phone,
    address: address.trim() || null, skis: input.skis, snowboards: input.snowboards,
    drop_at: drop.toISOString(), due_date: input.dueDate, notes: input.notes.trim(),
  };
}

export async function saveBooking(input, config, scope = null) {
  if (!requestPattern.test(input?.requestId)) throw new WorkshopError(422, 'Ongeldige aanvraag.');
  const operation = scope === null ? 'workshop_create_booking' : 'workshop_create_web_booking';
  const result = await rpc(operation, {
    p_booking: bookingFields(input), p_request_id: input.requestId, p_scope: scope,
  }, config);
  if (result.limited) throw new WorkshopError(429, 'Te veel aanvragen. Probeer het later opnieuw.');
  return result;
}

export async function availableSlots(date, config, now = new Date()) {
  if (!slots(date).length) return [];
  const times = await rpc('workshop_handover_times', { p_day: date }, config);
  const duration = 30 * 60 * 1000;
  return times.map(time => Date.parse(time)).filter(time => time > +now).map(time => ({
    start: localTime.format(time).slice(11, 16),
    end: localTime.format(time + duration).slice(11, 16),
  }));
}
