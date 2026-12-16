import {test} from 'node:test';
import assert from 'node:assert/strict';
import {allocate} from '../src/lib/planning.mjs';
const t=h=>'2026-12-19T'+h+':00+01:00';
const sessions=[{start:t('10:00'),end:t('12:00')}];
test('capacity shared by all bookings',()=>{const r=allocate(sessions,[{id:1,release:t('09:00'),deadline:t('12:00'),units:3},{id:2,release:t('09:00'),deadline:t('12:00'),units:2}]);assert.equal(r.feasible,false);assert.equal(r.freeUnits,0)});
test('earliest deadline first',()=>{const r=allocate(sessions,[{id:1,release:t('09:00'),deadline:t('12:00'),units:2},{id:2,release:t('09:00'),deadline:t('11:00'),units:2}]);assert.equal(r.feasible,true);assert.equal(r.jobs[1].assigned[0], '2026-12-19T09:00:00.000Z')});
test('no work before delivery',()=>{assert.equal(allocate(sessions,[{id:1,release:t('11:30'),deadline:t('12:00'),units:2}]).feasible,false)});
test('overlapping sessions rejected',()=>{assert.throws(()=>allocate([...sessions,...sessions],[]))});
