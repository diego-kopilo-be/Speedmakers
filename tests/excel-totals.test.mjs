import test from 'node:test';
import assert from 'node:assert/strict';
import { readExcelTotals } from '../src/lib/excel-totals-server.mjs';

const snapshotUrl = 'https://tenant-my.sharepoint.com/:u:/g/test?e=example';
const now = Date.parse('2026-12-28T20:00:00Z');
const updatedAt = '2026-12-28T19:58:24.2231474Z';

test('downloads only aggregate totals and uses the actual snapshot timestamp', async () => {
  const result = await readExcelTotals({ url: snapshotUrl, now, fetcher: async (url, options) => {
    assert.equal(url.protocol, 'https:');
    assert.equal(url.searchParams.get('download'), '1');
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'manual');
    return Response.json({ skis: 36, snowboards: 0, updatedAt, privateDetail: 'not returned' });
  } });
  assert.deepEqual(result, { available: true, skis: 36, snowboards: 0, checkedAt: '2026-12-28T19:58:24.223Z', stale: false });
});
test('only same-host HTTPS redirects are accepted', async () => {
  let calls = 0;
  const r = await readExcelTotals({ url: snapshotUrl, now, fetcher: async url => {
    calls++;
    return calls === 1 ? Response.redirect('https://tenant-my.sharepoint.com/download', 302)
      : Response.json({ skis: 32, snowboards: 31, updatedAt });
  } });
  assert.equal(r.available, true);
  assert.equal(calls, 2);
  assert.deepEqual(await readExcelTotals({ url: snapshotUrl, now, fetcher: async () => Response.redirect('https://example.test/other', 302) }), { available: false, reason: 'unavailable' });
});
test('stale snapshots retain counts but are marked outdated', async () => {
  const r = await readExcelTotals({ url: snapshotUrl, now, fetcher: async () => Response.json({ skis: 32, snowboards: 31, updatedAt: '2026-12-25T06:00:00Z' }) });
  assert.equal(r.stale, true);
  assert.equal(r.skis, 32);
});
test('missing configuration, invalid totals and upstream failure do not imply zero', async () => {
  assert.deepEqual(await readExcelTotals({ url: '' }), { available: false, reason: 'not-configured' });
  for (const payload of [{ skis: -1, snowboards: 2, updatedAt }, { skis: '3', snowboards: 2, updatedAt }, { skis: 1.1, snowboards: 2, updatedAt }, {}, { skis: 1, snowboards: 2 }, { skis: 1, snowboards: 2, updatedAt: '2027-01-01' }]) {
    assert.deepEqual(await readExcelTotals({ url: snapshotUrl, now, fetcher: async () => Response.json(payload) }), { available: false, reason: 'unavailable' });
  }
  assert.deepEqual(await readExcelTotals({ url: 'http://tenant.sharepoint.com', fetcher: () => assert.fail() }), { available: false, reason: 'unavailable' });
  assert.deepEqual(await readExcelTotals({ url: 'https://example.test', fetcher: () => assert.fail() }), { available: false, reason: 'unavailable' });
  assert.deepEqual(await readExcelTotals({ url: snapshotUrl, fetcher: async () => { throw Error('secret'); } }), { available: false, reason: 'unavailable' });
  assert.deepEqual(await readExcelTotals({ url: snapshotUrl, fetcher: async () => new Response('<html>Sign in</html>') }), { available: false, reason: 'unavailable' });
});

import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';
const script = stripTypeScriptTypes(readFileSync(new URL('../integrations/excel/read-totals.ts', import.meta.url), 'utf8'));
const officeReadTotals = runInNewContext(script + '\nmain;');
function workbook(rows) {
  return { getWorksheet: name => name === 'Blad1' ? {
    getUsedRange: () => ({ getLastRow: () => ({ getRowIndex: () => rows.length - 1 }) }),
    getRangeByIndexes: () => ({ getValues: () => rows }),
  } : undefined };
}
test('Office Script locates the total row dynamically and accepts legitimate zero totals', () => {
  const result = officeReadTotals(workbook([
    ['Naam', "Paar ski’s", 'Snowboards'],
    ['First', 2, 0],
    ['', '', ''],
    ['Older entry', 3, 0],
    ['  TOTAAL  ', 5, 0],
  ]));
  assert.equal(result.skis, 5);
  assert.equal(result.snowboards, 0);
});
test('Office Script refuses missing and formula-error totals rather than guessing', () => {
  const header = ['Naam', "Paar ski’s", 'Snowboards'];
  assert.throws(() => officeReadTotals(workbook([header, ['First', 2, 0]])), /totaallijn/);
  assert.throws(() => officeReadTotals(workbook([header, ['Totaal', '#VALUE!', 0]])), /Ongeldige aantallen/);
});
