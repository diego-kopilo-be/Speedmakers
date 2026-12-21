import { timingSafeEqual } from 'node:crypto';
import { flushExcelExports } from '../src/lib/excel-export-server.mjs';
import { flushNotifications } from '../src/lib/outbox-server.mjs';
import { configFromEnvironment, prepareResponse, sendError, WorkshopError } from '../src/lib/workshop-server.mjs';

export default async function handler(req, res) {
  prepareResponse(res);
  try {
    const secret = process.env.CRON_SECRET;
    const received = Buffer.from(String(req.headers.authorization || ''));
    const expected = Buffer.from('Bearer ' + secret);
    if (req.method !== 'GET' || !secret || received.length !== expected.length || !timingSafeEqual(received, expected)) {
      throw new WorkshopError(401, 'Geen toegang.');
    }
    const config = configFromEnvironment();
    const [result, excel] = await Promise.all([flushNotifications(config), flushExcelExports(config)]);
    if (!result.configured) throw new WorkshopError(503, 'E-mailverzending is nog niet ingesteld.');
    return res.status(200).json({ ...result, excel });
  } catch (error) {
    return sendError(res, error);
  }
}
