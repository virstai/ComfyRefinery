'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const generate = require('../../../src/steps/generate');
const { runStep, nodes } = require('../../support/step');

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
const images = async (s, c) => {
  const { graph } = await runStep(s, { model: c.modelConfig, references: c.references, chained: c.chainedInputRef });
  return [...new Set(nodes(graph, 'LoadImage').map(n => n.inputs.image))].sort();
};

for (const mode of ['init-image', 'tile', 'structural']) {
  test(`${mode}: a later step builds on the previous result, or the reference when chosen`, async () => {
    assert.deepEqual(await images(step(mode), ctx()), ['PREV.png'], 'nothing chosen');
    assert.deepEqual(await images(step(mode, 'previous'), ctx()), ['PREV.png']);
    assert.deepEqual(await images(step(mode, 'reference'), ctx()), ['REF.png']);
    assert.deepEqual(await images(step(mode, 'both'), ctx()), ['PREV.png'], 'both is adapter-only');
  });
}

test('adapter: both by default, or only the one chosen', async () => {
  const c = ctx({ references: [REF, REF2] });
  assert.deepEqual(await images(step('adapter'), c), ['PREV.png', 'REF.png', 'REF2.png']);
  assert.deepEqual(await images(step('adapter', 'previous'), c), ['PREV.png']);
  assert.deepEqual(await images(step('adapter', 'reference'), c), ['REF.png', 'REF2.png']);
});

test('adapter on anima reads one picture: the previous result unless the reference is chosen', async () => {
  assert.deepEqual(await images(step('adapter'), ctx({}, anima)), ['PREV.png']);
  assert.deepEqual(await images(step('adapter', 'reference'), ctx({}, anima)), ['REF.png']);
});

test('the first step uses the reference whatever is set', async () => {
  for (const mode of ['init-image', 'adapter', 'tile', 'structural']) {
    assert.deepEqual(await images(step(mode, 'previous'), ctx({ chainedInputRef: null })), ['REF.png'], mode);
  }
});

test('ignore uses no picture', async () => assert.deepEqual(await images(step('txt2img'), ctx()), []));

test('separate strategies written through the API stay separate inputs', async () => {
  const s = { chainStrategy: { mode: 'structural' }, referenceStrategy: { diffusion: { mode: 'init-image' } } };
  assert.deepEqual(await images(s, ctx()), ['PREV.png', 'REF.png']);
});

test('reference chosen but none uploaded: previous result, with a warning', async () => {
  const c = ctx({ references: [], userPrompt: 'x', cfg: { promptRefinement: false } });
  assert.deepEqual(await images(step('init-image', 'reference'), c), ['PREV.png']);
  assert.match((await generate.prepare(step('init-image', 'reference'), c, [])).warnings[0], /there is none/);
  assert.deepEqual((await generate.prepare(step('init-image', 'reference'), { ...c, references: [REF] }, [])).warnings, []);
});

test('pictureUsed records what was really used', async () => {
  assert.deepEqual(generate.pictureUsed(step('init-image'), ctx()), { mode: 'init-image', source: 'previous', amountLabel: 'Denoise', amount: 0.5 });
  assert.equal(generate.pictureUsed(step('txt2img'), ctx()), null);
  assert.equal(generate.pictureUsed(step('init-image'), ctx({ chainedInputRef: null, references: [] })), null);
});
