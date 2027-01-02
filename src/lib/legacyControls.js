'use strict';

// Converts configs from before ControlNets and adapters were components of their own.
// Then the model held the weights (pose, tile, structural, adapter) and a step switched them
// on with `controlNet`, or with a 'tile' / 'structural' image mode.

const { describeControlNet, describeAdapter, entryFor, folderFor } = require('./controlNets');
const { pictureSource } = require('./picture');

const MODEL_FIELDS = ['controlNetModel', 'tileControlNetModel', 'structuralControlNetModel', 'structuralControlNetPreprocessor', 'adapterModel', 'adapterWeight'];
const OLD_MODES    = ['tile', 'structural'];
const KIND_OF      = { lineart_realistic: 'lineart', lineart_anime: 'lineart', none: null };

const isDepth   = p => p === 'depth' || p === 'depth_anything';
const oldStep   = s => s.type === 'generate' && (!!s.controlNet || OLD_MODES.includes(s.chainStrategy?.mode));
const isLegacy  = cfg => Object.values(cfg.models ?? {}).some(m => MODEL_FIELDS.some(f => f in m))
  || Object.values(cfg.workflows ?? {}).some(w => (w.steps ?? []).some(oldStep));

function convertConfig(cfg, archMeta) {
  if (!isLegacy(cfg)) return cfg;
  const known    = Object.values(cfg.controlNets ?? {});
  const controlNets = { ...(cfg.controlNets ?? {}) };
  const adapters    = { ...(cfg.adapters ?? {}) };
  const models      = {};

  const register = (filename, arch, role, preprocessor) => {
    if (controlNets[filename]) return;
    const entry = describeControlNet(filename, { architecture: arch });
    entry.kind ??= role === 'structural' ? (preprocessor in KIND_OF ? KIND_OF[preprocessor] : preprocessor ?? 'depth') : role;
    // 'depth' was the only depth choice; keep the better one for the file when there is one.
    if (role === 'structural' && !(isDepth(preprocessor ?? 'depth') && isDepth(entry.preprocessor))) entry.preprocessor = preprocessor ?? 'depth';
    entry.preprocessor ??= role === 'pose' ? 'pose' : 'none';
    controlNets[filename] = entry;
  };

  for (const [id, m] of Object.entries(cfg.models ?? {})) {
    const arch = m.architecture;
    if (m.controlNetModel)           register(m.controlNetModel, arch, 'pose');
    if (m.tileControlNetModel)       register(m.tileControlNetModel, arch, 'tile');
    if (m.structuralControlNetModel) register(m.structuralControlNetModel, arch, 'structural', m.structuralControlNetPreprocessor);
    if (m.adapterModel && !adapters[m.adapterModel]) {
      adapters[m.adapterModel] = { ...describeAdapter(m.adapterModel, { architecture: arch }), weight: m.adapterWeight ?? null,
        ...(arch === 'flux' ? { clipVisionModel: m.clipVisionModel ?? null } : {}) };
    }
    const next = { ...m };
    for (const f of MODEL_FIELDS) delete next[f];
    // Only an adapter used it here; HunyuanVideo keeps its own.
    if (archMeta[arch]?.adapterFile) delete next.clipVisionModel;
    models[id] = next;
  }

  const workflows = Object.fromEntries(Object.entries(cfg.workflows ?? {}).map(([id, w]) => [id, {
    ...w, steps: (w.steps ?? []).map((s, i) => convertStep(s, i, cfg.models?.[s.modelId], { archMeta, controlNets, adapters, known, register })),
  }]));
  return { ...cfg, models, workflows, controlNets, adapters };
}

function convertStep(step, index, model, { archMeta, controlNets, adapters, known, register }) {
  if (step.type !== 'generate') return step;
  const arch  = model?.architecture;
  const meta  = archMeta[arch];
  const later = index > 0;
  const out   = { ...step };

  const usesAdapter = (later && step.chainStrategy?.mode === 'adapter') || step.referenceStrategy?.diffusion?.mode === 'adapter';
  if (usesAdapter && !step.adapter && meta?.adapterFile) {
    const file = model.adapterModel ?? Object.values(adapters).find(a => a.architecture === arch)?.filename;
    if (file) {
      const own = model.adapterWeight;
      out.adapter = { model: file, ...(own != null && own !== adapters[file]?.weight ? { weight: own } : {}) };
    }
  }
  if (!oldStep(step)) return out;

  const { controlNet: cn = {}, chainStrategy: chain } = step;
  delete out.controlNet;
  const controls = [...(step.controls ?? [])];
  const supported = !!meta?.capabilities?.controlNet;

  // A workflow in the old shape can still come in through the API after the conversion;
  // its model no longer names the weights, so take a known file of that kind.
  const weights = role => {
    const own = { pose: model?.controlNetModel ?? cn.controlNetModel, tile: chain?.tileModel || cn.tile?.model || model?.tileControlNetModel,
      structural: chain?.structuralModel || model?.structuralControlNetModel }[role];
    if (own) { register(own, arch, role, model?.structuralControlNetPreprocessor ?? chain?.preprocessor); return own; }
    return known.find(e => e.architecture === arch && (role === 'structural' ? !['tile', 'inpaint', 'pose'].includes(e.kind) : e.kind === role))?.filename ?? null;
  };
  const add = (role, control) => {
    const file = weights(role);
    if (!file && role !== 'pose') return false; // the picture was ignored without weights
    const entry = file ? entryFor({ controlNets }, file, arch) : null;
    const pre   = role === 'structural' ? model?.structuralControlNetPreprocessor ?? chain?.preprocessor ?? entry.preprocessor : null;
    controls.push({ model: file ?? '', ...control, ...(pre && pre !== entry.preprocessor && !(isDepth(pre) && isDepth(entry.preprocessor)) ? { preprocessor: pre } : {}) });
    return true;
  };
  const structuralEnd = folderFor(arch) === 'controlnet' ? 0.65 : 1;

  const mode = later ? chain?.mode : null;
  if (mode === 'structural') {
    out.chainStrategy = { mode: 'txt2img' };
    if (supported) add('structural', { picture: pictureSource({ ...step, chainStrategy: { mode: 'init-image' } }, meta) === 'reference' ? 'upload' : 'previous', strength: chain.strength ?? 0.9, endPercent: chain.endPercent ?? structuralEnd });
  } else if (cn.structural?.enabled && supported) {
    add('structural', { picture: 'upload', strength: cn.structural.strength ?? 0.9, endPercent: cn.structural.endPercent ?? structuralEnd });
  }

  // Tile always drew from its picture as well (img2img).
  const tiles = ['sd15', 'sdxl'].includes(arch);
  if (mode === 'tile') {
    const on = tiles && add('tile', { picture: 'start', strength: chain.tileStrength ?? 0.5, endPercent: 0.85 });
    out.chainStrategy = on ? { mode: 'init-image', denoise: chain.denoise ?? 0.65 } : { mode: 'txt2img' };
  } else if (cn.tile?.enabled && tiles && mode !== 'init-image') {
    if (add('tile', { picture: 'start', strength: cn.tile.strength ?? 0.5, endPercent: 0.85 })) {
      out.referenceStrategy = { ...step.referenceStrategy, diffusion: { mode: 'init-image', denoise: cn.tile.denoise ?? 0.65 } };
    }
  }
  if (out.chainStrategy?.mode === 'txt2img') delete out.pictureSource;

  if (cn.poseMode && cn.poseMode !== 'off') add('pose', { picture: 'draft', when: cn.poseMode, strength: cn.strength ?? 1.0, endPercent: 1 });
  if (controls.length) out.controls = controls;
  return out;
}

module.exports = { convertConfig, isLegacy };
