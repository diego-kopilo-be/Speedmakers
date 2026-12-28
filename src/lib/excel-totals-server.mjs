// The daily Power Automate flow writes a separate, aggregate-only JSON snapshot.
const maxBytes = 4096;
const staleAfter = 36 * 60 * 60 * 1000;
const unavailable = { available: false, reason: 'unavailable' };
const brusselsParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Brussels', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
function syncWindow(now) {
  const parts = Object.fromEntries(brusselsParts.formatToParts(new Date(now)).map(({ type, value }) => [type, value]));
  // The flow runs at 06:00 local time. Allow five minutes for completion.
  const date = Date.UTC(+parts.year, +parts.month - 1, +parts.day);
  return new Date(date - (+parts.hour * 60 + +parts.minute < 365 ? 86400000 : 0)).toISOString().slice(0, 10);
}
let cache;
let pending;

export async function readExcelTotals({
  url = process.env.WORKSHOP_EXCEL_TOTALS_URL,
  fetcher = fetch,
  timeout = 10000,
  now = Date.now(),
} = {}) {
  if (!url) return { available: false, reason: 'not-configured' };
  const window = syncWindow(now);
  const production = fetcher === fetch;
  if (production && cache?.url === url && cache.window === window) return cache.result;
  if (production && pending?.url === url && pending.window === window) return pending.promise;
  const load = async () => {
    try {
      let endpoint = new URL(url);
      const host = endpoint.hostname;
      if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password ||
          endpoint.port || !host.endsWith('.sharepoint.com')) throw new Error('Invalid source');
      endpoint.searchParams.set('download', '1');
      const signal = AbortSignal.timeout(timeout);
      let response;
      for (let i = 0; i <= 3; i++) {
        response = await fetcher(endpoint, {
          method: 'GET', headers: { Accept: 'application/json, application/octet-stream' },
          redirect: 'manual', signal,
        });
        if (![301, 302, 303, 307, 308].includes(response.status)) break;
        const location = response.headers.get('location');
        if (!location || i === 3) throw new Error('Invalid redirect');
        endpoint = new URL(location, endpoint);
        // Never forward the bearer link to another host or follow an authentication redirect.
        if (endpoint.protocol !== 'https:' || endpoint.hostname !== host ||
            endpoint.port || endpoint.username || endpoint.password) throw new Error('Invalid redirect');
      }
      if (!response.ok || Number(response.headers.get('content-length')) > maxBytes) throw new Error('Snapshot unavailable');
      const raw = await response.text();
      if (raw.length > maxBytes) throw new Error('Snapshot too large');
      const { skis, snowboards, updatedAt } = JSON.parse(raw);
      const timestamp = typeof updatedAt === 'string' ? Date.parse(updatedAt) : NaN;
      if (![skis, snowboards].every(n => Number.isSafeInteger(n) && n >= 0) ||
          !Number.isFinite(timestamp) || timestamp > now + 300000) throw new Error('Invalid totals');
      return { available: true, skis, snowboards, checkedAt: new Date(timestamp).toISOString(),
        stale: now - timestamp > staleAfter };
    } catch {
      // Do not leak share links, upstream errors or unexpected response data.
      return unavailable;
    }
  };
  if (!production) return load();
  const promise = load().then(result => {
    if (result.available) cache = { url, window, result };
    return result;
  }).finally(() => { if (pending?.promise === promise) pending = undefined; });
  pending = { url, window, promise };
  return promise;
}
