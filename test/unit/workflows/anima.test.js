'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const { build } = require('../../../src/workflows/anima');

const BASE = {
  unetName: 'anima.safetensors',
  clipL:    'qwen_3_06b.safetensors',
  vaeName:  'qwen_image_vae.safetensors',
  positivePrompt: 'a knight on a hill',
};

const find    = (wf, type) => Object.values(wf).filter(n => n.class_type === type);
const sampler = wf => find(wf, 'KSampler')[0];

test('base graph: loaders, encodes, sampler wired to UNet and CLIP directly', () => {
  const wf = build(BASE);
  assert.equal(find(wf, 'LoraLoader').length, 0);
  assert.deepEqual(sampler(wf).inputs.model, ['1', 0]);
  const encodes = find(wf, 'CLIPTextEncode');
  assert.deepEqual(encodes[0].inputs.clip, ['2', 0]);
});

test('loras: chain threads model AND clip through each LoraLoader', () => {
  const wf = build({ ...BASE, loras: [
    { name: 'turbo.safetensors',  weight: 1.0 },
    { name: 'detail.safetensors', weight: 0.6 },
  ]});
  const loras = find(wf, 'LoraLoader');
  assert.equal(loras.length, 2);

  // First lora hangs off the loaders
  assert.deepEqual(wf['30'].inputs.model, ['1', 0]);
  assert.deepEqual(wf['30'].inputs.clip,  ['2', 0]);
  assert.equal(wf['30'].inputs.lora_name, 'turbo.safetensors');
  assert.equal(wf['30'].inputs.strength_model, 1.0);
  // Second chains off the first
  assert.deepEqual(wf['31'].inputs.model, ['30', 0]);
  assert.deepEqual(wf['31'].inputs.clip,  ['30', 1]);
  assert.equal(wf['31'].inputs.strength_clip, 0.6);

  // Sampler model and text encodes hang off the LAST lora
  assert.deepEqual(sampler(wf).inputs.model, ['31', 0]);
  for (const enc of find(wf, 'CLIPTextEncode')) {
    assert.deepEqual(enc.inputs.clip, ['31', 1]);
  }
});

test('loras + ipadapter: adapter starts from the last lora model output, first reference only', () => {
  const wf = build({ ...BASE,
    loras: [{ name: 'turbo.safetensors', weight: 1.0 }],
    adapterModel: 'anima_ipa.safetensors',
    ipAdapterImages: [{ filename: 'ref.png', subfolder: '' }, { filename: 'ref2.png', subfolder: '' }],
  });
  assert.equal(wf['50'].inputs.ip_adapter_name, 'anima_ipa.safetensors');
  const applies = find(wf, 'AnimaIPAdapterApply');
  assert.equal(applies.length, 1);
  assert.deepEqual(applies[0].inputs.model, ['30', 0]);
  assert.equal(wf[applies[0].inputs.ref_image[0]].inputs.image, 'ref.png');
  assert.equal(applies[0].inputs.use_lora, false); // the pack's LoRA leaks into later renders
  assert.deepEqual(sampler(wf).inputs.model, ['52', 0]);
});

test('lora weight defaults to 1.0 when omitted', () => {
  const wf = build({ ...BASE, loras: [{ name: 'x.safetensors' }] });
  assert.equal(wf['30'].inputs.strength_model, 1.0);
  assert.equal(wf['30'].inputs.strength_clip, 1.0);
});

test('controlNet: native LLLite patch sits between loras and sampler', () => {
  const wf = build({ ...BASE,
    loras: [{ name: 'turbo.safetensors', weight: 1.0 }],
    controlNet: { image: { filename: 'pose.png', subfolder: 'poses' }, model: 'anima_lllite_pose.safetensors', strength: 0.8 },
  });
  const [apply] = find(wf, 'AnimaLLLiteApply');
  assert.deepEqual(apply.inputs.model, ['30', 0], 'patches the post-lora model');
  assert.equal(apply.inputs.strength, 0.8);
  assert.equal(wf[apply.inputs.image[0]].inputs.image, 'poses/pose.png');
  const loader = wf[apply.inputs.model_patch[0]];
  assert.equal(loader.class_type, 'ModelPatchLoader');
  assert.equal(loader.inputs.name, 'anima_lllite_pose.safetensors');
  assert.deepEqual(sampler(wf).inputs.model, ['72', 0]);
});

test('controlNet ignored when image or model missing', () => {
  const a = build({ ...BASE, controlNet: { model: 'lllite.safetensors' } });
  const b = build({ ...BASE, controlNet: { image: { filename: 'pose.png' } } });
  assert.equal(find(a, 'AnimaLLLiteApply').length, 0);
  assert.equal(find(b, 'AnimaLLLiteApply').length, 0);
});

test('structuralControlNet: preprocessed map, stacked on the pose patch', () => {
  const wf = build({ ...BASE,
    controlNet: { image: { filename: 'pose.png', subfolder: '' }, model: 'pose.safetensors' },
    structuralControlNet: { image: { filename: 'src.png', subfolder: '' }, model: 'depth.safetensors', preprocessor: 'depth', strength: 0.7, endPercent: 0.6 },
  });
  const apply = wf['76'];
  assert.equal(apply.class_type, 'AnimaLLLiteApply');
  assert.deepEqual(apply.inputs.model, ['72', 0]);
  assert.equal(apply.inputs.end_percent, 0.6);
  assert.equal(wf[apply.inputs.image[0]].class_type, 'MiDaS-DepthMapPreprocessor');
  assert.deepEqual(sampler(wf).inputs.model, ['76', 0]);
});

test('structuralControlNet: pose, scribble and pass-through preprocessors', () => {
  const nodeFor = preprocessor => build({ ...BASE,
    structuralControlNet: { image: { filename: 'src.png', subfolder: '' }, model: 'm.safetensors', preprocessor },
  })['74'];
  assert.equal(nodeFor('pose').class_type, 'DWPreprocessor');
  assert.equal(nodeFor('scribble').class_type, 'ScribblePreprocessor');
  assert.equal(nodeFor('none').inputs.scale_by, 1.0);
});

test('controlNet + ipadapter: adapter chains off the LLLite-patched model', () => {
  const wf = build({ ...BASE,
    controlNet: { image: { filename: 'pose.png', subfolder: '' }, model: 'lllite.safetensors' },
    adapterModel: 'anima_ipa.safetensors',
    ipAdapterImages: [{ filename: 'ref.png', subfolder: '' }],
  });
  assert.deepEqual(wf['52'].inputs.model, ['72', 0]);
});
