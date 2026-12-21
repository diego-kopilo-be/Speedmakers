import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeExcelExport } from '../src/lib/excel-export-server.mjs';

test('Excel writes just the requested data and accepts only a matching acknowledgment', async () => {
  const booking = { reference: 'SM-42', name: 'Testklant', skis: 2, snowboards: 1,
    email: 'test@example.test', phone: '0400000000', booking_id: 'private-id', lease: 'private-lease' };
  const endpoint = new URL('https://example.api.powerplatform.com/invoke?sig=example');
  const expected = { reference: 'SM-42', name: 'Testklant', skis: 2, snowboards: 1 };
  for (const [status, receipt, delivered] of [[200, 'SM-42', true], [200, '"SM-42"', true],
    [202, 'SM-42', false], [200, 'SM-41', false]]) {
    assert.equal(await writeExcelExport(booking, endpoint, 1000, async (url, options) => {
      assert.equal(url, endpoint);
      assert.equal(options.redirect, 'error');
      assert.deepEqual(JSON.parse(options.body), expected);
      return new Response(receipt, { status });
    }), delivered);
  }
});
