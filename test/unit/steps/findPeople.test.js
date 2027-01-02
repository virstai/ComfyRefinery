'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const { runStep, nodes } = require('../../support/step');
const comfyui  = require('../../../src/services/comfyui');
const generate = require('../../../src/steps/generate');

const anima  = { architecture: 'anima', unetName: 'a', clipL: 'c', vaeName: 'v' };
const ref    = { filename: 'a.png', subfolder: '', type: 'input' };
const person = n => ({ pose_keypoints_2d: Array.from({ length: 18 }, (_, i) => (i < n ? [5, 5, 1] : [0, 0, 0])).flat() });

// Runs the pre-pass with what DWPose finds normally and in the whole picture.
async function pass(t, { normal, whole, references = [ref] }) {
  const runs = [];
  t.mock.method(comfyui, 'generate', async graph => {
    runs.push(graph);
    const [id, n] = Object.entries(graph).find(([, x]) => x.class_type === 'DWPreprocessor');
    return { images: [], maps: {}, poses: { [id]: n.inputs.bbox_detector === 'None' ? whole : normal } };
  });
  const r = await runStep({ controls: [{ model: 'anima-lllite-pose-1.safetensors' }], params: { width: 832, height: 1216 } }, { model: anima, references });
  await generate.prePass(r.step, r.prep, r.ctx);
  const [dw] = nodes(generate.buildComfyWorkflow(r.step, r.prep, r.ctx), 'DWPreprocessor');
  return { ...r, runs, detector: dw?.inputs.bbox_detector, notes: await generate.mapWarnings({ ...r.prep, controls: [] }, {}, r.cfg) };
}

test('a person that is found is read once, without making the image', async t => {
  const r = await pass(t, { normal: [person(14)] });
  assert.deepEqual([r.runs.length, r.detector, r.notes.length], [1, 'yolox_l.onnx', 0]);
  assert.equal(nodes(r.runs[0], 'KSampler').length, 0);
});

test('a person the finder misses is read from the whole picture, and it says so', async t => {
  const r = await pass(t, { normal: [], whole: [person(16)] });
  assert.deepEqual([r.runs.length, r.detector], [2, 'None']);
  assert.match(r.notes[0], /read a second way/);
  await generate.prePass(r.step, r.prep, r.ctx);
  assert.equal(r.runs.length, 2, 'later iterations remember it');
});

test('a few stray points are not a person', async t => {
  const r = await pass(t, { normal: [], whole: [person(7)] });
  assert.deepEqual([r.detector, r.notes.length], ['yolox_l.onnx', 0]);
});

test('a ready-made skeleton is not read at all', async t => {
  const r = await pass(t, { normal: [], references: [{ ...ref, uses: { controls: { pose: 'map' } } }] });
  assert.equal(r.runs.length, 0);
});
