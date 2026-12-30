import { createHmac } from 'node:crypto';

export class WorkshopError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const messages = {
  kpi_settings_changed: 'De instellingen zijn intussen gewijzigd. Vernieuw de KPI-pagina en probeer opnieuw.',
  kpi_setup_required: 'Activeer eerst de beginsituatie.',
  kpi_extra_changed: 'Deze registratie is intussen gewijzigd. Vernieuw de KPI-pagina.',
  slot_unavailable: 'Dit tijdslot is niet meer beschikbaar. Kies een ander moment.',
  request_conflict: 'Deze aanvraag is al verwerkt. Start een nieuwe reservatie om verder te gaan.',
  day_absent: 'Hef de afwezigheid van deze dag op om de werkblokken te wijzigen.',
  invalid_session: 'Kies geldige onderhoudsuren in blokken van 30 minuten.',
  overlapping_session: 'Dit onderhoudsmoment overlapt met een bestaande sessie.',
  sticker_number_used: 'Dit stickernummer is al voorbij. Vernieuw de Werkvoorraad voor het volgende nummer.',
  duplicate_label: 'Dit materiaallabel is al actief. Kies een vrij label.',
  invalid_items: 'Controleer de ontvangen materiaalaantallen en labels.',
  invalid_status: 'Die statuswijziging is niet mogelijk. Vernieuw de werkvoorraad.',
  status_unavailable: 'Deze persoonlijke link is ongeldig of verlopen.',
  not_ready: 'Je materiaal is nog niet klaar om af te halen.',
  pickup_changed: 'Het afhaalmoment is intussen gewijzigd. Herlaad de reservatie en probeer opnieuw.',
  delivery_review: 'Controleer in Resend of deze e-mail al is afgeleverd.',
  delivery_in_progress: 'Er wordt een e-mail verwerkt. Probeer het zo meteen opnieuw.',
  booking_not_closed: 'Anonimiseer alleen afgehaalde of geannuleerde reservaties.',
  internal_notes_changed: 'Deze reservatie of notitie is intussen gewijzigd. Kopieer je tekst en herlaad de pagina.',
  booking_closed: 'Deze reservatie is afgesloten.',
  booking_received: 'Het materiaal is al ontvangen. Gebruik de werkplaats om het op te volgen.',
};

export function configFromEnvironment() {
  const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key, SUPABASE_PUBLISHABLE_KEY: publishableKey,
    WORKSHOP_RATE_SECRET: rateSecret, WORKSHOP_STATUS_SECRET: statusSecret, APP_BASE_URL: appBaseUrl } = process.env;
  return { url, key, publishableKey, rateSecret, statusSecret, appBaseUrl };
}

export async function supabase(path, config, options = {}) {
  const { url, key, fetcher = fetch } = config;
  if (!url || !key) throw new WorkshopError(503, 'De werkplaats is tijdelijk niet beschikbaar.');
  const credential = options.auth ? config.publishableKey || key : key;
  const response = await fetcher(url.replace(/\/$/, '') + path, {
    method: options.method || (options.body ? 'POST' : 'GET'),
    headers: {
      apikey: credential,
      Authorization: 'Bearer ' + (options.token || credential),
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  const result = await response.text();
  const data = result ? JSON.parse(result) : null;
  if (!response.ok) {
    if (options.auth && response.status < 500) throw new WorkshopError(401, 'Je kon niet aanmelden.');
    const knownMessage = messages[data?.message];
    if (knownMessage) throw new WorkshopError(response.status, knownMessage);
    throw new WorkshopError(503, 'De werkplaats is tijdelijk niet beschikbaar. Probeer straks opnieuw.');
  }
  return data;
}

export function rpc(name, body, config) {
  return supabase('/rest/v1/rpc/' + name, config, { body });
}

export function requestScope(req, operation, config) {
  if (!config.rateSecret) throw new WorkshopError(503, 'De werkplaats is tijdelijk niet beschikbaar.');
  const ip = req.headers['x-vercel-forwarded-for']?.split(',')[0].trim() || 'unknown';
  return operation + ':' + createHmac('sha256', config.rateSecret).update(ip).digest('hex');
}

export function prepareResponse(res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

export function jsonBody(req, maximumLength = 16000) {
  if (!/^application\/json(?:\s*;|$)/i.test(String(req.headers['content-type']))) {
    throw new WorkshopError(415, 'Stuur de gegevens als JSON.');
  }
  let body;
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  } catch {
    throw new WorkshopError(400, 'Ongeldige aanvraag.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body) || JSON.stringify(body).length > maximumLength) {
    throw new WorkshopError(400, 'Ongeldige aanvraag.');
  }
  return body;
}

export function requireSameOrigin(req) {
  if (req.headers.origin !== 'https://' + req.headers.host) throw new WorkshopError(403, 'Ongeldige aanvraag.');
}

export function sendError(res, error) {
  const status = error instanceof WorkshopError ? error.status : 503;
  return res.status(status).json({
    error: error instanceof WorkshopError ? error.message : 'De werkplaats is tijdelijk niet beschikbaar.',
  });
}
