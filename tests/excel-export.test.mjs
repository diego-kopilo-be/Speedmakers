import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sendExcelExport } from '../src/lib/excel-export-server.mjs';

test('Excel email sends only the requested fields and uses a stable Resend key', async () => {
  const booking = { reference: 'SM-42', name: 'Testklant', skis: 2, snowboards: 1,
    email: 'test@example.test', phone: '0400000000', booking_id: 'private-id', lease: 'private-lease' };
  const settings = { apiKey: 'secret', from: 'workshop@example.test', to: 'owner@example.test', tag: 'test-tag' };
  const expected = { reference: 'SM-42', name: 'Testklant', skis: 2, snowboards: 1 };
  for (const [status, response, sent] of [[200, { id: 'mail-id' }, true], [200, {}, false], [429, {}, false]]) {
    assert.equal(await sendExcelExport(booking, settings, 1000, async (url, options) => {
      assert.equal(url, 'https://api.resend.com/emails');
      assert.equal(options.headers['Idempotency-Key'], 'workshop/excel/private-id');
      assert.equal(options.redirect, 'error');
      const body = JSON.parse(options.body);
      const encoded = body.html.match(/SPEEDMAKERS_DATA_BEGIN([A-Za-z0-9+/=]+)SPEEDMAKERS_DATA_END/)[1];
      assert.deepEqual(JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')), expected);
      assert.deepEqual(body.to, [settings.to]);
      assert.equal(body.subject, 'Speedmakers afhaling test-tag');
      return Response.json(response, { status });
    }), sent);
  }
});
