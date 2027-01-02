'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const { build, defaults } = require('../../../src/workflows/cogvideox');

const BASE = {
  unetName:       'cogvideox1.5_5b.safetensors',
  vaeName:        'cogvideox_vae.safetensors',
  clipName:       'clip.safetensors',
  positivePrompt: 'a spinning top',
};

function nodeTypes(wf) { return Object.values(wf).map(n => n.class_type); }

const one = (wf, type) => Object.values(wf).find(n => n.class_type === type);

test('cogvideox T2V: native nodes only, defaults applied', () => {
  const wf = build(BASE);
  assert.ok(!nodeTypes(wf).some(t => t.startsWith('CogVideoX')), 'no wrapper nodes');
  assert.equal(one(wf, 'CLIPLoader').inputs.type, 'cogvideox');
  const latent = one(wf, 'EmptyHunyuanLatentVideo');
  assert.deepEqual([latent.inputs.width, latent.inputs.height, latent.inputs.length], [defaults.width, defaults.height, defaults.frames]);
  assert.equal(one(wf, 'CFGGuider').inputs.cfg, defaults.cfgScale);
  assert.ok(one(wf, 'VOIDSampler') && !one(wf, 'KSampler'), 'regular samplers return noise for this model');
  assert.ok(!one(wf, 'LoadImage'));
});

test('cogvideox I2V: the image reaches the model as conditioning, the latent stays full length', () => {
  const wf = build({ ...BASE, inputRef: { filename: 'ref.png', subfolder: '' }, isI2V: true });
  const [ip2pId] = Object.entries(wf).find(([, n]) => n.class_type === 'InstructPixToPixConditioning');
  const guider = one(wf, 'CFGGuider').inputs;
  assert.deepEqual(guider.positive, [ip2pId, 0]);
  assert.deepEqual(guider.negative, [ip2pId, 1]);
  assert.equal(wf[one(wf, 'SamplerCustomAdvanced').inputs.latent_image[0]].class_type, 'EmptyHunyuanLatentVideo');
  assert.equal(one(wf, 'ImageScale').inputs.crop, 'center');
});

test('cogvideox: a model saved for the old wrapper gets a clear error', () => {
  assert.throws(() => build({ checkpoint: 'x', vae: 'y', clipName: 'z' }), /native ComfyUI nodes/);
});

test('convert-cogvideox renames the layers ComfyUI looks for and leaves the rest', () => {
  const { rename } = require('../../../scripts/convert-cogvideox');
  const cases = {
    'transformer_blocks.3.attn1.to_q.weight':       'blocks.3.q.weight',
    'transformer_blocks.3.attn1.to_out.0.bias':     'blocks.3.attn_out.bias',
    'transformer_blocks.3.attn1.norm_k.weight':     'blocks.3.norm_k.weight',
    'transformer_blocks.3.ff.net.0.proj.weight':    'blocks.3.ff_proj.weight',
    'transformer_blocks.3.ff.net.2.weight':         'blocks.3.ff_out.weight',
    'transformer_blocks.3.norm1.linear.weight':     'blocks.3.norm1.linear.weight',
    'time_embedding.linear_1.weight':               'time_embedding_linear_1.weight',
    'ofs_embedding.linear_2.bias':                  'ofs_embedding_linear_2.bias',
    'patch_embed.proj.weight':                      'patch_embed.proj.weight',
  };
  for (const [from, to] of Object.entries(cases)) assert.equal(rename(from), to);
});

test('convert-cogvideox accepts 1.5 and refuses the versions that only give noise', () => {
  const { assertSupported } = require('../../../scripts/convert-cogvideox');
  const header = shape => ({ 'patch_embed.proj.weight': { dtype: 'BF16', shape, data_offsets: [0, 0] } });
  assert.doesNotThrow(() => assertSupported(header([3072, 256])));
  assert.throws(() => assertSupported(header([1920, 16, 2, 2])), /only CogVideoX 1\.5/);
  assert.throws(() => assertSupported({ 'blocks.0.weight': { shape: [1] } }), /not a CogVideoX transformer/);
});
