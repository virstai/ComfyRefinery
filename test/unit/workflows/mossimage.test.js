'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const { build, defaults, DEFAULT_NEGATIVE } = require('../../../src/workflows/mossimage');
const { buildWorkflow, archMeta } = require('../../../src/workflows');

const BASE = {
  unetName:       'moss_image_sft_int8_convrot.safetensors',
  clipName:       'qwen3.5_9b_w4a8_gptq.safetensors',
  vaeName:        'flux2-vae_small.safetensors',
  positivePrompt: 'Studio photograph of a knight',
};

const byClass = (wf, cls) => Object.values(wf).filter(n => n.class_type === cls);

test('base graph: split loaders, CLIPLoader type moss_image, Flux 2 latent, SLG on layer 22 for half the schedule', () => {
  const wf = build(BASE);
  assert.equal(wf['1'].class_type, 'UNETLoader');
  assert.equal(wf['2'].inputs.type, 'moss_image');
  assert.equal(wf['3'].class_type, 'VAELoader');
  assert.equal(byClass(wf, 'EmptyFlux2LatentImage').length, 1);
  assert.equal(byClass(wf, 'ModelSampling' ).length, 0);
  assert.equal(Object.values(wf).filter(n => n.class_type.startsWith('ModelSampling')).length, 0, 'shift is baked into ComfyUI model detection');
  const slg = wf['4'];
  assert.equal(slg.class_type, 'SkipLayerGuidanceDiTSimple');
  assert.deepEqual(slg.inputs, { model: ['1', 0], double_layers: '', single_layers: '22', start_percent: 0, end_percent: 0.5 });
  assert.deepEqual(wf['8'].inputs.model, ['4', 0], 'KSampler samples the SLG-wrapped model');
});

test('defaults follow the ComfyUI SFT template: 25 steps, CFG 2.5, er_sde/simple, recommended negative', () => {
  const wf = build(BASE);
  const ks = wf['8'].inputs;
  assert.equal(ks.steps, 25);
  assert.equal(ks.cfg, 2.5);
  assert.equal(ks.sampler_name, 'er_sde');
  assert.equal(ks.scheduler, 'simple');
  assert.equal(ks.denoise, 1.0);
  assert.equal(wf['5'].class_type, 'CLIPTextEncode');
  assert.equal(wf['5'].inputs.text, BASE.positivePrompt);
  assert.equal(wf['6'].inputs.text, DEFAULT_NEGATIVE);
  assert.equal(defaults.negativePrompt, DEFAULT_NEGATIVE);
  assert.equal(archMeta.mossimage.dimMultiple, 16);
});

test('slg off: KSampler reads the loader directly; custom layers / end percent are honoured', () => {
  const off = build({ ...BASE, slg: false });
  assert.equal(byClass(off, 'SkipLayerGuidanceDiTSimple').length, 0);
  assert.deepEqual(off['8'].inputs.model, ['1', 0]);
  const custom = build({ ...BASE, slgLayers: '22, 24', slgEndPercent: 1 });
  assert.equal(custom['4'].inputs.single_layers, '22, 24');
  assert.equal(custom['4'].inputs.end_percent, 1);
});

test('shift set: ModelSamplingAuraFlow is inserted before SLG', () => {
  const wf = build({ ...BASE, shift: 4 });
  assert.equal(wf['12'].class_type, 'ModelSamplingAuraFlow');
  assert.equal(wf['12'].inputs.shift, 4);
  assert.deepEqual(wf['4'].inputs.model, ['12', 0]);
});

test('loras: DiT-only chain (LoraLoaderModelOnly), text encoder untouched, SLG wraps the post-LoRA model', () => {
  const wf = build({ ...BASE, loras: [{ name: 'a.safetensors', weight: 0.7 }, { name: 'b.safetensors' }] });
  assert.equal(wf['30'].class_type, 'LoraLoaderModelOnly');
  assert.deepEqual(wf['30'].inputs.model, ['1', 0]);
  assert.equal(wf['30'].inputs.strength_model, 0.7);
  assert.deepEqual(wf['31'].inputs.model, ['30', 0]);
  assert.equal(wf['31'].inputs.strength_model, 1.0);
  assert.deepEqual(wf['4'].inputs.model, ['31', 0]);
  assert.deepEqual(wf['5'].inputs.clip, ['2', 0]);
  assert.equal(byClass(wf, 'LoraLoader').length, 0);
});

test('img2img: VAEEncode replaces the empty latent at denoise 0.6 (overridable)', () => {
  const wf = build({ ...BASE, initImage: { filename: 'ref.png', subfolder: 'sub' } });
  assert.equal(byClass(wf, 'EmptyFlux2LatentImage').length, 0);
  assert.equal(wf['16'].inputs.image, 'sub/ref.png');
  assert.deepEqual(wf['17'].inputs.vae, ['3', 0]);
  assert.deepEqual(wf['8'].inputs.latent_image, ['17', 0]);
  assert.equal(wf['8'].inputs.denoise, 0.6);
  assert.equal(build({ ...BASE, initImage: { filename: 'ref.png' }, denoise: 0.35 })['8'].inputs.denoise, 0.35);
});

test('reference images: edit LoRA + TextEncodeMOSSImageEdit on both branches, refs fitted to the output budget on /16', () => {
  const wf = build({ ...BASE, width: 1280, height: 768, editLoraName: 'moss_image_edit_lora_rank_64_bf16.safetensors',
    referenceImages: [{ filename: 'a.png', subfolder: '' }, { filename: 'b.png', subfolder: 'in' }] });
  assert.equal(wf['11'].class_type, 'LoraLoaderModelOnly');
  assert.equal(wf['11'].inputs.lora_name, 'moss_image_edit_lora_rank_64_bf16.safetensors');
  assert.deepEqual(wf['4'].inputs.model, ['11', 0], 'SLG wraps the edit LoRA');
  for (const id of ['5', '6']) {
    const enc = wf[id];
    assert.equal(enc.class_type, 'TextEncodeMOSSImageEdit');
    assert.equal(enc.inputs.edit_format, 'Moss-Image-Edit');
    assert.deepEqual(enc.inputs.vae, ['3', 0]);
    assert.deepEqual(enc.inputs['images.image_0'], ['41', 0]);
    assert.deepEqual(enc.inputs['images.image_1'], ['43', 0]);
  }
  assert.equal(wf['5'].inputs.prompt, BASE.positivePrompt);
  assert.equal(wf['6'].inputs.prompt, DEFAULT_NEGATIVE);
  assert.equal(wf['40'].inputs.image, 'a.png');
  assert.equal(wf['42'].inputs.image, 'in/b.png');
  assert.deepEqual(wf['41'].inputs, { image: ['40', 0], upscale_method: 'lanczos', megapixels: 0.98, resolution_steps: 16 });
  assert.equal(byClass(wf, 'CLIPTextEncode').length, 0);
  assert.equal(byClass(wf, 'EmptyFlux2LatentImage').length, 1, 'edit still samples from an empty latent at the step size');
  assert.equal(wf['7'].inputs.width, 1280);
});

test('reference images without the edit LoRA fail with a clear config error', () => {
  assert.throws(() => build({ ...BASE, referenceImages: [{ filename: 'a.png' }] }), /Edit LoRA/);
  assert.throws(() => build({ ...BASE, editLoraName: 'e.safetensors', editFormat: 'bogus', referenceImages: [{ filename: 'a.png' }] }), /editFormat/);
});

test('buildWorkflow(): registered as "mossimage", split-only, lora + adapter capabilities, no controlNet', () => {
  const { workflow, architecture } = buildWorkflow({ id: 'm', architecture: 'mossimage', ...BASE }, { positivePrompt: 'x', seed: 7 });
  assert.equal(architecture, 'mossimage');
  assert.equal(workflow['8'].inputs.seed, 7);
  assert.equal(archMeta.mossimage.loadingMode, 'split');
  assert.deepEqual(archMeta.mossimage.capabilities, { lora: true, adapter: true, controlNet: false });
  assert.equal(archMeta.mossimage.fields.editLoraName, 'lora');
  assert.equal(archMeta.mossimage.fields.slg, true);
});

test('SaveImage filename_prefix is "iterator"', () => {
  assert.equal(build(BASE)['10'].inputs.filename_prefix, 'iterator');
});
