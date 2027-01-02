'use strict';

// Registries of ControlNets and reference adapters. Scanning adds the files ComfyUI has,
// described from their name and metadata, and drops the ones that are gone. What the user
// edited (autoDetected: false) is kept.

const config  = require('./config');
const comfyui = require('./comfyui');
const { KINDS, isControlLora, describeControlNet, describeAdapter, controlNetNote, controlNetTag } = require('../lib/controlNets');
const { PACKS } = require('./nodeRequirements');
const { PREPROCESSORS } = require('../workflows/lib/preprocessors');

const list = (node, input) => comfyui.fetchInputList(node, input).catch(() => null); // null: ComfyUI could not say

const TYPES = {
  controlNets: {
    // A file in both folders counts where the model-patch nodes find it.
    folders:  [['model_patches', 'ModelPatchLoader', 'name'], ['controlnet', 'ControlNetLoader', 'control_net_name'], ['loras', 'LoraLoader', 'lora_name']],
    describe: describeControlNet,
    fields:   ['label', 'architecture', 'kind', 'madeFor', 'preprocessor', 'blackOnWhite', 'strength', 'endPercent'],
    note:     controlNetNote,
    tag:      controlNetTag,
  },
  adapters: {
    folders:  [['ipadapter', 'IPAdapterModelLoader', 'ipadapter_file'], ['style_models', 'StyleModelLoader', 'style_model_name']],
    describe: describeAdapter,
    fields:   ['label', 'architecture', 'clipVisionModel', 'weight'],
    note:     () => null,
    tag:      () => null,
  },
};

function get(type) {
  const { note, tag } = TYPES[type];
  return Object.fromEntries(Object.entries(config.load()[type] ?? {}).map(([k, e]) => [k, { ...e, note: note(e), tag: tag(e) }]));
}

// Nodes that listed files need and ComfyUI does not have: [{ folder, node, url }].
async function missingNodes() {
  const uses = Object.values(config.load().controlNets ?? {}).some(e => e.folder === 'loras');
  if (!uses || await comfyui.nodeState('AnimaControlApply') !== false) return [];
  return [{ folder: 'loras', node: 'AnimaControlApply', url: PACKS.find(p => p.id === 'anima_control_pose').url }];
}

async function scanType(type) {
  const { folders, describe } = TYPES[type];
  const [clipVisionModels, ...lists] = await Promise.all([
    type === 'adapters' ? list('CLIPVisionLoader', 'clip_name') : null,
    ...folders.map(([, node, input]) => list(node, input)),
  ]);
  const found = new Map(); // filename → folder
  folders.forEach(([folder], i) => (lists[i] ?? []).forEach(f => {
    if (!found.has(f) && (folder !== 'loras' || isControlLora(f))) found.set(f, folder);
  }));

  const before = config.load()[type] ?? {};
  const fresh  = {};
  for (const [filename, folder] of found) {
    if (before[filename]) continue;
    fresh[filename] = describe(filename, { folder, metadata: await comfyui.getMetadata(folder, filename), clipVisionModels: clipVisionModels ?? [] });
  }
  // An empty list next to known files means ComfyUI answered oddly, not that they are gone.
  const sure = new Set(folders.filter((_, i) => lists[i]?.length).map(([folder]) => folder));
  const registry = { ...(config.load()[type] ?? {}), ...fresh };
  let changed = Object.keys(fresh).length > 0;
  // Entries from before Depth Anything V2 was offered all had MiDaS. Ones the user edited stay.
  for (const [name, e] of Object.entries(registry)) {
    if (type !== 'controlNets' || !e.autoDetected || e.preprocessor !== 'depth') continue;
    const { preprocessor } = describe(name, { folder: e.folder, architecture: e.architecture });
    if (preprocessor === 'depth_anything') { registry[name] = { ...e, preprocessor }; changed = true; }
  }
  for (const [name, e] of Object.entries(registry)) {
    if (!found.has(name)) {
      if (sure.has(e.folder)) { delete registry[name]; changed = true; }
    } else if (e.folder !== found.get(name)) {
      registry[name] = { ...e, folder: found.get(name) }; changed = true;
    }
  }
  if (changed) config.save({ [type]: registry });
}

async function scan() {
  await scanType('controlNets');
  await scanType('adapters');
}

function update(type, filename, data) {
  const t = TYPES[type];
  if (!t) throw new Error(`Unknown component type "${type}"`);
  const registry = config.load()[type] ?? {};
  const entry    = registry[filename];
  if (!entry) throw new Error(`"${filename}" is not in the list. Rescan first.`);
  const next = { ...entry, autoDetected: false };
  for (const f of t.fields) if (data[f] !== undefined) next[f] = data[f] === '' ? null : data[f];
  if (next.kind         != null && !KINDS[next.kind])                         throw new Error(`Unknown kind "${next.kind}"`);
  if (next.preprocessor != null && !PREPROCESSORS.includes(next.preprocessor)) throw new Error(`Unknown preprocessor "${next.preprocessor}"`);
  for (const [f, max] of [['strength', 2], ['endPercent', 1], ['weight', 2]]) {
    if (next[f] == null) continue;
    next[f] = Number(next[f]);
    if (!(next[f] >= 0 && next[f] <= max)) throw new Error(`${f} must be between 0 and ${max}`);
  }
  config.save({ [type]: { ...registry, [filename]: next } });
  return { ...next, note: t.note(next), tag: t.tag(next) };
}

module.exports = { get, missingNodes, scan, update };
