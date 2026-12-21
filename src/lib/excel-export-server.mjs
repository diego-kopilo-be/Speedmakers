import { rpc } from './workshop-server.mjs';

function excelMailSettings() {
  const { VERCEL_ENV, RESEND_API_KEY: apiKey, RESEND_FROM_EMAIL: from,
    WORKSHOP_EXCEL_TO: to, WORKSHOP_EXCEL_MAIL_TAG: tag } = process.env;
  if (VERCEL_ENV !== 'production' || !apiKey || !from || !to || !/^[a-f0-9]{32,64}$/.test(tag ?? '')) return null;
  return { apiKey, from, to, tag };
}

export async function sendExcelExport(booking, settings, timeout, fetcher = fetch) {
  const { reference, name, skis, snowboards } = booking;
  const payload = Buffer.from(JSON.stringify({ reference, name, skis, snowboards }), 'utf8').toString('base64');
  try {
    const response = await fetcher('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + settings.apiKey,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'workshop/excel/' + booking.booking_id,
      },
      body: JSON.stringify({
        from: settings.from, to: [settings.to],
        subject: 'Speedmakers afhaling ' + settings.tag,
        html: '<p>SPEEDMAKERS_DATA_BEGIN' + payload + 'SPEEDMAKERS_DATA_END</p>',
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
    });
    if (!response.ok) return false;
    const delivery = await response.json();
    return typeof delivery.id === 'string' && delivery.id.length > 0;
  } catch {
    return false;
  }
}

export async function flushExcelExports(config, settings = excelMailSettings()) {
  if (!settings) return { configured: false, submitted: 0 };
  const deadline = Date.now() + 12000;
  let submitted = 0;
  try {
    for (let attempt = 0; attempt < 3 && Date.now() < deadline; attempt++) {
      const booking = await rpc('workshop_claim_excel_export', {}, config);
      if (!booking) break;
      const remaining = deadline - Date.now();
      const sent = remaining > 0 && await sendExcelExport(booking, settings, remaining);
      await rpc('workshop_finish_excel_export', {
        p_booking: booking.booking_id, p_lease: booking.lease, p_sent: sent,
      }, config);
      if (sent) submitted++;
    }
    return { configured: true, submitted };
  } catch {
    return { configured: true, submitted, retry: true };
  }
}
