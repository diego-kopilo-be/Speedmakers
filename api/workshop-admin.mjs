import {
  adminBooking, bookingHistory, requireAdmin, sessionCookie, sessionToken, signIn, signOut,
} from '../src/lib/admin-server.mjs';
import {
  configFromEnvironment, jsonBody, prepareResponse, requestScope, requireSameOrigin, sendError, WorkshopError,
} from '../src/lib/workshop-server.mjs';

import { changeKpi, readKpi } from '../src/lib/kpi-server.mjs';
import { changePlanning, readWeek } from '../src/lib/planning-server.mjs';

import { changeWorkbench, readQueue, readOverview } from '../src/lib/workbench-server.mjs';

import { tryNotificationDelivery } from '../src/lib/outbox-server.mjs';
import { uuidPattern } from '../src/lib/booking-server.mjs';
import { rpc } from '../src/lib/workshop-server.mjs';

function cookie(token, maxAge) {
  return sessionCookie + '=' + token + '; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=' + maxAge;
}

export default async function handler(req, res) {
  prepareResponse(res);
  try {
    const config = configFromEnvironment();
    const token = sessionToken(req);
    if (req.method === 'GET') {
      await requireAdmin(token, config);
      const params = new URL(req.url, 'https://speedmakers.eu').searchParams;
      if (params.has('notifications')) return res.status(200).json(await rpc('workshop_notifications_admin', { p_action: 'list', p_id: null }, config));
      if (params.has('kpi')) return res.status(200).json(await readKpi(config));
      if (params.has('overview')) return res.status(200).json(await readOverview(config));
      if (params.has('week')) return res.status(200).json(await readWeek(params.get('week'), config));
      return res.status(200).json(await bookingHistory(config, new URLSearchParams()));
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      throw new WorkshopError(405, 'Ongeldige aanvraag.');
    }
    requireSameOrigin(req);
    const input = jsonBody(req, 256000);
    if (input.action === 'login') {
      const session = await signIn(input, config, requestScope(req, 'login', config));
      res.setHeader('Set-Cookie', cookie(session.access_token, Math.min(3600, session.expires_in)));
      return res.status(200).json({ signedIn: true });
    }
    if (input.action === 'logout') {
      res.setHeader('Set-Cookie', cookie('', 0));
      await signOut(token, config);
      return res.status(200).json({ signedOut: true });
    }
    await requireAdmin(token, config);
    if (input.action === 'search-bookings') {
      const params = new URLSearchParams({ q: input.q ?? '', status: input.status ?? 'active', page: input.page ?? '1' });
      return res.status(200).json(await bookingHistory(config, params));
    }
    if (input.action === 'search-queue') {
      return res.status(200).json(await readQueue(input.q, config, input.stage));
    }
    if (input.area === 'communications') {
      if (!uuidPattern.test(input.id) || !['retry', 'revoke', 'anonymize'].includes(input.action)) {
        throw new WorkshopError(422, 'Ongeldige actie.');
      }
      const result = await rpc('workshop_notifications_admin', { p_action: input.action, p_id: input.id }, config);
      if (input.action === 'retry') await tryNotificationDelivery(config);
      return res.status(200).json(result);
    }
    if (input.area === 'workbench') {
      const result = await changeWorkbench(input, config);
      if (result.status === 'ready') await tryNotificationDelivery(config);
      return res.status(200).json(result);
    }
    if (input.area === 'kpi') return res.status(200).json(await changeKpi(input, config));
    if (input.area === 'planning') return res.status(200).json(await changePlanning(input, config));
    const result = await adminBooking(input, config);
    if (input.action === 'schedule-pickup' || (input.action === 'create' && !result.duplicate)) {
      await tryNotificationDelivery(config);
    }
    return res.status(200).json(result);
  } catch (error) {
    return sendError(res, error);
  }
}
