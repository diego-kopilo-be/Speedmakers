import { attachPickupUrls } from './status-server.mjs';
import { bookingFields, pickupSlot, saveBooking, uuidPattern } from './booking-server.mjs';
import { rpc, supabase, WorkshopError } from './workshop-server.mjs';

export const sessionCookie = '__Host-speedmakers-workshop';

export function sessionToken(req) {
  return String(req.headers.cookie || '').split(';').map(part => part.trim())
    .find(part => part.startsWith(sessionCookie + '='))?.slice(sessionCookie.length + 1);
}

export async function requireAdmin(token, config) {
  const denied = new WorkshopError(401, 'Meld je aan als beheerder.');
  if (typeof token !== 'string' || token.length > 3500 || !/^[\w.-]+$/.test(token)) throw denied;
  const { id } = await supabase('/auth/v1/user', config, { auth: true, token });
  if (!uuidPattern.test(id)) throw denied;
  const allowed = await supabase('/rest/v1/admin_users?select=user_id&user_id=eq.' + id, config);
  if (!allowed.length) throw denied;
}

export async function signIn(input, config, scope) {
  const { email, password } = input;
  if (typeof email !== 'string' || !email.trim() || email.length > 254 ||
      typeof password !== 'string' || !password || password.length > 1024) {
    throw new WorkshopError(400, 'Vul je e-mailadres en wachtwoord in.');
  }
  if (!await rpc('workshop_rate_limit', { p_scope: scope, p_limit: 12 }, config)) {
    throw new WorkshopError(429, 'Te veel aanmeldpogingen. Probeer het later opnieuw.');
  }
  const session = await supabase('/auth/v1/token?grant_type=password', config, {
    auth: true, body: { email: email.trim(), password },
  });
  await requireAdmin(session.access_token, config);
  return session;
}

export async function signOut(token, config) {
  if (token) await supabase('/auth/v1/logout?scope=local', config, { auth: true, token, method: 'POST' });
}

const filters = ['active', 'history', 'planned', 'pickup-scheduled', 'received', 'working', 'ready', 'collected', 'cancelled'];

export async function bookingHistory(config, params) {
  const query = (params.get('q') || '').trim();
  const status = params.get('status') ?? 'active';
  const page = Number(params.get('page') ?? '1');
  if (query.length > 254 || !Number.isSafeInteger(page) || page < 1 || (status && !filters.includes(status))) {
    throw new WorkshopError(400, 'Controleer je zoekopdracht.');
  }
  const rows = await rpc('workshop_search_bookings', { p_query: query, p_status: status, p_page: page }, config);
  return { bookings: await attachPickupUrls(rows.slice(0, 25), config), hasNext: rows.length > 25 };
}

export async function adminBooking(input, config) {
  if (input.action === 'create') return saveBooking(input, config);
  if (input.action === 'schedule-pickup' && uuidPattern.test(input.id)) {
    const { previous } = input;
    if (previous !== null && (typeof previous !== 'string' || !Number.isFinite(Date.parse(previous)))) {
      throw new WorkshopError(422, 'Herlaad de reservatie en probeer opnieuw.');
    }
    await rpc('workshop_admin_pickup', {
      p_id: input.id, p_slot: pickupSlot(input.date, input.time).toISOString(), p_previous: previous,
    }, config);
    return { saved: true };
  }
  if (!uuidPattern.test(input.id) || !['update', 'cancel'].includes(input.action)) {
    throw new WorkshopError(400, 'Ongeldige aanvraag.');
  }
  await rpc('workshop_update_booking', {
    p_id: input.id, p_booking: input.action === 'cancel' ? null : bookingFields(input), p_cancel: input.action === 'cancel',
  }, config);
  return { saved: true };
}
