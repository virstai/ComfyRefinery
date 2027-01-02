'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const { getDefaults, buildWorkflow, archVariants, architectures } = require('../../../src/workflows');

const pick = (o, ...keys) => keys.map(k => o[k]);
const def  = (arch, file) => getDefaults(arch, { architecture: arch, unetName: file });

test('the file name selects the defaults the weights were made for', () => {
  assert.deepEqual(pick(def('zimage', 'z_image_turbo_bf16.safetensors'),     'steps', 'cfgScale'), [8, 1]);
  assert.deepEqual(pick(def('zimage', 'z_image_bf16.safetensors'),           'steps', 'cfgScale'), [25, 4]);
  assert.deepEqual(pick(def('flux2',  'flux2_dev_fp8mixed.safetensors'),     'steps', 'cfgScale'), [20, 1]);
  assert.deepEqual(pick(def('flux2',  'flux-2-klein-4b.safetensors'),        'steps', 'cfgScale'), [4, 1]);
  assert.deepEqual(pick(def('flux2',  'flux-2-klein-base-4b.safetensors'),   'steps', 'cfgScale'), [20, 5]);
  assert.deepEqual(pick(def('krea2',  'krea2_raw_fp8.safetensors'),          'steps', 'cfgScale'), [52, 3.5]);
  assert.deepEqual(pick(def('anima',  'anima-turbo-v1.2.safetensors'),       'steps', 'cfgScale'), [10, 1]);
  assert.deepEqual(pick(def('wanvideo', 'wan2.2_ti2v_5B_fp16.safetensors'),  'width', 'height', 'fps'), [1280, 704, 24]);
  assert.deepEqual(pick(def('wanvideo', 'wan2.1_t2v_14B_fp8.safetensors'),   'fps', 'guidance'), [16, 5]);
  assert.deepEqual(pick(def('wanvideo', 'wan2.2_t2v_high_noise_14B.safetensors'), 'fps', 'guidance'), [16, 3.5]);
  assert.deepEqual(pick(def('hunyuanvideo', 'hunyuanvideo1.5_720p_t2v_fp16.safetensors'), 'width', 'guidance'), [1280, 6]);
  assert.deepEqual(pick(def('hunyuanvideo', 'hunyuanvideo1.5_480p_i2v_cfg_distilled_fp8.safetensors'), 'width', 'guidance'), [848, 1]);
  assert.deepEqual(pick(def('hunyuanvideo', 'hunyuanvideo1.5_480p_i2v_step_distilled_fp8.safetensors'), 'steps', 'guidance'), [8, 1]);
  assert.deepEqual(pick(def('hunyuanvideo', 'hunyuan_video_t2v_720p_bf16.safetensors'), 'width', 'frames'), [848, 73]);
});

test('explicit params win over variant defaults, and a null falls back to them', () => {
  const m = { architecture: 'zimage', unetName: 'z_image_turbo.safetensors', clipName: 'q', vaeName: 'v' };
  assert.equal(buildWorkflow(m, { positivePrompt: 'x' }).workflow['8'].inputs.steps, 8);
  assert.equal(buildWorkflow(m, { positivePrompt: 'x', steps: null }).workflow['8'].inputs.steps, 8);
  assert.equal(buildWorkflow(m, { positivePrompt: 'x', steps: 12 }).workflow['8'].inputs.steps, 12);
});

test('variants are plain data the UI can evaluate, and only override known defaults', () => {
  for (const arch of architectures) {
    const known = Object.keys(getDefaults(arch));
    for (const v of archVariants[arch]) {
      assert.doesNotThrow(() => new RegExp(v.match, 'i'));
      for (const key of Object.keys(v.defaults)) assert.ok(known.includes(key), `${arch} ${v.match}: ${key}`);
    }
  }
});
