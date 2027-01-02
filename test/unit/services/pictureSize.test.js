'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const sharp    = require('sharp');
const { runStep, nodes } = require('../../support/step');
const { archMeta, getDefaults } = require('../../../src/workflows');
const { shapeOf }        = require('../../../src/services/pictureSize');
const comfyui            = require('../../../src/services/comfyui');
const generate           = require('../../../src/steps/generate');

const anima = { architecture: 'anima', unetName: 'anima-base.safetensors', clipL: 'c', vaeName: 'v' };
const ref   = (filename, extra = {}) => ({ filename, subfolder: '', type: 'input', ...extra });
const plain = (width, height, background = '#000') => sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();
// Pretends ComfyUI holds these pictures.
const serve = (t, files) => t.mock.method(globalThis, 'fetch', async url => {
  const b = files[new URL(url).searchParams.get('filename')];
  return b ? new Response(b) : new Response('', { status: 404 });
});
const opts  = extra => ({ model: anima, comfyuiUrl: 'http://x', ...extra });
const near  = (size, ratio, pixels) => {
  assert.ok(Math.abs(size.width / size.height / ratio - 1) < 0.05, `${size.width}x${size.height}`);
  assert.ok(Math.abs(size.width * size.height / pixels - 1) < 0.08);
  assert.equal(size.width % 16 + size.height % 16, 0);
};

test('blank width and height take the shape of the ControlNet picture', async t => {
  serve(t, { 'wide.png': await plain(1600, 900) });
  const controls = [{ model: 'anima-lllite-pose-1.safetensors' }];
  const { prep } = await runStep({ controls }, opts({ references: [ref('wide.png')] }));
  near(prep.params, 16 / 9, 1024 * 1024);
  const set = await runStep({ controls, params: { width: 832, height: 1216 } }, opts({ references: [ref('wide.png')] }));
  assert.deepEqual([set.prep.params.width, set.prep.params.height], [832, 1216]);
  const one = await runStep({ controls, params: { width: 1280 } }, opts({ references: [ref('wide.png')] }));
  assert.deepEqual([one.prep.params.width, one.prep.params.height], [1280, 720]);
});

test('very long pictures are held to a shape models can draw', () => {
  const s = shapeOf({ width: 5000, height: 500 }, { width: 1024, height: 1024 });
  assert.ok(s.width / s.height < 2.6);
});

test('poses and lines keep the whole picture, padded after the map is made', async t => {
  serve(t, {});
  const make = async (model, extra = {}) => (await runStep({ controls: [{ model, ...extra }], params: { width: 832, height: 1216 } }, opts({ references: [ref('a.png')] }))).graph;
  const pose = await make('anima-lllite-pose-1.safetensors');
  const [pad] = nodes(pose, 'ResizeAndPadImage');
  assert.equal(pose[pad.inputs.image[0]].class_type, 'DWPreprocessor');
  assert.deepEqual([pad.inputs.target_width, pad.inputs.target_height, pad.inputs.padding_color], [832, 1216, 'black']);
  // black on white is made after the padding, so the padding turns white too
  const line = await make('anima-lllite-lineart-1.safetensors');
  assert.equal(line[nodes(line, 'ImageInvert')[0].inputs.image[0]].class_type, 'ResizeAndPadImage');
});

test('a depth map is kept whole and its edges carried on, never padded with black', async t => {
  serve(t, { 'tall.png': await plain(598, 1280), 'wide.png': await plain(1600, 800) });
  const make = async (name, extra = {}) => (await runStep({ controls: [{ model: 'anima-lllite-depth-1.safetensors', ...extra }], params: { width: 768, height: 1344 } }, opts({ references: [ref(name)] }))).graph;
  const tall = await make('tall.png');
  assert.equal(nodes(tall, 'ResizeAndPadImage').length, 0);
  const full = tall[nodes(tall, 'AnimaLLLiteApply')[0].inputs.image[0]];
  const map  = tall[full.inputs.source[0]];
  assert.deepEqual([full.class_type, full.inputs.x, full.inputs.y, map.inputs.width, map.inputs.height], ['ImageCompositeMasked', 70, 0, 628, 1344]);
  assert.equal(tall[map.inputs.image[0]].class_type, 'DepthAnythingV2Preprocessor');
  assert.deepEqual(nodes(tall, 'ImageCropV2').map(n => n.inputs.crop_region), [{ x: 2, y: 0, width: 1, height: 1344 }, { x: 625, y: 0, width: 1, height: 1344 }]);
  const wide = await make('wide.png');
  assert.deepEqual(nodes(wide, 'ImageCropV2').map(n => n.inputs.crop_region), [{ x: 0, y: 2, width: 768, height: 1 }, { x: 0, y: 381, width: 768, height: 1 }]);
  assert.equal(nodes(await make('tall.png', { fit: 'crop' }), 'ImageScale')[0].inputs.crop, 'center');
  const [bent] = nodes(await make('tall.png', { fit: 'stretch' }), 'ImageScale');
  assert.deepEqual([bent.inputs.width, bent.inputs.height, bent.inputs.crop], [768, 1344, 'disabled']);
  // A picture that cannot be measured is cropped.
  assert.equal(nodes(await make('gone.png'), 'ImageScale')[0].inputs.crop, 'center');
});

test('a step takes its shape from the picture, the step before or the model', async t => {
  serve(t, { 'prev.png': await plain(1216, 832), 'up.png': await plain(600, 1200) });
  const run = async (step, extra = {}) => {
    const { prep } = await runStep({ chainStrategy: { mode: 'txt2img' }, ...step }, opts({ chained: ref('prev.png'), references: [ref('sq.png', { original: ref('up.png'), uses: { llm: true, controls: { depth: 'photo' } } })], ...extra }));
    return [prep.params.width, prep.params.height, prep.params.sizeFrom];
  };
  const controls = [{ model: 'anima-lllite-depth-1.safetensors' }];
  const tall = [720, 1456];
  assert.deepEqual(await run({}), [1216, 832, 'previous'], 'no jump back to the default size');
  assert.deepEqual(await run({ controls }), [...tall, 'control']);
  assert.deepEqual(await run({ controls, sizeFrom: 'previous' }), [1216, 832, 'previous']);
  assert.deepEqual(await run({ sizeFrom: 'picture' }), [...tall, 'picture']);
  assert.deepEqual(await run({ controls, sizeFrom: 'default' }), [1024, 1024, 'default']);
  assert.deepEqual(await run({ controls, sizeFrom: 'picture', params: { width: 832, height: 1216 } }), [832, 1216, 'fixed']);
  assert.deepEqual(await run({ controls: [{ ...controls[0], picture: 'previous' }] }), [1216, 832, 'previous']);
  assert.deepEqual(await run({}, { chained: null }), [1024, 1024, 'default']);
});

test('each image records the pictures as they were sent, and a large cut is warned about', async t => {
  serve(t, { 'up.png': await plain(600, 1200) });
  const references = [ref('sq.png', { original: ref('up.png'), uses: { llm: true, controls: { depth: 'photo' } } })];
  const make = async fit => {
    const r = await runStep({ controls: [{ model: 'anima-lllite-depth-1.safetensors', fit }], params: { width: 1024, height: 1024 } }, opts({ references }));
    const [used] = generate.controlsUsed(r.prep);
    assert.match(used.picture.url, /up\.png/);
    return { used, warnings: r.prep.warnings, ...r };
  };
  const crop = await make('crop');
  assert.deepEqual([crop.used.cut, crop.used.picture.width, crop.used.picture.height], [50, 600, 1200]);
  assert.match(crop.warnings[0], /50% of the picture .* was cut off/);
  const pad = await make('pad');
  assert.equal(pad.used.empty, 50);
  assert.match(pad.warnings[0], /covers only 50% of 1024×1024/);
  const shown = await generate.picturesUsed(pad.step, pad.prep, { ...pad.ctx, cfg: { ...pad.cfg, promptRefinement: true } });
  assert.deepEqual(shown.map(p => [p.use, p.width, p.height, /up\.png/.test(p.url)]), [['llm', 600, 1200, true]]);
  assert.deepEqual(await generate.picturesUsed(pad.step, pad.prep, pad.ctx), [], 'nothing is shown to an LLM that is off');
});

test('the border a line detector draws is cut off before the padding', async t => {
  serve(t, { 'wide.png': await plain(1216, 832), 'tall.png': await plain(832, 1216), 'strip.png': await plain(400, 1216) });
  const trim = async name => {
    const { graph } = await runStep({ controls: [{ model: 'anima-lllite-lineart-1.safetensors' }], params: { width: 832, height: 1216 } }, opts({ references: [ref(name)] }));
    const from = graph[nodes(graph, 'ResizeAndPadImage')[0].inputs.image[0]];
    return from.class_type === 'ImageScale' ? [from.inputs.width, from.inputs.height] : from.class_type;
  };
  assert.deepEqual(await trim('wide.png'), [832, 557]);
  assert.deepEqual(await trim('strip.png'), [388, 1216]);
  assert.equal(await trim('tall.png'), 'AnimeLineArtPreprocessor');
});

test('a finished line drawing on white gets white padding', async t => {
  serve(t, { 'w.png': await plain(300, 200, '#fff'), 'b.png': await plain(300, 200) });
  const colour = async name => nodes((await runStep(
    { controls: [{ model: 'anima-lllite-any-test-like-v2.safetensors' }], params: { width: 832, height: 1216 } },
    opts({ references: [ref(name, { uses: { controls: { lines: 'map' } } })] }),
  )).graph, 'ResizeAndPadImage')[0].inputs.padding_color;
  assert.equal(await colour('w.png'), 'white');
  assert.equal(await colour('b.png'), 'black');
});

test('img2img scales an upload to the step, in its own shape, on every architecture', async t => {
  serve(t, { 'photo.png': await plain(3000, 2000) });
  const files = { checkpoint: 'c', unetName: 'u', clipName: 'c', clipL: 'l', t5xxl: 't', vaeName: 'v' };
  for (const [arch, meta] of Object.entries(archMeta)) {
    if (meta.type === 'video' || meta.followInputAspect || arch === 'cogvideox') continue;
    const { graph, prep } = await runStep({ referenceStrategy: { diffusion: { mode: 'init-image' } } },
      opts({ model: { architecture: arch, ...files }, references: [ref('sq.png', { original: ref('photo.png') })] }));
    const enc = nodes(graph, 'VAEEncode').map(n => graph[n.inputs.pixels[0]]);
    assert.deepEqual(enc.map(n => n.class_type), ['ImageScale'], arch);
    assert.deepEqual([enc[0].inputs.width, enc[0].inputs.height], [prep.params.width, prep.params.height], arch);
    const d = getDefaults(arch);
    near(prep.params, 1.5, d.width * d.height);
  }
});

test('a chained start image keeps its size, and a ControlNet map is fitted to it', async t => {
  serve(t, { 'prev.png': await plain(1216, 832) });
  const { graph, prep } = await runStep(
    { chainStrategy: { mode: 'init-image' }, controls: [{ model: 'anima-lllite-pose-1.safetensors' }] },
    opts({ chained: ref('prev.png'), references: [ref('p.png')] }),
  );
  assert.deepEqual([prep.params.width, prep.params.height], [1216, 832]);
  assert.equal(nodes(graph, 'ImageScale').length, 0);
  assert.equal(nodes(graph, 'ResizeAndPadImage')[0].inputs.target_width, 1216);
});

test('only IPAdapter and Redux get the square copy', async t => {
  serve(t, {});
  const step  = { referenceStrategy: { diffusion: { mode: 'adapter' } } };
  const r     = ref('square.png', { original: ref('full.png') });
  const loads = async model => nodes((await runStep(step, opts({ model, references: [r] }))).graph, 'LoadImage').map(n => n.inputs.image);
  assert.deepEqual(await loads({ architecture: 'flux2', unetName: 'u', clipName: 'c', vaeName: 'v' }), ['full.png']);
  assert.deepEqual(await loads({ architecture: 'sdxl', checkpoint: 'c', adapterModel: 'ip-adapter-plus_sdxl_vit-h.safetensors', clipVisionModel: 'v' }), ['square.png']);
});

test('uploads are turned upright and their square copy has no black bars', async t => {
  const sent = [];
  t.mock.method(comfyui, 'uploadImage', async (buffer, filename) => { sent.push(buffer); return ref(filename); });
  const { uploadReference } = require('../../../src/services/referenceUpload');
  const photo = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#c86432' } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const out = await uploadReference(photo, 'a.jpg');
  const [square, full] = await Promise.all(sent.map(b => sharp(b).metadata()));
  assert.deepEqual([square.width, square.height, full.width, full.height], [300, 300, 200, 300]);
  assert.equal(out.original.filename, 'full_a.jpg');
  const { data } = await sharp(sent[0]).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.ok(data[0] > 150, 'the corner has the colour of the picture');
});
