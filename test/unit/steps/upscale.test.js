'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const { buildComfyWorkflow } = require('../../../src/steps/upscale');

const MODELS = {
  sdxl:   { architecture: 'sdxl',   checkpoint: 'sdxl.safetensors' },
  flux:   { architecture: 'flux',   unetName: 'flux1-dev.safetensors', clipL: 'l', t5xxl: 't', vaeName: 'v' },
  flux2:  { architecture: 'flux2',  unetName: 'flux2_dev.safetensors', clipName: 'c', vaeName: 'v' },
  chroma: { architecture: 'chroma', unetName: 'chroma.safetensors',    clipName: 'c', vaeName: 'v' },
  zimage: { architecture: 'zimage', unetName: 'z_image.safetensors',   clipName: 'c', vaeName: 'v' },
};

// Archs differ in sampler node (KSampler or SamplerCustomAdvanced); the upscale must reach both.
for (const modelId of Object.keys(MODELS)) {
  test(`hires upscale on ${modelId}: the sampler starts from the upscaled latent`, () => {
    const wf = buildComfyWorkflow(
      { type: 'upscale', upscaleType: 'hires', modelId, scale: 1.5 },
      { inputRef: { filename: 'in.png', subfolder: '' }, params: { seed: 1 } },
      { cfg: { models: MODELS }, userPrompt: 'a knight' },
    );
    const sampler = Object.values(wf).find(n => n.inputs.latent_image);
    const up = wf[sampler.inputs.latent_image[0]];
    assert.equal(up.class_type, 'LatentUpscaleBy');
    assert.equal(up.inputs.scale_by, 1.5);
    assert.equal(wf[up.inputs.samples[0]].class_type, 'VAEEncode');
  });
}
