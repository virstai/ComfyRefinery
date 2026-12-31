'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const { archMeta, architectures } = require('../../../src/workflows');

test('every architecture declares boolean lora/adapter/controlNet capabilities', () => {
  for (const arch of architectures) {
    const caps = archMeta[arch]?.capabilities;
    assert.ok(caps, `${arch} is missing capabilities`);
    for (const key of ['lora', 'adapter', 'controlNet']) {
      assert.equal(typeof caps[key], 'boolean', `${arch}.capabilities.${key} must be boolean`);
    }
  }
});

test('image archs support lora; of the video archs only ltxvideo and minimaxh3 do', () => {
  for (const arch of ['sd15', 'sdxl', 'flux', 'flux2', 'sd3', 'chroma', 'anima', 'zimage', 'krea2', 'mossimage']) {
    assert.equal(archMeta[arch].capabilities.lora, true, `${arch} lora`);
  }
  for (const arch of ['wanvideo', 'hunyuanvideo', 'ltxvideo', 'cogvideox', 'minimaxh3']) {
    assert.deepEqual(archMeta[arch].capabilities, { lora: ['ltxvideo', 'minimaxh3'].includes(arch), adapter: false, controlNet: false }, arch);
  }
});

test('adapter: enabled for sd15/sdxl/flux/flux2/anima/krea2/mossimage, disabled for the other image archs', () => {
  for (const arch of ['sd15', 'sdxl', 'flux', 'flux2', 'anima', 'krea2', 'mossimage']) {
    assert.equal(archMeta[arch].capabilities.adapter, true, arch);
  }
  for (const arch of ['sd3', 'chroma', 'zimage']) {
    assert.equal(archMeta[arch].capabilities.adapter, false, arch);
  }
});

test('controlNet (pose pre-pass): sd15, sdxl, anima, zimage; tileControlNet: sd15 and sdxl; structuralControlNet: also anima and zimage', () => {
  const poseSupported = ['sd15', 'sdxl', 'anima', 'zimage'];
  for (const arch of architectures) {
    assert.equal(archMeta[arch].capabilities.controlNet, poseSupported.includes(arch), arch);
  }
  for (const arch of ['sd15', 'sdxl']) {
    assert.equal(archMeta[arch].capabilities.tileControlNet,       true, `${arch} tileControlNet`);
    assert.equal(archMeta[arch].capabilities.structuralControlNet, true, `${arch} structuralControlNet`);
  }
  for (const arch of ['flux', 'flux2', 'sd3', 'chroma', 'krea2', 'mossimage']) {
    assert.equal(archMeta[arch].capabilities.tileControlNet,       undefined, `${arch} no tileControlNet`);
    assert.equal(archMeta[arch].capabilities.structuralControlNet, undefined, `${arch} no structuralControlNet`);
  }
});

test('anima and zimage: structural ControlNet, no tile; weights are model patches', () => {
  for (const arch of ['anima', 'zimage']) {
    assert.equal(archMeta[arch].capabilities.structuralControlNet, true);
    assert.equal(archMeta[arch].capabilities.tileControlNet, undefined);
    assert.equal(archMeta[arch].fields.controlNetModel, 'model_patch');
  }
});

test('anima declares the negativePrompt field (drives the workflow editor)', () => {
  assert.equal(archMeta.anima.fields.negativePrompt, true);
});

test('field hints and labels only name fields the arch declares', () => {
  for (const arch of architectures) {
    const { fields, fieldHints = {}, fieldLabels = {} } = archMeta[arch];
    for (const key of [...Object.keys(fieldHints), ...Object.keys(fieldLabels)]) assert.ok(fields[key], `${arch}.${key}`);
  }
});
