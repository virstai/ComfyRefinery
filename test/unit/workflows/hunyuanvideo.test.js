'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const { build, defaults } = require('../../../src/workflows/hunyuanvideo');

const BASE = {
  unetName:       'hunyuan_video.safetensors',
  vaeName:        'hv_vae.safetensors',
  clipL:          'clip_l.safetensors',
  clipName:       'llava_llama3.safetensors',
  positivePrompt: 'cinematic landscape',
};

function nodeTypes(wf) { return Object.values(wf).map(n => n.class_type); }

test('hunyuanvideo T2V: contains required node types', () => {
  const wf = build(BASE);
  const types = nodeTypes(wf);
  for (const t of ['UNETLoader', 'DualCLIPLoader', 'VAELoader', 'CLIPTextEncode', 'EmptyHunyuanLatentVideo',
    'FluxGuidance', 'SamplerCustomAdvanced', 'VAEDecodeTiled', 'CreateVideo', 'SaveVideo']) {
    assert.ok(types.includes(t), t);
  }
});

test('hunyuanvideo T2V: no LoadImage in T2V mode', () => {
  assert.ok(!nodeTypes(build(BASE)).includes('LoadImage'));
});

test('hunyuanvideo I2V: start image goes through HunyuanImageToVideo', () => {
  const wf = build({ ...BASE, inputRef: { filename: 'ref.png', subfolder: '' }, isI2V: true });
  const types = nodeTypes(wf);
  assert.ok(types.includes('LoadImage'),                  'LoadImage');
  assert.ok(types.includes('HunyuanImageToVideo'),        'HunyuanImageToVideo');
  assert.ok(types.includes('CLIPTextEncode'),             'plain text encode without a vision model');
});

test('hunyuanvideo I2V: a CLIP Vision model feeds the start image to the text encoder', () => {
  const wf = build({ ...BASE, inputRef: { filename: 'ref.png', subfolder: '' }, isI2V: true, clipVisionModel: 'llava_llama3_vision.safetensors' });
  const types = nodeTypes(wf);
  assert.ok(types.includes('CLIPVisionEncode'));
  assert.ok(types.includes('TextEncodeHunyuanVideo_ImageToVideo'));
  assert.ok(!types.includes('CLIPTextEncode'));
});

test('hunyuanvideo T2V: applies default dimensions', () => {
  const wf = build(BASE);
  const latent = Object.values(wf).find(n => n.class_type === 'EmptyHunyuanLatentVideo');
  assert.equal(latent.inputs.width,        defaults.width);
  assert.equal(latent.inputs.height,       defaults.height);
  assert.equal(latent.inputs.length, defaults.frames);
});

test('hunyuanvideo T2V: CreateVideo uses fps and SaveVideo is present', () => {
  const wf = build({ ...BASE, fps: 30 });
  const cv = Object.values(wf).find(n => n.class_type === 'CreateVideo');
  const sv = Object.values(wf).find(n => n.class_type === 'SaveVideo');
  assert.equal(cv.inputs.fps, 30);
  assert.ok(sv, 'SaveVideo present');
});

const V15 = { ...BASE, unetName: 'hunyuanvideo1.5_720p_t2v_fp16.safetensors', clipName: 'qwen.safetensors', clipL: 'byt5.safetensors' };
const one = (wf, type) => Object.values(wf).find(n => n.class_type === type);

test('hunyuanvideo 1.5: own text encoders, latent and real CFG', () => {
  const wf = build({ ...V15, width: 1280, height: 720, negativePrompt: 'blurry' });
  assert.deepEqual(one(wf, 'DualCLIPLoader').inputs, { clip_name1: 'qwen.safetensors', clip_name2: 'byt5.safetensors', type: 'hunyuan_video_15' });
  assert.ok(one(wf, 'EmptyHunyuanVideo15Latent'));
  assert.equal(one(wf, 'CFGGuider').inputs.cfg, 6);
  assert.equal(wf['20'].inputs.text, 'blurry');
  assert.ok(!one(wf, 'FluxGuidance'));
  assert.equal(one(wf, 'ModelSamplingSD3').inputs.shift, 9);
  assert.equal(one(build({ ...V15, width: 848, height: 480 }), 'ModelSamplingSD3').inputs.shift, 5);
});

test('hunyuanvideo 1.5 I2V: start image, optional vision encoder, sampler takes the node latent', () => {
  const p  = { ...V15, width: 1280, height: 720, inputRef: { filename: 'ref.png', subfolder: '' }, isI2V: true };
  const wf = build({ ...p, clipVisionModel: 'sigclip.safetensors' });
  assert.deepEqual(wf['9'].inputs.clip_vision_output, ['8', 0]);
  assert.deepEqual(one(wf, 'SamplerCustomAdvanced').inputs.latent_image, ['9', 2]);
  assert.deepEqual(one(wf, 'CFGGuider').inputs.negative, ['9', 1]);
  assert.equal(one(wf, 'ModelSamplingSD3').inputs.shift, 7);
  assert.equal(build(p)['9'].inputs.clip_vision_output, undefined);
});
