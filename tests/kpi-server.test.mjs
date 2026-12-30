import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changeKpi, readKpi } from '../src/lib/kpi-server.mjs';

const id = '649c64cb-3a65-4f34-9295-da49f32bb667';
const input = { action:'save-settings', revision:0, skis:32, snowboards:31, skiCents:2000, snowboardCents:2500, extraCents:1000 };
function mock() {
  const calls = [];
  return { calls, config: { url:'https://example.test', key:'test-server-key', fetcher:async (url, opts) => {
    calls.push({url,body:JSON.parse(opts.body),credential:opts.headers.Authorization});
    return new Response(JSON.stringify({ok:true}));
  } } };
}

test('reads and configures KPI in integer cents through server-only RPC', async () => {
  const {calls,config} = mock();
  await readKpi(config);
  await changeKpi(input, config);
  assert.deepEqual(calls.map(c=>c.url), ['https://example.test/rest/v1/rpc/workshop_kpi_get','https://example.test/rest/v1/rpc/workshop_kpi_save']);
  assert.deepEqual(calls[1].body,{p_revision:0,p_skis:32,p_snowboards:31,p_ski_cents:2000,p_snowboard_cents:2500,p_extra_cents:1000});
  assert.equal(calls[1].credential, 'Bearer test-server-key');
});

test('rejects invalid counts, amounts, identifiers and unexpected actions before RPC', () => {
  const {calls,config} = mock();
  for (const bad of [{...input,skis:-1},{...input,skiCents:19.99},{...input,revision:'0'},
    {action:'add-extra',id,description:' ',amountCents:200},
    {action:'add-extra',id,description:'Repair',amountCents:0},
    {action:'void-extra',id:'invalid'},{action:'unknown'}]) {
    assert.throws(()=>changeKpi(bad,config), {status:422});
  }
  assert.equal(calls.length,0);
});

test('registrations send idempotent id, trimmed description and explicit correction', async () => {
  const {calls,config} = mock();
  await changeKpi({action:'add-extra',id,description:'  Herstelling  ',amountCents:750},config);
  await changeKpi({action:'void-extra',id},config);
  assert.deepEqual(calls[0].body,{p_id:id,p_description:'Herstelling',p_amount_cents:750});
  assert.deepEqual(calls[1].body,{p_id:id});
});
