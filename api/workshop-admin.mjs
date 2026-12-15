import {
  adminBooking, bookingHistory, requireAdmin, sessionCookie, sessionToken, signIn, signOut,
} from '../src/lib/admin-server.mjs';
import {
  configFromEnvironment, jsonBody, prepareResponse, requestScope, requireSameOrigin, sendError, WorkshopError,
} from '../src/lib/workshop-server.mjs';

import { changePlanning, readWeek } from '../src/lib/planning-server.mjs';

import { changeWorkbench, readQueue, readOverview } from '../src/lib/workbench-server.mjs';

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
      if (params.has('queue')) return res.status(200).json(await readQueue(params.get('queue'), config));
      if (params.has('overview')) return res.status(200).json(await readOverview(config));
      if (params.has('week')) return res.status(200).json(await readWeek(params.get('week'), config));
      return res.status(200).json(await bookingHistory(config, params));
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      throw new WorkshopError(405, 'Ongeldige aanvraag.');
    }
    requireSameOrigin(req);
    const input = jsonBody(req);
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
    if (input.area === 'workbench') return res.status(200).json(await changeWorkbench(input, config));
    if (input.area === 'planning') return res.status(200).json(await changePlanning(input, config));
    return res.status(200).json(await adminBooking(input, config));
  } catch (error) {
    return sendError(res, error);
  }
}
