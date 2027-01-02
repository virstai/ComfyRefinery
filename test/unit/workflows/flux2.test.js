'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const { build } = require('../../../src/workflows/flux2');

const BASE = {
  unetName: 'flux2.safetensors', clipName: 'mistral3.safetensors',
  vaeName: 'ae.safetensors', positivePrompt: 'a knight',
};
const find = (wf, type) => Object.entries(wf).filter(([, n]) => n.class_type === type);

test('base graph without loras: guider and encode wired to loaders', () => {
  const wf = build(BASE);
  assert.equal(find(wf, 'LoraLoader').length, 0);
  const [, samp] = find(wf, 'BasicGuider')[0];
  assert.deepEqual(samp.inputs.model, ['1', 0]);
  const [, enc] = find(wf, 'CLIPTextEncode')[0];
  assert.deepEqual(enc.inputs.clip, ['2', 0]);
});

test('loras: chain threads into encode and guider', () => {
  const wf = build({ ...BASE, loras: [{ name: 'a.safetensors', weight: 0.6 }] });
  const [loraId, lora] = find(wf, 'LoraLoader')[0];
  assert.deepEqual(lora.inputs.model, ['1', 0]);
  assert.deepEqual(lora.inputs.clip,  ['2', 0]);
  assert.equal(lora.inputs.strength_model, 0.6);
  const [, enc]  = find(wf, 'CLIPTextEncode')[0];
  const [, samp] = find(wf, 'BasicGuider')[0];
  assert.deepEqual(enc.inputs.clip,   [loraId, 1]);
  assert.deepEqual(samp.inputs.model, [loraId, 0]);
});

const REFS = [{ filename: 'a.png', subfolder: '' }, { filename: 'b.png', subfolder: 'x' }];

test('txt2img follows the ComfyUI template: Flux2Scheduler sized to the image, no negative', () => {
  const wf = build({ ...BASE, width: 1280, height: 768, steps: 20 });
  assert.deepEqual(find(wf, 'Flux2Scheduler')[0][1].inputs, { steps: 20, width: 1280, height: 768 });
  assert.equal(find(wf, 'CLIPTextEncode').length, 1);
  assert.equal(find(wf, 'CFGGuider').length, 0);
});

test('CFG above 1 (Klein Base) samples a real negative with the same references', () => {
  const wf = build({ ...BASE, cfgScale: 5, negativePrompt: 'blurry', referenceImages: REFS });
  const [, guider] = find(wf, 'CFGGuider')[0];
  assert.equal(guider.inputs.cfg, 5);
  assert.ok(find(wf, 'CLIPTextEncode').some(([, n]) => n.inputs.text === 'blurry'));
  assert.equal(find(wf, 'VAEEncode').length, 2, 'each reference is encoded once');
  assert.equal(find(wf, 'ReferenceLatent').length, 4, 'two per prompt branch');
  assert.equal(wf[guider.inputs.negative[0]].class_type, 'ReferenceLatent');
});

test('img2img keeps the tail of a longer schedule, so it still runs `steps` steps', () => {
  const wf = build({ ...BASE, steps: 20, denoise: 0.5, initImage: REFS[0] });
  assert.equal(find(wf, 'Flux2Scheduler')[0][1].inputs.steps, 40);
  const [splitId, split] = find(wf, 'SplitSigmasDenoise')[0];
  assert.equal(split.inputs.denoise, 0.5);
  assert.deepEqual(find(wf, 'SamplerCustomAdvanced')[0][1].inputs.sigmas, [splitId, 1], 'low sigmas');
});

test('an explicit scheduler swaps in BasicScheduler', () => {
  const wf = build({ ...BASE, scheduler: 'beta', denoise: 0.5, initImage: REFS[0] });
  assert.equal(find(wf, 'Flux2Scheduler').length, 0);
  assert.equal(find(wf, 'BasicScheduler')[0][1].inputs.denoise, 0.5);
});
