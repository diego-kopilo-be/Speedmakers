// The Power Automate flow is read-only and returns only the two Excel totals.
export async function readExcelTotals({
  url = process.env.WORKSHOP_EXCEL_TOTALS_URL,
  fetcher = fetch,
  timeout = 6500,
} = {}) {
  if (!url) return { available: false, reason: 'not-configured' };
  try {
    const endpoint = new URL(url);
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) throw new Error('Invalid URL');
    const response = await fetcher(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: '{}',
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
    });
    if (!response.ok) throw new Error('Excel unavailable');
    const { skis, snowboards } = await response.json();
    if (![skis, snowboards].every(n => Number.isSafeInteger(n) && n >= 0)) throw new Error('Invalid totals');
    return { available: true, skis, snowboards, checkedAt: new Date().toISOString() };
  } catch {
    // Do not leak signed flow URLs, upstream errors or unexpected response data.
    return { available: false, reason: 'unavailable' };
  }
}
