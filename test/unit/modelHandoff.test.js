'use strict';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http   = require('http');

const MODULE = require.resolve('../../src/services/modelHandoff');

let handoff, log, servers;

// Fresh module state (last side used, detected servers) for every test.
beforeEach(() => { delete require.cache[MODULE]; handoff = require(MODULE); log = []; servers = []; });
afterEach(() => Promise.all(servers.map(s => new Promise(r => { s.closeAllConnections(); s.close(r); }))));

// routes: { 'GET /path': body | (requestBody) => body }; anything else is a 404.
async function serve(name, routes) {
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => (raw += c));
    req.on('end', () => {
      const key = `${req.method} ${req.url}`;
      if (!(key in routes)) { res.writeHead(404); return res.end('{}'); }
      if (req.method === 'POST') log.push(`${name} ${req.url}${raw ? ` ${raw}` : ''}`);
      const r = typeof routes[key] === 'function' ? routes[key](raw, req) : routes[key];
      if (r?.httpStatus) res.writeHead(r.httpStatus);
      res.end(JSON.stringify(r?.httpStatus ? r.body : r));
    });
  });
  servers.push(server);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${server.address().port}`;
}

const FREE = 'comfy /free {"unload_models":true,"free_memory":true}';
const comfy = () => serve('comfy', { 'POST /free': {}, 'GET /system_stats': { devices: [] } });
const swap  = () => serve('llm', { 'GET /running': { running: [] }, 'POST /api/models/unload/my%3Amodel': {} });
const job   = name => async () => { log.push(name); return name; };

async function config(llmUrl, extra = {}) {
  return { llmBaseUrl: `${llmUrl}/v1`, llmModel: 'my:model', comfyuiUrl: await comfy(), ...extra };
}

test('unloads the other side on every switch, and only on a switch', async () => {
  const cfg = await config(await swap());
  await handoff.withLlm(cfg, job('prompt'));
  await handoff.withLlm(cfg, job('tools'));
  await handoff.withComfy(cfg, job('pose'));
  assert.equal(await handoff.withComfy(cfg, job('image')), 'image');
  await handoff.withLlm(cfg, job('review'));
  assert.deepEqual(log, [FREE, 'prompt', 'tools', 'llm /api/models/unload/my%3Amodel', 'pose', 'image', FREE, 'review']);
});

test('ComfyUI jobs leave the LLM server alone until the LLM has been used', async () => {
  const cfg = await config(await swap());
  await handoff.withComfy(cfg, job('image'));
  assert.deepEqual(log, ['image']);
});

test('off: nothing is unloaded and the sides may overlap', async () => {
  const cfg = await config(await swap(), { llmUnloadEnabled: false });
  await handoff.withLlm(cfg, () => handoff.withComfy(cfg, job('image')));
  assert.deepEqual(log, ['image']);
});

test('work waits for the other side to finish; work on the same side runs together', async () => {
  const cfg = await config(await swap());
  let finish;
  const first  = handoff.withLlm(cfg, () => new Promise(r => { finish = () => { log.push('llm 1 done'); r(); }; }));
  const second = handoff.withLlm(cfg, job('llm 2'));
  const image  = handoff.withComfy(cfg, job('image'));
  await second;
  assert.ok(!log.includes('image'));
  finish();
  await Promise.all([first, image]);
  assert.deepEqual(log, [FREE, 'llm 2', 'llm 1 done', 'llm /api/models/unload/my%3Amodel', 'image']);
});

test('a stopped run leaves the line, and a failed job lets the next one in', async () => {
  const cfg = await config(await swap());
  let finish;
  const busy  = handoff.withLlm(cfg, () => new Promise((_, reject) => { finish = () => reject(new Error('boom')); }));
  const ac    = new AbortController();
  const image = handoff.withComfy(cfg, job('image'), ac.signal);
  const other = handoff.withComfy(cfg, job('other'));
  while (!finish) await new Promise(r => setTimeout(r, 10));
  ac.abort();
  await assert.rejects(image, /Stopped/);
  finish();
  await assert.rejects(busy, /boom/);
  await other;
  assert.ok(!log.includes('image') && log.includes('other'));
});

test('Ollama: unloads with keep_alive 0 and waits until the model is gone', async () => {
  let polls = 0;
  const url = await serve('llm', {
    'GET /api/ps': () => ({ models: ++polls < 3 ? [{ name: 'my:model' }] : [] }),
    'POST /api/generate': {},
  });
  const cfg = await config(url);
  await handoff.withLlm(cfg, job('prompt'));
  await handoff.withComfy(cfg, job('image'));
  assert.deepEqual(log.slice(2), ['llm /api/generate {"model":"my:model","keep_alive":0}', 'image']);
  assert.equal(polls, 3);
});

test('LM Studio: unloads every loaded instance of the configured model', async () => {
  const url = await serve('llm', {
    'GET /api/v1/models': { models: [{ key: 'my:model', loaded_instances: [{ id: 'my:model' }, { id: 'my:model:2' }] }, { key: 'other', loaded_instances: [{ id: 'other' }] }] },
    'POST /api/v1/models/unload': {},
  });
  const cfg = await config(url);
  await handoff.withLlm(cfg, job('prompt'));
  await handoff.withComfy(cfg, job('image'));
  assert.deepEqual(log.slice(2), ['llm /api/v1/models/unload {"instance_id":"my:model"}', 'llm /api/v1/models/unload {"instance_id":"my:model:2"}', 'image']);
});

test('custom call replaces detection and fills in {model}', async () => {
  const url = await serve('llm', { 'POST /drop': {} });
  const cfg = await config(url, { llmUnloadUrl: `${url}/drop`, llmUnloadMethod: 'POST', llmUnloadBody: '{"id":"{model}"}' });
  await handoff.withLlm(cfg, job('prompt'));
  await handoff.withComfy(cfg, job('image'));
  assert.deepEqual(log.slice(2), ['llm /drop {"id":"my:model"}', 'image']);
});

// Unsloth: key-protected routes, a model that reloads on the next LLM call only if switching is on.
async function unsloth({ enabled = true, key = 'full', ids = ['my:model'], answer } = {}) {
  const state = { ids: [...ids] };
  const full  = fn => (raw, req) => req.headers.authorization === 'Bearer full' ? fn(raw, req)
    : { httpStatus: 403, body: { detail: 'This API key is inference only' } };
  const url = await serve('llm', {
    'GET /api/inference/loaded-models': () => ({ object: 'list', data: state.ids.map(id => ({ id, loaded: true })) }),
    'GET /api/settings/openai-auto-switch': full(() => ({ enabled })),
    'POST /api/inference/unload': full((raw, req) => {
      assert.equal(req.headers['content-type'], 'application/json');
      if (answer) return answer;
      state.ids = state.ids.filter(id => id !== JSON.parse(raw).model_path);
      return { status: 'unloaded' };
    }),
  });
  const warnings = [];
  handoff.events.on('warning', m => warnings.push(m));
  const cfg = await config(url, { llmApiKey: key });
  await handoff.withLlm(cfg, job('prompt'));
  await handoff.withComfy(cfg, job('image'));
  return { log: log.slice(2), warnings };
}
const UNLOAD = 'llm /api/inference/unload {"model_path":"my:model"}';

test('Unsloth: unloads the configured model with the API key', async () => {
  assert.deepEqual(await unsloth({ ids: ['my:model', 'other'] }), { log: [UNLOAD, 'image'], warnings: [] });
});

test('Unsloth: keeps the model when it could not be loaded again', async () => {
  const r = await unsloth({ enabled: false });
  assert.deepEqual(r.log, ['image']);
  assert.match(r.warnings[0], /Switch model by request/);
});

test('Unsloth: nothing loaded, nothing to unload', async () => {
  assert.deepEqual(await unsloth({ ids: [] }), { log: ['image'], warnings: [] });
});

for (const [name, opts, expected] of [
  ['an inference-only key', { key: 'limited' }, /HTTP 403: This API key is inference only/],
  ['a name that matches nothing', { ids: ['another'] }, /still has its model loaded.*my:model/],
  ['a refusal', { answer: { httpStatus: 409, body: { detail: { message: 'a chat is still running' } } } }, /HTTP 409: a chat is still running/],
  ['a failure after the 200', { answer: { _deferred_error: { status_code: 500, detail: 'did not stop' } } }, /HTTP 500: did not stop/],
]) {
  test(`Unsloth: warns about ${name} and carries on`, async () => {
    const r = await unsloth(opts);
    assert.deepEqual(r.log, [UNLOAD, 'image']);
    assert.equal(r.warnings.length, 1);
    assert.match(r.warnings[0], expected);
  });
}

test('custom call sends the API key to the LLM server only', async () => {
  const seen = [];
  const drop = { 'POST /drop': (raw, req) => { seen.push(req.headers.authorization); return {}; } };
  const [llm, elsewhere] = [await serve('llm', drop), await serve('other', drop)];
  for (const target of [llm, elsewhere]) {
    const cfg = await config(llm, { llmApiKey: 'k', llmUnloadUrl: `${target}/drop`, llmUnloadMethod: 'POST' });
    await handoff.withLlm(cfg, job('prompt'));
    await handoff.withComfy(cfg, job('image'));
  }
  assert.deepEqual(seen, ['Bearer k', undefined]);
});

test('a failed unload is a warning, an unknown server is not', async () => {
  const warnings = [];
  handoff.events.on('warning', m => warnings.push(m));
  const cfg = await config(await serve('llm', {}));
  await handoff.withLlm(cfg, job('prompt'));
  await handoff.withComfy(cfg, job('image'));
  assert.deepEqual(warnings, []);
  await handoff.withLlm({ ...cfg, comfyuiUrl: await serve('old', {}) }, job('review'));
  await handoff.withComfy({ ...cfg, llmUnloadUrl: `${cfg.comfyuiUrl}/nope` }, job('again'));
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /ComfyUI's models.*404/);
  assert.match(warnings[1], /unload the LLM.*404/);
  assert.ok(log.includes('review') && log.includes('again'));
});

test('hosted APIs are never asked to unload, local addresses are', () => {
  for (const u of ['http://localhost:1234/v1', 'http://127.0.0.1/v1', 'http://192.168.1.5/v1', 'http://10.0.0.2/v1', 'http://172.20.0.3/v1', 'http://ollama:11434/v1', 'http://host.docker.internal:1/v1', 'http://[::1]:1/v1']) {
    assert.equal(handoff.isLocalServer(u), true, u);
  }
  for (const u of ['https://api.openai.com/v1', 'https://openrouter.ai/api/v1', 'http://172.40.0.1/v1', 'http://8.8.8.8/v1', '', undefined]) {
    assert.equal(handoff.isLocalServer(u), false, String(u));
  }
});
