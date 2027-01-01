'use strict';

// Hands memory over between the LLM server and ComfyUI. Both keep their models loaded after a
// request, so on a shared GPU the second one runs out of VRAM or spills into RAM. Every LLM call
// goes through `withLlm` and every ComfyUI job through `withComfy`: work on one side waits for
// running work on the other, and a switch first unloads the side that was used last.
// Unloading is best effort: a failure becomes a warning, never a failed generation.

const { EventEmitter } = require('events');
const timing = require('./timing');

const events = new EventEmitter(); // 'warning' (message)

const LLM   = 'llm';
const COMFY = 'comfy';

const POLL_MS         = 250;
const REQUEST_MS      = 30_000;
const SETTLE_MS       = 15_000;
const PROBE_MS        = 3_000;
const SLOW_UNLOAD_MS  = 180_000; // Unsloth answers only once a large model is gone
const UNKNOWN_TTL_MS  = 5 * 60_000;
const COMFY_IDLE_BYTES = 512 * 1024 * 1024; // what ComfyUI may still hold once its models are gone

const sleep = ms => new Promise(r => setTimeout(r, ms));

function warn(message) {
  console.warn(`[handoff] ${message}`);
  events.emit('warning', message);
}

async function request(url, { method = 'GET', body, headers = {}, timeoutMs = REQUEST_MS } = {}) {
  const res = await fetch(url, {
    method,
    headers: { ...(body != null ? { 'Content-Type': 'application/json' } : {}), ...headers },
    ...(body != null ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}${reason(await res.text().catch(() => ''))}`);
  return res;
}

// The server's own explanation, when its error body has one.
function reason(text) {
  let data;
  try { data = JSON.parse(text); } catch { return ''; }
  const found = [data?.detail, data?.detail?.message, data?.detail?.error?.message, data?.error?.message, data?.error, data?.message]
    .find(v => typeof v === 'string' && v.trim());
  return found ? `: ${found.trim().slice(0, 300)}` : '';
}

// Polls until `done` returns true; false on timeout.
async function until(done, timeoutMs = SETTLE_MS) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    if (await done()) return true;
    if (Date.now() >= end) return false;
    await sleep(POLL_MS);
  }
}

// ── LLM side ───────────────────────────────────────────────────────────────

const serverRoot = cfg => (cfg.llmBaseUrl ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');
const auth       = cfg => (cfg.llmApiKey ? { Authorization: `Bearer ${cfg.llmApiKey}` } : {});

// A hosted API shares no memory with ComfyUI, so there is nothing to hand over.
function isLocalServer(url) {
  let host;
  try { host = new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase(); } catch { return false; }
  if (host.includes(':')) return host === '::1' || /^f[cde]/.test(host);
  if (/^\d+(\.\d+){3}$/.test(host)) {
    const [a, b] = host.split('.').map(Number);
    return a === 127 || a === 10 || a === 0 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127);
  }
  return !host.includes('.') || /\.(local|localhost|lan|home|internal|arpa)$/.test(host);
}

// The OpenAI API has no unload call; these servers each have their own. `unload` targets only the
// configured model, so other models on the same server stay up.
const SERVERS = [
  {
    name: 'llama-swap', probe: '/running', matches: d => Array.isArray(d?.running),
    unload: (root, cfg) => request(`${root}/api/models/unload/${encodeURIComponent(cfg.llmModel)}`, { method: 'POST', headers: auth(cfg) }),
  },
  {
    name: 'Ollama', probe: '/api/ps', matches: d => Array.isArray(d?.models),
    async unload(root, cfg) {
      await request(`${root}/api/generate`, { method: 'POST', body: { model: cfg.llmModel, keep_alive: 0 }, headers: auth(cfg) });
      const sameModel = m => [m.name, m.model].some(n => n === cfg.llmModel || n === `${cfg.llmModel}:latest`);
      const gone = await until(async () => !(await (await request(`${root}/api/ps`, { headers: auth(cfg) })).json()).models?.some(sameModel));
      if (!gone) throw new Error('the model is still loaded');
    },
  },
  {
    name: 'LM Studio', probe: '/api/v1/models', matches: d => Array.isArray(d?.models),
    async unload(root, cfg) {
      const { models } = await (await request(`${root}/api/v1/models`, { headers: auth(cfg) })).json();
      const instances  = models.find(m => m.key === cfg.llmModel)?.loaded_instances ?? [];
      for (const { id } of instances) {
        await request(`${root}/api/v1/models/unload`, { method: 'POST', body: { instance_id: id }, headers: auth(cfg) });
      }
    },
  },
  {
    // The probe is a route that "inference only" keys may call too; unloading needs a full-access key.
    name: 'Unsloth', probe: '/api/inference/loaded-models', matches: d => Array.isArray(d?.data),
    async unload(root, cfg) {
      const headers = auth(cfg);
      const get     = async path => (await request(root + path, { headers })).json();
      // Off by default, and then an unloaded model stays gone: the next LLM call would fail.
      const settings = await get('/api/settings/openai-auto-switch').catch(() => null);
      if (settings?.enabled === false) {
        throw new Error('turn on "Switch model by request" in Unsloth (Settings > API) so it can load the model again; until then it stays loaded');
      }
      const loaded = async () => (await get('/api/inference/loaded-models')).data.map(m => m.id).sort().join('\n');
      const before = await loaded();
      if (!before) return;
      const res = await request(`${root}/api/inference/unload`, {
        method: 'POST', body: { model_path: cfg.llmModel }, headers, timeoutMs: SLOW_UNLOAD_MS,
      });
      // A slow unload has already answered 200 when it fails, and a name that matches nothing is a 200 too.
      const late = (await res.json().catch(() => null))?._deferred_error;
      if (late) throw new Error(`HTTP ${late.status_code}${reason(JSON.stringify(late))}`);
      if (await loaded() === before) throw new Error(`Unsloth still has its model loaded; check that "${cfg.llmModel}" is the name it lists`);
    },
  },
];

const detected = new Map(); // server root → { server, at }

async function detectServer(cfg) {
  const root  = serverRoot(cfg);
  const known = detected.get(root);
  if (known && (known.server || Date.now() - known.at < UNKNOWN_TTL_MS)) return known.server;
  let server = null;
  for (const s of SERVERS) {
    try {
      if (s.matches(await (await request(root + s.probe, { headers: auth(cfg), timeoutMs: PROBE_MS })).json())) { server = s; break; }
    } catch { /* not this one */ }
  }
  detected.set(root, { server, at: Date.now() });
  if (!server) console.log(`[handoff] no known unload call on ${root}; set one in Settings to free its memory before ComfyUI jobs`);
  return server;
}

// The API key goes along only to the LLM server itself.
function customAuth(url, cfg) {
  try { return new URL(url).origin === new URL(cfg.llmBaseUrl).origin ? auth(cfg) : {}; } catch { return {}; }
}

async function unloadLlm(cfg) {
  const url = (cfg.llmUnloadUrl ?? '').trim();
  try {
    if (url) {
      const method = String(cfg.llmUnloadMethod ?? 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET';
      const fill   = s => s.replace(/\{model\}/g, cfg.llmModel ?? '');
      const body   = method === 'POST' ? fill((cfg.llmUnloadBody ?? '').trim()) || undefined : undefined;
      await request(fill(url), { method, body, headers: customAuth(fill(url), cfg) });
    } else {
      await (await detectServer(cfg))?.unload(serverRoot(cfg), cfg);
    }
  } catch (e) {
    warn(`Could not unload the LLM before the ComfyUI job: ${e.message}`);
  }
}

// ── ComfyUI side ───────────────────────────────────────────────────────────

// /free only sets a flag that ComfyUI handles between jobs, so wait for the memory to come back.
async function unloadComfy(cfg) {
  const base = (cfg.comfyuiUrl ?? '').replace(/\/+$/, '');
  try {
    await request(`${base}/free`, { method: 'POST', body: { unload_models: true, free_memory: true } });
    await sleep(POLL_MS);
    const freed = await until(async () => {
      const { devices = [] } = await (await request(`${base}/system_stats`)).json();
      return devices.every(d => (d.torch_vram_total ?? 0) - (d.torch_vram_free ?? 0) < COMFY_IDLE_BYTES);
    });
    if (!freed) throw new Error('it is still holding VRAM');
  } catch (e) {
    warn(`Could not unload ComfyUI's models before the LLM call: ${e.message}`);
  }
}

// ── Switching ──────────────────────────────────────────────────────────────

const enabled = cfg => cfg.llmUnloadEnabled !== false && (!!(cfg.llmUnloadUrl ?? '').trim() || isLocalServer(cfg.llmBaseUrl));

let active   = { side: null, count: 0 };
let lastUsed = null;
let waiting  = []; // [{ side, start }] in arrival order

function startWaiting() {
  while (waiting.length && (active.count === 0 || active.side === waiting[0].side)) {
    const { side, start } = waiting.shift();
    active = { side, count: active.count + 1 };
    start();
  }
}

function enter(side, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Stopped'));
    const onAbort = () => {
      waiting = waiting.filter(w => w !== entry);
      reject(new Error('Stopped'));
      startWaiting();
    };
    const entry = { side, start: () => { signal?.removeEventListener('abort', onAbort); resolve(); } };
    signal?.addEventListener('abort', onAbort, { once: true });
    waiting.push(entry);
    startWaiting();
  });
}

function leave() {
  active.count--;
  startWaiting();
}

let switching = Promise.resolve();

async function run(side, cfg, fn, signal) {
  if (!enabled(cfg)) { lastUsed = null; return timing.book(fn); }
  await timing.book(() => enter(side, signal), 'switching');
  try {
    // Calls that start together on one side share a single unload.
    switching = switching.then(async () => {
      const previous = lastUsed;
      lastUsed = side;
      if (side === COMFY && previous === LLM) await unloadLlm(cfg);
      // After a restart ComfyUI may still hold models from before.
      if (side === LLM && previous !== LLM) await unloadComfy(cfg);
    });
    await timing.book(() => switching, 'switching');
    if (signal?.aborted) throw new Error('Stopped');
    return await timing.book(fn);
  } finally {
    leave();
  }
}

const withLlm   = (cfg, fn, signal) => run(LLM, cfg, fn, signal);
const withComfy = (cfg, fn, signal) => run(COMFY, cfg, fn, signal);

module.exports = { withLlm, withComfy, isLocalServer, events };
