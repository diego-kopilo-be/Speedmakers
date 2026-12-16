import { customerStatus } from '../src/lib/status-server.mjs';
import { tryNotificationDelivery } from '../src/lib/outbox-server.mjs';
import { configFromEnvironment, jsonBody, prepareResponse, requireSameOrigin, sendError, WorkshopError } from '../src/lib/workshop-server.mjs';

export default async function handler(req, res) {
  prepareResponse(res);
  try {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      throw new WorkshopError(405, 'Ongeldige aanvraag.');
    }
    requireSameOrigin(req);
    const config = configFromEnvironment();
    const input = jsonBody(req);
    const result = await customerStatus(input, config);
    if (input.action === 'pickup') await tryNotificationDelivery(config);
    return res.status(200).json(result);
  } catch (error) {
    return sendError(res, error);
  }
}
