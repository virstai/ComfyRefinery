#!/usr/bin/env node
'use strict';

// Rename the layers of a CogVideoX 1.5 transformer from the published diffusers naming to the one
// ComfyUI core detects. Tensors are streamed unchanged; no Python or torch needed.
//
//   node scripts/convert-cogvideox.js <in.safetensors> <out.safetensors>
//
// The input must be a single file (Kijai's merged 1.5 files). CogVideoX 1.0 and 2B are refused:
// ComfyUI loads them, but the result is noise.

const fs = require('fs');
const { extract, readHeader } = require('./extract-safetensors');

const LAYERS = [
  [/^transformer_blocks\./,                  'blocks.'],
  [/\.attn1\.to_out\.0\./,                   '.attn_out.'],
  [/\.attn1\.to_([qkv])\./,                  '.$1.'],
  [/\.attn1\.norm_([qk])\./,                 '.norm_$1.'],
  [/\.ff\.net\.0\.proj\./,                   '.ff_proj.'],
  [/\.ff\.net\.2\./,                         '.ff_out.'],
  [/^(time|ofs)_embedding\.linear_([12])\./, '$1_embedding_linear_$2.'],
];

const rename = key => LAYERS.reduce((k, [from, to]) => k.replace(from, to), key);

// 1.5 patches across time as well, so its patch layer is linear (2 dimensions); in 1.0 and 2B it
// is a convolution (4 dimensions). ComfyUI tells them apart the same way.
function assertSupported(header) {
  const patch = header['patch_embed.proj.weight'];
  if (!patch) throw new Error('not a CogVideoX transformer in diffusers format (no patch_embed.proj.weight)');
  if (patch.shape.length !== 2) throw new Error('this is a CogVideoX 1.0 or 2B transformer; only CogVideoX 1.5 works on ComfyUI core');
}

function convert(inPath, outPath) {
  const fd = fs.openSync(inPath, 'r');
  try { assertSupported(readHeader(fd).header); } finally { fs.closeSync(fd); }
  return extract(inPath, outPath, { prefixes: [{ from: '', to: '' }], rename });
}

if (require.main === module) {
  const [inPath, outPath] = process.argv.slice(2);
  if (!inPath || !outPath) {
    console.error('usage: convert-cogvideox.js <in.safetensors> <out.safetensors>');
    process.exit(1);
  }
  try {
    const r = convert(inPath, outPath);
    console.log(`wrote ${outPath}: ${r.tensors} tensors, ${(r.bytes / 1e9).toFixed(2)} GB`);
  } catch (e) {
    console.error(`error: ${e.message}`);
    process.exit(1);
  }
}

module.exports = { rename, assertSupported, convert };
