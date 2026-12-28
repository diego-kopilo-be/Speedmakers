import test from 'node:test';
import assert from 'node:assert/strict';
import { readExcelTotals } from '../src/lib/excel-totals-server.mjs';

test('returns exact Excel totals, not booking totals or customer data', async () => {
  const result = await readExcelTotals({ url: 'https://example.test/flow?sig=secret', fetcher: async (url, options) => {
    assert.equal(url.protocol, 'https:');
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    return Response.json({ skis: 36, snowboards: 0, privateDetail: 'not returned' });
  } });
  assert.equal(result.available, true);
  assert.equal(result.skis, 36);
  assert.equal(result.snowboards, 0);
  assert.ok(Number.isFinite(Date.parse(result.checkedAt)));
  assert.equal(result.privateDetail, undefined);
});

test('missing configuration, invalid totals and upstream failure do not imply zero', async () => {
  assert.deepEqual(await readExcelTotals({ url: '' }), { available: false, reason: 'not-configured' });
  for (const payload of [{ skis: -1, snowboards: 2 }, { skis: '3', snowboards: 2 }, { skis: 1.1, snowboards: 2 }, {}]) {
    assert.deepEqual(await readExcelTotals({ url: 'https://example.test', fetcher: async () => Response.json(payload) }), { available: false, reason: 'unavailable' });
  }
  assert.deepEqual(await readExcelTotals({ url: 'http://example.test', fetcher: () => assert.fail() }), { available: false, reason: 'unavailable' });
  assert.deepEqual(await readExcelTotals({ url: 'https://example.test', fetcher: async () => { throw Error('secret'); } }), { available: false, reason: 'unavailable' });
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
