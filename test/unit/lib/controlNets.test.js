'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const { describeControlNet, isControlLora, controlNetTag, describeAdapter, controlNetNote, workflowInputs, planControls, cleanReferences, controlsView, checkControlChoice, applyControlChoices } = require('../../../src/lib/controlNets');
const { archMeta } = require('../../../src/workflows');
const { runStep, nodes } = require('../../support/step');

const ref   = (name, extra = {}) => ({ filename: name, subfolder: '', type: 'input', ...extra });
const sdxl  = { architecture: 'sdxl', checkpoint: 'x.safetensors' };
const anima = { architecture: 'anima', unetName: 'anima-base.safetensors', clipL: 'c', vaeName: 'v' };
const LLL   = 'anima-lllite-';
const file  = name => `${name}.safetensors`;
const loads = graph => nodes(graph, 'LoadImage').map(n => n.inputs.image).sort();

test('files are recognised by name and metadata', () => {
  const is = (name, want, opts) => {
    const e = describeControlNet(file(name), opts);
    assert.deepEqual([e.architecture, e.kind, e.preprocessor, e.folder], want, name);
  };
  is('anima-lllite-pose-1',          ['anima', 'pose', 'pose', 'model_patches']);
  is('anima-lllite-depth-1_29b',     ['anima', 'depth', 'depth_anything', 'model_patches']);
  is('anima-lllite-any-test-like-v2',['anima', 'mixed', 'lineart_anime', 'model_patches']);
  is('anima_3dpose_6200',            ['anima', 'pose3d', 'none', 'model_patches']);
  is('anima_regional_4335',          ['anima', 'regions', 'none', 'model_patches']);
  is('anima-lllite-inpainting-v2',   ['anima', 'inpaint', 'none', 'model_patches']);
  is('illustriousXLv0.1_depth_midas_fp16', ['sdxl', 'depth', 'depth', 'controlnet']);
  is('OpenPoseXL2',                  ['sdxl', 'pose', 'pose', 'controlnet']);
  is('controlnet-tile-sdxl-1.0',     ['sdxl', 'tile', 'none', 'controlnet']);
  is('control_v11p_sd15_softedge',   ['sd15', 'softedge', 'softedge', 'controlnet']);
  is('Z-Image-Turbo-Fun-Controlnet-Union', ['zimage', 'mixed', 'depth_anything', 'model_patches']);
  is('something', ['anima', 'inpaint', 'none', 'model_patches'], { metadata: { 'modelspec.architecture': 'anima-preview/control-net-lllite', 'lllite.cond_in_channels': '4' } });
  is('something', [null, null, null, 'controlnet']);
});

test('anima files know which model size they are for, and Preview 3 files say so', () => {
  assert.equal(describeControlNet(file(LLL + 'pose-1')).madeFor, 'base');
  assert.equal(describeControlNet(file(LLL + 'pose-1_29b')).madeFor, '2.9b');
  assert.equal(describeControlNet('x.safetensors', { architecture: 'anima', metadata: { anima_blocks: '40' } }).madeFor, '2.9b');
  assert.match(controlNetNote({ filename: file(LLL + 'pose-1') }), /Preview 3.*weak/);
  assert.equal(controlNetNote({ filename: file(LLL + 'any-test-like-v2') }), null);
});

test('adapters are recognised too', () => {
  assert.equal(describeAdapter('ip-adapter-plus_sdxl_vit-h.safetensors', { folder: 'ipadapter' }).architecture, 'sdxl');
  const redux = describeAdapter('flux1-redux-dev.safetensors', { folder: 'style_models', clipVisionModels: ['clip_g.safetensors', 'sigclip_vision_patch14_384.safetensors'] });
  assert.deepEqual([redux.architecture, redux.clipVisionModel], ['flux', 'sigclip_vision_patch14_384.safetensors']);
});

test('each picture goes where it is assigned', async () => {
  const { graph, prep } = await runStep({
    referenceStrategy: { diffusion: { mode: 'adapter' } }, adapter: { model: 'ip' },
    controls: [{ model: file('OpenPoseXL2') }, { model: file('xl_depth') }],
  }, { model: sdxl, references: [
    ref('style.png', { uses: { adapter: true, controls: {} }, weight: 0.3 }),
    ref('pose.png',  { uses: { controls: { pose: 'photo' } } }),
    ref('depth.png', { uses: { controls: { depth: 'map' } } }),
  ] });
  const [pose, depth] = nodes(graph, 'ControlNetApplyAdvanced');
  const source = n => { let id = n.inputs.image[0]; while (graph[id].class_type !== 'LoadImage') id = graph[id].inputs.image[0]; return graph[id].inputs.image; };
  assert.deepEqual([source(pose), source(depth)], ['pose.png', 'depth.png']);
  assert.equal(nodes(graph, 'DWPreprocessor').length, 1, 'the photo is converted');
  assert.equal(nodes(graph, 'MiDaS-DepthMapPreprocessor').length, 0, 'the map is used as it is');
  assert.deepEqual(nodes(graph, 'IPAdapter').map(n => n.inputs.weight), [0.3]);
  assert.deepEqual(loads(graph), ['depth.png', 'pose.png', 'style.png']);
  assert.deepEqual(prep.warnings, []);
});

test('a ControlNet without a picture is skipped with a warning; a marked picture is not taken for another use', async () => {
  const { graph, prep } = await runStep({ controls: [{ model: file(LLL + 'depth-1') }] }, { model: anima, references: [ref('a.png', { uses: { llm: true } })] });
  assert.equal(nodes(graph, 'AnimaLLLiteApply').length, 0);
  assert.match(prep.warnings[0], /"anima-lllite-depth-1" was skipped: no depth picture was added/);
});

test('pictures without assignments (API) feed every ControlNet, in their original shape', async () => {
  const { graph } = await runStep({ controls: [{ model: file(LLL + 'depth-1') }] }, { model: anima, references: [ref('square.png', { original: ref('full.png') })] });
  assert.deepEqual(loads(graph), ['full.png']);
  assert.equal(nodes(graph, 'ImageScale')[0].inputs.crop, 'center');
});

test('lineart-1 expects black lines on white: converted lines are inverted, finished drawings are not', async () => {
  const controls = [{ model: file(LLL + 'lineart-1') }];
  const inverts  = async as => nodes((await runStep({ controls }, { model: anima, references: [ref('a.png', { uses: { controls: { lines: as } } })] })).graph, 'ImageInvert').length;
  assert.equal(await inverts('photo'), 1);
  assert.equal(await inverts('map'), 0);
  const other = await runStep({ controls: [{ model: file(LLL + 'scribble-1') }] }, { model: anima, references: [ref('a.png')] });
  assert.equal(nodes(other.graph, 'ImageInvert').length, 0);
});

test('saved, previous and start pictures', async () => {
  const model = sdxl, chained = ref('prev.png');
  const one = async (control, extra = {}) => runStep({ chainStrategy: { mode: 'txt2img' }, controls: [{ model: file('xl_depth'), ...control }], ...extra }, { model, chained });
  assert.deepEqual(loads((await one({ picture: 'previous' })).graph), ['prev.png']);
  const saved = await one({ picture: 'saved', image: ref('kept.png'), imageIsMap: true });
  assert.deepEqual(loads(saved.graph), ['kept.png']);
  assert.equal(nodes(saved.graph, 'MiDaS-DepthMapPreprocessor').length, 0);
  assert.match((await one({ picture: 'start' })).prep.warnings[0], /no start image/);
  const start = await one({ picture: 'start' }, { chainStrategy: { mode: 'init-image', denoise: 0.4 } });
  assert.deepEqual(loads(start.graph), ['prev.png', 'prev.png']);
  assert.equal(nodes(start.graph, 'ImageScale').length, 0, 'img2img: the start image sets the size');
});

test('files that cannot work stop the step with a reason', async () => {
  const run = (control, model = anima) => runStep({ controls: [control] }, { model, references: [ref('a.png')] });
  await assert.rejects(run({ model: '' }), /no file selected/);
  await assert.rejects(run({ model: file('OpenPoseXL2') }), /another architecture \(sdxl\)/);
  await assert.rejects(run({ model: file(LLL + 'inpainting-v2') }), /needs a mask/);
  await assert.rejects(run({ model: file(LLL + 'depth-1'), picture: 'draft' }), /cannot use a pose draft/);
  await assert.rejects(run({ model: 'x' }, { architecture: 'chroma', unetName: 'c' }), /not supported on Chroma/);
});

test('weights for the other Anima size run, with a warning', async () => {
  const { prep } = await runStep({ controls: [{ model: file(LLL + 'pose-1_29b') }] }, { model: anima, references: [ref('a.png')] });
  assert.match(prep.warnings[0], /made for Anima 2\.9B and has almost no effect on Anima Base/);
});

test('an adapter step without a file says so, and takes the first known adapter when there is one', async () => {
  const step = { referenceStrategy: { diffusion: { mode: 'adapter' } } };
  const none = await runStep(step, { model: sdxl, references: [ref('a.png')] });
  assert.match(none.prep.warnings[0], /no adapter file is picked/);
  const some = await runStep(step, { model: sdxl, references: [ref('a.png')], adapters: { ip: { filename: 'ip', architecture: 'sdxl', weight: 0.5 } } });
  assert.equal(nodes(some.graph, 'IPAdapter')[0].inputs.weight, 0.5);
});

test('workflowInputs lists every use and where it applies', () => {
  const cfg = { models: { x: sdxl, a: anima } };
  const wf  = { steps: [
    { type: 'generate', modelId: 'x', referenceStrategy: { visionNotes: true, diffusion: { mode: 'init-image' } }, controls: [{ model: file('OpenPoseXL2') }] },
    { type: 'generate', modelId: 'a', chainStrategy: { mode: 'txt2img' }, controls: [{ model: file(LLL + 'pose-1'), picture: 'draft' }, { model: file('anima_3dpose_6200') }] },
  ] };
  const by = Object.fromEntries(workflowInputs(wf, cfg, archMeta).map(u => [u.slot ?? u.use, u]));
  assert.deepEqual([by.llm.available, by.llm.on], [true, true]);
  assert.deepEqual([by.start.available, by.start.steps], [true, [1]]);
  assert.equal(by.adapter.available, false);
  assert.deepEqual([by.pose.steps, by.pose.needed, by.pose.mapOnly], [[1, 2], true, false]);
  assert.deepEqual([by.pose3d.steps, by.pose3d.mapOnly], [[2], true]);
});

test('cleanReferences keeps known fields and refuses bad ones', () => {
  const [r] = cleanReferences([{ filename: 'a', junk: 1, weight: '0.5', note: ' colours ', uses: { llm: 1, controls: { pose: 'photo', nope: 'map', depth: 'x' } }, original: { filename: 'b', junk: 2 } }]);
  assert.deepEqual(r, { filename: 'a', subfolder: '', type: 'input', original: { filename: 'b', subfolder: '', type: 'input' },
    uses: { llm: true, start: false, adapter: false, video: false, controls: { pose: 'photo' } }, weight: 0.5, note: 'colours' });
  assert.throws(() => cleanReferences([{ filename: 'a', weight: 5 }]), /between 0 and 2/);
  assert.throws(() => cleanReferences('x'), /must be a list/);
});

test('the run view can change the picture and strength of one ControlNet', () => {
  const cfg  = { models: { a: anima } };
  const step = { type: 'generate', modelId: 'a', controls: [{ model: file(LLL + 'depth-1') }, { model: file(LLL + 'pose-1'), picture: 'draft', when: 'auto' }] };
  const view = controlsView(step, 1, cfg);
  assert.deepEqual(view[0].options, ['upload', 'previous', 'off']);
  assert.ok(view[1].options.includes('draft'));
  assert.throws(() => checkControlChoice({ source: 'draft' }, view[0]), /cannot use/);
  const changed = applyControlChoices(step, { 0: checkControlChoice({ source: 'previous', strength: '0.4' }, view[0]) });
  assert.deepEqual([changed.controls[0].picture, changed.controls[0].strength], ['previous', 0.4]);
  assert.equal(changed.controls[1], step.controls[1]);
});

test('depth files get the kind of depth map they were trained on', () => {
  const pre = (name, opts) => describeControlNet(file(name), opts).preprocessor;
  assert.equal(pre(LLL + 'depth-1'), 'depth_anything');
  assert.equal(pre('illustriousXLv0.1_depth_midas_fp16'), 'depth');
  assert.equal(pre('control_v11f1p_sd15_depth'), 'depth');
  assert.equal(pre('Z-Image-Turbo-Fun-Controlnet-Union'), 'depth_anything');
});

test('a pose left to the LLM is skipped with a reason when the LLM writes no prompt', () => {
  const step = { controls: [{ model: file(LLL + 'pose-1'), picture: 'draft', when: 'auto' }] };
  const plan = off => planControls(step, { cfg: { promptRefinement: !off }, modelConfig: anima, meta: archMeta.anima })[0].skipped;
  assert.match(plan(true), /Prompt refinement is off/);
  assert.equal(plan(false), null);
});

test('a pose map without a person gives a warning', async t => {
  const zlib = require('node:zlib');
  const chunk = (type, data) => { const b = Buffer.concat([Buffer.from(type), data]); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(b)); return Buffer.concat([len, b, crc]); };
  const picture = v => Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0])), chunk('IDAT', zlib.deflateSync(Buffer.from([0, v, v, v]))), chunk('IEND', Buffer.alloc(0))]);
  const { mapWarnings } = require('../../../src/steps/generate');
  const { mapPreviewId } = require('../../../src/workflows/lib/controls');
  let body;
  t.mock.method(globalThis, 'fetch', async () => new Response(body));
  const prep = { controls: [{ image: {}, preprocessor: 'pose', entry: { label: 'P' } }] };
  const run = () => mapWarnings(prep, { [mapPreviewId(0)]: { filename: 'm.png' } }, { comfyuiUrl: 'http://x' });
  body = picture(0);   assert.match((await run())[0], /No person.*skeleton/);
  body = picture(200); assert.deepEqual(await run(), []);
});

test('the LLM sees the pictures marked for it', async () => {

  const step = vn => ({ referenceStrategy: { ...(vn == null ? {} : { visionNotes: vn }) } });
  const { guidanceRefs } = require('../../../src/steps/generate');
  const refs = [ref('a', { uses: { llm: true } }), ref('b', { uses: { llm: false } }), ref('c')];
  assert.deepEqual(guidanceRefs(step(), { references: refs }).map(r => r.filename), ['a', 'c']);
  assert.deepEqual(guidanceRefs(step(false), { references: refs }).map(r => r.filename), ['a']);
});

test('Anima Control Pose: a LoRA file that is used as a pose ControlNet', async () => {
  const name = file('anima_pose_preview2');
  const e = describeControlNet(name, { folder: 'loras' });
  assert.deepEqual([e.architecture, e.kind, e.preprocessor, e.folder, e.madeFor, e.strength], ['anima', 'pose', 'pose', 'loras', 'base', 1]);
  for (const other of ['anima_pose_sitting', 'dynamic-poses-slider-anima']) assert.equal(isControlLora(file(other)), false);

  const controls = [{ model: file(LLL + 'any-test-like-v2') }, { model: name, strength: 1.2 }];
  const { graph } = await runStep({ controls, params: { width: 840, height: 1080 } }, { model: anima, references: [ref('a.png')] });
  const [apply] = nodes(graph, 'AnimaControlApply');
  assert.deepEqual([apply.inputs.control_embedder_path, apply.inputs.strength], [name, 1.2]);
  // LLLite → LoRA → control → sampler
  const lora = graph[apply.inputs.model[0]];
  assert.deepEqual([lora.class_type, lora.inputs.lora_name], ['LoraLoaderModelOnly', name]);
  assert.equal(graph[lora.inputs.model[0]].class_type, 'AnimaLLLiteApply');
  assert.equal(graph[nodes(graph, 'KSampler')[0].inputs.model[0]], apply);
  // the map has the size the model works at: 840x1080 is 105x135 latent, rounded up to 106x136
  const encode = graph[apply.inputs.control_latent[0]];
  assert.equal(graph[encode.inputs.vae[0]].class_type, 'VAELoader');
  const size = graph[encode.inputs.pixels[0]].inputs;
  assert.deepEqual([size.width, size.height], [848, 1088]);

  const big = await runStep({ controls: [{ model: name }] }, { model: { ...anima, unetName: 'anima29B_v10.safetensors' }, references: [ref('a.png')] });
  assert.match(big.prep.warnings[0], /does not work on Anima 2.9B/);
});

test('lists say which file of a kind to take', () => {
  const tag = (name, folder) => controlNetTag(describeControlNet(file(name), { folder }));
  assert.equal(describeControlNet(file('anima_pose_preview2')).label, 'Anima Control Pose');
  assert.equal(tag('anima_pose_preview2', 'loras'), 'recommended for poses');
  assert.equal(tag(LLL + 'pose-1'), 'older, weak');
  assert.equal(tag(LLL + 'any-test-like-v2'), 'recommended for outlines');
  assert.equal(tag(LLL + 'depth-1'), 'older');
  assert.equal(tag('OpenPoseXL2'), null);
});
