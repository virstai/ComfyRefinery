'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { makeFakeOllama, makeVideoFakeComfyUI, collectSSE } = require('../support/fakeServers');
const { REVIEW_FORMAT } = require('../../src/lib/parsers');

let tmpDir, llm, comfy, app, base;
let reviews = []; // answers of the next reviews; empty = ACCEPT

const baseConfig = () => ({
  llmBaseUrl: `http://127.0.0.1:${llm.address().port}/v1`, comfyuiUrl: `http://127.0.0.1:${comfy.address().port}`,
  llmModel: 'test-model', activeWorkflow: 'wf', maxIterations: 3, acceptanceGracePeriod: 0,
  skillRefinement: false, // its background LLM call would blur the request counts
  models: {
    img: { id: 'img', label: 'Img', architecture: 'sd15', checkpoint: 'a.safetensors' },
    vid: { id: 'vid', label: 'Vid', architecture: 'wanvideo', unetName: 'wan2.2_ti2v_5B.safetensors', clipName: 'c', vaeName: 'v' },
  },
  workflows: { wf: { id: 'wf', label: 'WF', steps: [
    { type: 'generate', modelId: 'img', params: {} },
    { type: 'upscale', upscaleType: 'hires', modelId: 'img', scale: 2 },
    { type: 'video', modelId: 'vid', params: {} },
  ] } },
});
const configure = (extra = {}) => fs.writeFileSync(path.join(tmpDir, 'config.json'), JSON.stringify({ ...baseConfig(), ...extra }));

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ii-seed-'));
  process.env.DATA_DIR     = tmpDir;
  process.env.SESSIONS_DIR = path.join(tmpDir, 'sessions');
  process.env.SKILLS_DIR   = path.join(tmpDir, 'skills');
  llm   = makeFakeOllama(() => 'ACCEPT', { getReviewText: () => reviews.shift() });
  comfy = makeVideoFakeComfyUI({ withImages: true });
  await Promise.all([new Promise(r => llm.listen(0, r)), new Promise(r => comfy.listen(0, r))]);
  configure();
  app = require('../../server').server;
  await new Promise(r => app.listen(0, r));
  base = `http://127.0.0.1:${app.address().port}/api/generate`;
});

after(async () => {
  await Promise.all([app, llm, comfy].map(s => new Promise(r => s.close(r))));
  fs.rmSync(tmpDir, { recursive: true, force: true });
  for (const k of ['DATA_DIR', 'SESSIONS_DIR', 'SKILLS_DIR']) delete process.env[k];
});

beforeEach(() => { reviews = []; configure(); comfy.prompts.length = 0; });

const graphSeeds = () => comfy.prompts.map(p => Object.values(p.prompt).map(n => n.inputs.seed ?? n.inputs.noise_seed).find(s => s != null));
const session    = async events => (await fetch(`${base}/sessions/${events[0].data.id}`)).json();
const only       = (events, name) => events.filter(e => e.event === name).map(e => e.data);

test('a set seed reaches every step, and is kept on a redo', async () => {
  const events = await collectSSE(base, { prompt: 'x', overrides: { seed: 42 } });
  assert.deepEqual(graphSeeds(), [42, 42, 42]);
  assert.equal(only(events, 'done')[0].seed, 42);
  const s = await session(events);
  assert.deepEqual(s.steps.map(st => st.iterations[0].seed), [42, 42, 42]);

  comfy.prompts.length = 0;
  await collectSSE(`${base}/rerun/${s.id}`, { fromStep: 0, toStep: 0, overrides: { seed: 42 } });
  assert.deepEqual(graphSeeds(), [42]);
});

test('without a seed, or with -1, each run gets its own', async () => {
  await collectSSE(base, { prompt: 'x' });
  await collectSSE(base, { prompt: 'x', overrides: { seed: -1 } });
  assert.equal(new Set(graphSeeds()).size, 6);
});

test('a retry with the same prompt counts a set seed up', async () => {
  reviews = ['VERDICT: REJECT\nDIAGNOSIS: no', 'VERDICT: REJECT\nDIAGNOSIS: no'];
  const s = await session(await collectSSE(base, { prompt: 'x', overrides: { seed: 7 } }));
  assert.deepEqual(s.steps[0].iterations.map(it => it.seed), [7, 8, 9]);
});

test('an unusable seed is refused', async () => {
  for (const seed of ['abc', 1.5, -5]) {
    const res = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: 'x', overrides: { seed } }) });
    assert.equal(res.status, 400, String(seed));
  }
});

test('every iteration records its times, and a resume replays them', async () => {
  const events = await collectSSE(base, { prompt: 'x' });
  const s = await session(events);
  const [img, up, vid] = s.steps.map(st => st.iterations[0].timings);
  assert.ok(img.prompt && img.generate && img.review, JSON.stringify(img));
  assert.ok(up.generate && up.review && !up.prompt, JSON.stringify(up));
  assert.ok(vid.prompt && vid.generate && !vid.review, JSON.stringify(vid));
  for (const t of [img, up, vid]) assert.ok(t.total + 3 >= (t.prompt ?? 0) + (t.generate ?? 0) + (t.review ?? 0) + (t.switching ?? 0));
  assert.deepEqual(only(events, 'review')[0].timings, img);
  assert.deepEqual(only(events, 'video')[0].timings, vid);

  const again = await collectSSE(`${base}/rerun/${s.id}`, { fromStep: 2 });
  assert.deepEqual(only(again, 'history')[0].timings, img);
});

test('a review that only repeats its instructions is asked again', async () => {
  reviews = [REVIEW_FORMAT, `${REVIEW_FORMAT}\nAll good.\nVERDICT: ACCEPT\nDIAGNOSIS: matches`];
  const events = await collectSSE(base, { prompt: 'x' });
  const r = only(events, 'review')[0];
  assert.equal(r.verdict, 'ACCEPT');
  assert.equal(r.diagnosis, 'matches');
  assert.ok(!r.review.includes('exactly these two lines'));
  assert.equal(only(events, 'warning').length, 0);
});

test('a review that never answers rejects the image with a warning', async () => {
  reviews = [REVIEW_FORMAT, REVIEW_FORMAT];
  const events = await collectSSE(base, { prompt: 'x' });
  const r = only(events, 'review')[0];
  assert.equal(r.verdict, 'REJECT');
  assert.ok(!r.diagnosis.includes('one sentence'));
  assert.equal(only(events, 'warning').length, 1);
});

test('no LLM model is needed with prompt refinement and review off', async () => {
  const calls = llm.requests.length;
  configure({ llmModel: '', promptRefinement: false, reviewEnabled: false });
  const events = await collectSSE(base, { prompt: 'just this' });
  assert.ok(only(events, 'done')[0].accepted);
  assert.equal(llm.requests.length, calls);
  configure({ llmModel: '' });
  const res = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"prompt":"x"}' });
  assert.equal(res.status, 400);
});
