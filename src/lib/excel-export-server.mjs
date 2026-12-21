import { rpc } from './workshop-server.mjs';

function excelEndpoint() {
  if (process.env.VERCEL_ENV !== 'production' || !process.env.WORKSHOP_EXCEL_WEBHOOK_URL) return null;
  try {
    const url = new URL(process.env.WORKSHOP_EXCEL_WEBHOOK_URL);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port &&
        /\.(api\.powerplatform\.com|logic\.azure\.com)$/.test(url.hostname) &&
        url.pathname.endsWith('/invoke') && url.searchParams.get('sig')) return url;
  } catch {
    // Invalid configuration leaves the queue available for a later run.
  }
  return null;
}

export async function writeExcelExport(booking, endpoint, timeout, fetcher = fetch) {
  const { reference, name, skis, snowboards } = booking;
  try {
    const response = await fetcher(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reference, name, skis, snowboards }),
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
    });
    if (response.status !== 200) return false;
    const receipt = (await response.text()).trim();
    return receipt === reference || receipt === JSON.stringify(reference);
  } catch {
    return false;
  }
}

export async function flushExcelExports(config, endpoint = excelEndpoint()) {
  if (!endpoint) return { configured: false, exported: 0 };
  const deadline = Date.now() + 12000;
  let exported = 0;
  try {
    for (let attempt = 0; attempt < 3 && Date.now() < deadline; attempt++) {
      const booking = await rpc('workshop_claim_excel_export', {}, config);
      if (!booking) break;
      const remaining = deadline - Date.now();
      const delivered = remaining > 0 && await writeExcelExport(booking, endpoint, remaining);
      await rpc('workshop_finish_excel_export', {
        p_booking: booking.booking_id, p_lease: booking.lease, p_delivered: delivered,
      }, config);
      if (delivered) exported++;
    }
    return { configured: true, exported };
  } catch {
    return { configured: true, exported, retry: true };
  }
}
