'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const fs   = require('fs');
const os   = require('os');
const path = require('path');
const { convertConfig, isLegacy } = require('../../../src/lib/legacyControls');
const { archMeta } = require('../../../src/workflows');

const OLD = {
  models: {
    xl:   { id: 'xl', architecture: 'sdxl', checkpoint: 'c', controlNetModel: 'openpose', tileControlNetModel: 'tile', structuralControlNetModel: 'weights', structuralControlNetPreprocessor: 'softedge', adapterModel: 'ip', adapterWeight: 0.4, clipVisionModel: 'cv' },
    flux: { id: 'flux', architecture: 'flux', adapterModel: 'redux', clipVisionModel: 'sig' },
    hy:   { id: 'hy', architecture: 'hunyuanvideo', clipVisionModel: 'keep' },
  },
  workflows: { w: { id: 'w', steps: [
    { type: 'generate', modelId: 'xl', referenceStrategy: { diffusion: { mode: 'adapter' } }, controlNet: { poseMode: 'auto', strength: 0.8 } },
    { type: 'generate', modelId: 'xl', chainStrategy: { mode: 'structural', strength: 0.7 }, pictureSource: 'reference' },
    { type: 'generate', modelId: 'xl', chainStrategy: { mode: 'tile', tileStrength: 0.6, denoise: 0.5 } },
  ] } },
};

test('weights move from the models to their own lists, and steps pick them', () => {
  const cfg = convertConfig(OLD, archMeta);
  assert.equal(isLegacy(cfg), false);
  assert.equal(convertConfig(cfg, archMeta), cfg, 'converts once');
  assert.deepEqual(cfg.models.xl, { id: 'xl', architecture: 'sdxl', checkpoint: 'c' });
  assert.equal(cfg.models.hy.clipVisionModel, 'keep');
  assert.deepEqual(Object.values(cfg.controlNets).map(c => [c.filename, c.kind, c.preprocessor]), [['openpose', 'pose', 'pose'], ['tile', 'tile', 'none'], ['weights', 'softedge', 'softedge']]);
  assert.deepEqual([cfg.adapters.ip.weight, cfg.adapters.redux.clipVisionModel], [0.4, 'sig']);

  const [pose, structural, tile] = cfg.workflows.w.steps;
  assert.deepEqual(pose.controls, [{ model: 'openpose', picture: 'draft', when: 'auto', strength: 0.8, endPercent: 1 }]);
  assert.deepEqual(pose.adapter, { model: 'ip' });
  assert.deepEqual(structural.controls, [{ model: 'weights', picture: 'upload', strength: 0.7, endPercent: 0.65 }]);
  assert.equal(structural.chainStrategy.mode, 'txt2img');
  assert.deepEqual(tile.controls, [{ model: 'tile', picture: 'start', strength: 0.6, endPercent: 0.85 }]);
  assert.deepEqual(tile.chainStrategy, { mode: 'init-image', denoise: 0.5 });
});

test('a workflow in the old shape sent later takes the known file of that kind', () => {
  const cfg   = convertConfig(OLD, archMeta);
  const again = convertConfig({ ...cfg, workflows: { n: { steps: [{ type: 'generate', modelId: 'xl', controlNet: { poseMode: 'always' } }] } } }, archMeta);
  assert.equal(again.workflows.n.steps[0].controls[0].model, 'openpose');
});

test('the old config is kept once, on the first save', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'legacy-controls-'));
  const old = process.env.DATA_DIR;
  process.env.DATA_DIR = dir;
  try {
    const config = require('../../../src/services/config');
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(OLD));
    config.save({ maxIterations: 2 });
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'config.before-components.json'))), OLD);
    assert.equal(isLegacy(JSON.parse(fs.readFileSync(path.join(dir, 'config.json')))), false);
  } finally {
    if (old === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = old;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
