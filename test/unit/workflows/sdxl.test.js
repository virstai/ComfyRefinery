'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const { build } = require('../../../src/workflows/sdxl');

const BASE = { checkpoint: 'sdxl.safetensors', positivePrompt: 'a knight' };
const find = (wf, type) => Object.values(wf).filter(n => n.class_type === type);

test('base graph unchanged without loras', () => {
  const wf = build(BASE);
  assert.equal(find(wf, 'LoraLoader').length, 0);
  assert.deepEqual(wf['5'].inputs.model, ['1', 0]);
  assert.deepEqual(wf['2'].inputs.clip,  ['1', 1]);
});

test('loras: encodes and base sampler hang off the chain', () => {
  const wf = build({ ...BASE, loras: [{ name: 'a.safetensors', weight: 0.5 }] });
  assert.deepEqual(wf['30'].inputs.model, ['1', 0]);
  assert.deepEqual(wf['30'].inputs.clip,  ['1', 1]);
  assert.equal(wf['30'].inputs.strength_model, 0.5);
  assert.deepEqual(wf['2'].inputs.clip,  ['30', 1]);
  assert.deepEqual(wf['3'].inputs.clip,  ['30', 1]);
  assert.deepEqual(wf['5'].inputs.model, ['30', 0]);
});

test('loras + refiner: lora applies to the base pass only', () => {
  const wf = build({ ...BASE,
    loras: [{ name: 'a.safetensors', weight: 1.0 }],
    refinerCheckpoint: 'sdxl_refiner.safetensors',
  });
  assert.deepEqual(wf['5'].inputs.model,  ['30', 0], 'base sampler post-lora');
  assert.deepEqual(wf['13'].inputs.model, ['10', 0], 'refiner sampler untouched');
  assert.deepEqual(wf['11'].inputs.clip,  ['10', 1], 'refiner encodes untouched');
});

test('loras + ipadapter: unified loader patches the post-lora model', () => {
  const wf = build({ ...BASE,
    loras: [{ name: 'a.safetensors', weight: 1.0 }],
    adapterModel: 'ip-adapter_sdxl.safetensors',
    ipAdapterImages: [{ filename: 'ref.png', subfolder: '' }],
  });
  assert.deepEqual(wf['50'].inputs.model, ['30', 0]);
  assert.deepEqual(wf['5'].inputs.model,  ['52', 0]);
});

test('ControlNets steer the conditioning of the base pass, in order', () => {
  const image = { filename: 'tile.png', subfolder: '' };
  const wf = build({ ...BASE, refinerCheckpoint: 'r.safetensors', controls: [
    { image, model: 'cn-tile.safetensors', strength: 0.7, endPercent: 0.85 },
    { image, model: 'cn-depth.safetensors', preprocessor: 'depth' },
  ] });
  const [tile, depth] = Object.values(wf).filter(n => n.class_type === 'ControlNetApplyAdvanced');
  assert.equal(wf[tile.inputs.control_net[0]].inputs.control_net_name, 'cn-tile.safetensors');
  assert.equal(wf[tile.inputs.image[0]].class_type, 'ImageScale');
  assert.deepEqual([tile.inputs.strength, tile.inputs.end_percent], [0.7, 0.85]);
  assert.equal(wf[depth.inputs.positive[0]], tile);
  assert.deepEqual([wf['5'].inputs.positive[1], wf['5'].inputs.negative[1]], [0, 1]);
  assert.equal(wf[wf['5'].inputs.positive[0]], depth);
  assert.equal(wf['13'].inputs.positive[0], '11', 'the refiner keeps its own conditioning');
});

test('a ControlNet without a picture adds no nodes', () => {
  const wf = build({ ...BASE, controls: [{ model: 'cn-tile.safetensors' }] });
  assert.ok(!Object.values(wf).some(n => n.class_type.startsWith('ControlNet')));
});

test('refiner: both passes share one schedule and the switch point', () => {
  const wf = build({ ...BASE, steps: 30, refinerSwitchAt: 0.8, refinerCheckpoint: 'sdxl_refiner.safetensors' });
  assert.equal(wf['5'].class_type,  'KSamplerAdvanced');
  assert.equal(wf['13'].class_type, 'KSamplerAdvanced');
  assert.equal(wf['5'].inputs.steps, wf['13'].inputs.steps);
  assert.equal(wf['5'].inputs.end_at_step, 24);
  assert.equal(wf['13'].inputs.start_at_step, 24);
  assert.equal(wf['5'].inputs.return_with_leftover_noise, 'enable');
  assert.equal(wf['13'].inputs.add_noise, 'disable');
  assert.equal(wf['11'].class_type, 'CLIPTextEncodeSDXLRefiner');
  assert.equal(wf['11'].inputs.ascore, 6);
  assert.equal(wf['12'].inputs.ascore, 2.5);
});
