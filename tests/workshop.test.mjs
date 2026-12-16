import {test} from 'node:test';
import assert from 'node:assert/strict';
import {slots,weeklyCapacity,validateBooking} from '../src/lib/workshop.mjs';
test('normal and exceptional capacity',()=>{assert.equal(weeklyCapacity(),22);assert.equal(weeklyCapacity(3,5,5),26)});
test('weekday slots',()=>{assert.equal(slots('2026-12-18').length,5);assert.deepEqual(slots('2026-12-18').at(-1),{start:'20:00',end:'20:30'})});
test('weekend slots',()=>{assert.equal(slots('2026-12-19').length,3);assert.equal(slots('2026-12-20').length,7);assert.equal(slots('2026-12-20')[0].start,'09:30')});
test('invalid dates',()=>{assert.deepEqual(slots('2026-02-30'),[]);assert.deepEqual(slots('bad'),[])});
test('booking validation',()=>{const b={name:'Test',email:'test@example.com',phone:'123',skis:2,snowboards:1,dropDate:'2026-12-18',dropSlot:'18:00',dueDate:'2026-12-23',notes:''};assert.equal(validateBooking(b),true);assert.equal(validateBooking({...b,skis:-1}),false);assert.equal(validateBooking({...b,dropSlot:'12:00'}),true);assert.equal(validateBooking({...b,dropSlot:'12:15'}),false);assert.equal(validateBooking({...b,dueDate:b.dropDate}),false)});
