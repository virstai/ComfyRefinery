'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const generate = require('../../../src/steps/generate');

const REF  = { filename: 'REF.png',  subfolder: '' };
const REF2 = { filename: 'REF2.png', subfolder: '' };
const PREV = { filename: 'PREV.png', subfolder: '' };
const sdxl  = { architecture: 'sdxl', checkpoint: 'a', adapterModel: 'ip', clipVisionModel: 'cv', tileControlNetModel: 't', structuralControlNetModel: 's' };
const anima = { architecture: 'anima', unetName: 'a', clipL: 'c', vaeName: 'v', adapterModel: 'ip' };

// The step as the workflow editor saves it.
const step = (mode, pictureSource) => ({
  type: 'generate',
  chainStrategy:     { mode },
  referenceStrategy: { diffusion: { mode: ['init-image', 'adapter'].includes(mode) ? mode : 'txt2img', denoise: 0.6 } },
  controlNet:        { ...(mode === 'tile' && { tile: { enabled: true } }), ...(mode === 'structural' && { structural: { enabled: true } }) },
  ...(pictureSource && { pictureSource }),
});
const ctx = (extra = {}, modelConfig = sdxl) => ({ modelConfig, references: [REF], chainedInputRef: PREV, ...extra });
const images = (s, c) => {
  const wf = generate.buildComfyWorkflow(s, { params: { ...c.modelConfig, positivePrompt: 'x', width: 1024, height: 1024, steps: 20, cfgScale: 5, sampler: 'euler', scheduler: 'normal' } }, c);
  return [...new Set(Object.values(wf).filter(n => n.class_type === 'LoadImage').map(n => n.inputs.image))].sort();
};

for (const mode of ['init-image', 'tile', 'structural']) {
  test(`${mode}: a later step builds on the previous result, or the reference when chosen`, () => {
    assert.deepEqual(images(step(mode), ctx()), ['PREV.png'], 'nothing chosen');
    assert.deepEqual(images(step(mode, 'previous'), ctx()), ['PREV.png']);
    assert.deepEqual(images(step(mode, 'reference'), ctx()), ['REF.png']);
    assert.deepEqual(images(step(mode, 'both'), ctx()), ['PREV.png'], 'both is adapter-only');
  });
}

test('adapter: both by default, or only the one chosen', () => {
  const c = ctx({ references: [REF, REF2] });
  assert.deepEqual(images(step('adapter'), c), ['PREV.png', 'REF.png', 'REF2.png']);
  assert.deepEqual(images(step('adapter', 'previous'), c), ['PREV.png']);
  assert.deepEqual(images(step('adapter', 'reference'), c), ['REF.png', 'REF2.png']);
});

test('adapter on anima reads one picture: the previous result unless the reference is chosen', () => {
  assert.deepEqual(images(step('adapter'), ctx({}, anima)), ['PREV.png']);
  assert.deepEqual(images(step('adapter', 'reference'), ctx({}, anima)), ['REF.png']);
});

test('the first step uses the reference whatever is set', () => {
  for (const mode of ['init-image', 'adapter', 'tile', 'structural']) {
    assert.deepEqual(images(step(mode, 'previous'), ctx({ chainedInputRef: null })), ['REF.png'], mode);
  }
});

test('ignore uses no picture', () => assert.deepEqual(images(step('txt2img'), ctx()), []));

test('separate strategies written through the API stay separate inputs', () => {
  const s = { chainStrategy: { mode: 'structural' }, referenceStrategy: { diffusion: { mode: 'init-image' } } };
  assert.deepEqual(images(s, ctx()), ['PREV.png', 'REF.png']);
});

test('reference chosen but none uploaded: previous result, with a warning', async () => {
  const c = ctx({ references: [], userPrompt: 'x', cfg: { promptRefinement: false } });
  assert.deepEqual(images(step('init-image', 'reference'), c), ['PREV.png']);
  assert.match((await generate.prepare(step('init-image', 'reference'), c, [])).warnings[0], /there is none/);
  assert.deepEqual((await generate.prepare(step('init-image', 'reference'), { ...c, references: [REF] }, [])).warnings, []);
});

test('pictureUsed records what was really used', () => {
  assert.deepEqual(generate.pictureUsed(step('init-image'), ctx()), { mode: 'init-image', source: 'previous', amountLabel: 'Denoise', amount: 0.5 });
  assert.equal(generate.pictureUsed(step('txt2img'), ctx()), null);
  assert.equal(generate.pictureUsed(step('tile'), ctx({}, { ...sdxl, tileControlNetModel: '' })), null);
  assert.equal(generate.pictureUsed(step('init-image'), ctx({ chainedInputRef: null, references: [] })), null);
});
