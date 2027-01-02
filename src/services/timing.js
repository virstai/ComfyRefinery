'use strict';

// Measures where an iteration's time goes. `timer.measure(bucket, fn)` marks what the
// work inside `fn` is for; modelHandoff then books every LLM call and ComfyUI job on
// that bucket, and the time spent unloading or waiting for the other side on
// `switching`. Loading a model counts towards the call that needed it.

const { AsyncLocalStorage } = require('async_hooks');

const current = new AsyncLocalStorage(); // { ms, bucket }

function createTimer() {
  const ms    = {};
  const start = performance.now();
  return {
    measure: (bucket, fn) => current.run({ ms, bucket }, fn),
    // { prompt?, pose?, generate?, review?, switching?, total } in milliseconds
    result() {
      const out = {};
      for (const [k, v] of Object.entries(ms)) if (Math.round(v) > 0) out[k] = Math.round(v);
      return { ...out, total: Math.round(performance.now() - start) };
    },
  };
}

// Runs `fn` and books its duration on `bucket`, or on the bucket set by measure().
async function book(fn, bucket) {
  const ctx = current.getStore();
  if (!ctx) return fn();
  const key   = bucket ?? ctx.bucket;
  const start = performance.now();
  try { return await fn(); }
  finally { ctx.ms[key] = (ctx.ms[key] ?? 0) + performance.now() - start; }
}

module.exports = { createTimer, book };
