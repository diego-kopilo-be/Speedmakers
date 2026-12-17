import { notification } from './notifications.mjs';
import { customerStatusUrl } from './status-server.mjs';
import { rpc } from './workshop-server.mjs';

const adminNotificationPaths = Object.freeze({
  __proto__: null,
  admin_booked: '/werkplaats/',
  admin_pickup: '/werkplaats/#afhalen-gepland',
});

function deliverySettings() {
  const { RESEND_API_KEY: apiKey, RESEND_FROM_EMAIL: from, APP_BASE_URL: baseUrl,
    VERCEL_ENV: environment, WORKSHOP_PREVIEW_EMAIL: previewEmail } = process.env;
  if (!apiKey || !from || !baseUrl || (environment !== 'production' && !previewEmail)) return null;
  const base = new URL(baseUrl);
  if (base.protocol !== 'https:' || base.username || base.password) return null;
  return { apiKey, from, base, recipient: environment === 'production' ? null : previewEmail };
}

export async function deliverNotification(event, config, settings, fetcher = fetch) {
  const adminPath = adminNotificationPaths[event.kind];
  const link = adminPath
    ? new URL(adminPath, settings.base).href
    : customerStatusUrl(event.booking_id, event.nonce, config.statusSecret, settings.base);
  const message = notification(event.kind, event.payload, link);
  let outcome = { p_delivery: null, p_error: 'retry' };
  try {
    const response = await fetcher('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + settings.apiKey, 'Content-Type': 'application/json', 'Idempotency-Key': event.event_key },
      body: JSON.stringify({ ...message, from: settings.from, to: [settings.recipient || event.payload.email] }),
      signal: AbortSignal.timeout(4500),
    });
    if (response.ok) {
      const delivery = await response.json();
      if (typeof delivery.id === 'string' && delivery.id) outcome = { p_delivery: delivery.id, p_error: null };
    } else if ([400, 401, 403, 404, 422].includes(response.status)) {
      outcome.p_error = 'invalid';
    }
  } catch {
    // The provider may have accepted the message. Keep the same idempotency key.
  }
  await rpc('workshop_finish_notification', { p_id: event.id, p_lease: event.lease, ...outcome }, config);
  return Boolean(outcome.p_delivery);
}

export async function flushNotifications(config, limit = 5, settings = deliverySettings()) {
  if (!settings || !config.statusSecret) return { configured: false, sent: 0 };
  const events = await rpc('workshop_claim_notifications', { p_limit: limit }, config);
  const results = await Promise.allSettled(events.map(event => deliverNotification(event, config, settings)));
  return { configured: true, sent: results.filter(result => result.status === 'fulfilled' && result.value).length };
}

export async function tryNotificationDelivery(config) {
  try {
    await flushNotifications(config, 2);
  } catch {
    // The committed outbox remains available for the next processing run.
  }
}
