'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const { sizeView, checkChoice, applyChoice } = require('../../../src/lib/picture');
const { archMeta } = require('../../../src/workflows');

const meta = archMeta.anima;
const step = extra => ({ type: 'generate', params: { steps: 10 }, chainStrategy: { mode: 'txt2img' }, ...extra });

test('the size of a step can be changed for a session and set back to the workflow\'s', () => {
  const def  = step({ params: { steps: 10, width: 768, height: 1344 } });
  const view = sizeView(def, 1, meta);
  assert.deepEqual(view, { value: 'fixed', options: ['fixed', 'auto', 'picture', 'previous', 'default'], width: 768, height: 1344 });
  const choice  = checkChoice({ size: 'picture' }, null, view);
  const changed = applyChoice(def, 1, meta, choice);
  assert.deepEqual([changed.params, changed.sizeFrom], [{ steps: 10 }, 'picture']);
  assert.deepEqual(sizeView(changed, 1, meta), { ...view, value: 'picture' }, 'the workflow size stays on offer');
  assert.deepEqual(applyChoice(def, 1, meta, { size: 'fixed' }).params, def.params);
});

test('only sizes that make sense for the step are offered', () => {
  assert.deepEqual(sizeView(step(), 0, meta), { value: 'auto', options: ['auto', 'picture', 'default'] });
  assert.equal(sizeView(step({ chainStrategy: { mode: 'init-image' } }), 1, meta), null);
  assert.equal(sizeView({ type: 'video' }, 1, meta), null);
  assert.throws(() => checkChoice({ size: 'previous' }, null, sizeView(step(), 0, meta)), /cannot take its size/);
});
