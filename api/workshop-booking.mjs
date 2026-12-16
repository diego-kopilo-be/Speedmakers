import { availableSlots, saveBooking } from '../src/lib/booking-server.mjs';
import {
  configFromEnvironment, jsonBody, prepareResponse, requestScope, requireSameOrigin, sendError, WorkshopError,
} from '../src/lib/workshop-server.mjs';

import { tryNotificationDelivery } from '../src/lib/outbox-server.mjs';

export default async function handler(req, res) {
  prepareResponse(res);
  try {
    const config = configFromEnvironment();
    if (req.method === 'GET') {
      const date = new URL(req.url, 'https://speedmakers.eu').searchParams.get('date');
      return res.status(200).json({ slots: date ? await availableSlots(date, config) : [] });
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      throw new WorkshopError(405, 'Ongeldige aanvraag.');
    }
    requireSameOrigin(req);
    const input = jsonBody(req);
    if (input.website) throw new WorkshopError(400, 'Ongeldige aanvraag.');
    const result = await saveBooking(input, config, requestScope(req, 'booking', config));
    if (!result.duplicate) await tryNotificationDelivery(config);
    return res.status(200).json(result);
  } catch (error) {
    return sendError(res, error);
  }
}
