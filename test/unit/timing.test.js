'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const { createTimer, book } = require('../../src/services/timing');

const sleep = ms => new Promise(r => setTimeout(r, ms));

test('time is booked on the bucket being measured, switching apart', async () => {
  const timer = createTimer();
  await timer.measure('prompt', async () => { await book(() => sleep(30), 'switching'); await book(() => sleep(60)); });
  await timer.measure('generate', () => book(() => sleep(90)));
  const t = timer.result();
  assert.ok(t.switching >= 25 && t.switching < 55, `switching ${t.switching}`);
  assert.ok(t.prompt    >= 55 && t.prompt    < 85, `prompt ${t.prompt}`);
  assert.ok(t.generate  >= 85, `generate ${t.generate}`);
  assert.ok(t.total >= t.switching + t.prompt + t.generate - 3);
});

test('two timers running at once stay apart, and work outside a timer is not booked', async () => {
  const a = createTimer(), b = createTimer();
  await Promise.all([a.measure('prompt', () => book(() => sleep(20))), b.measure('review', () => book(() => sleep(20))), book(() => sleep(5))]);
  assert.deepEqual(Object.keys(a.result()), ['prompt', 'total']);
  assert.deepEqual(Object.keys(b.result()), ['review', 'total']);
});
