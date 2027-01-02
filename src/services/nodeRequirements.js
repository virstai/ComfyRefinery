'use strict';

// What ComfyRefinery needs from ComfyUI, and whether it's there.
//
// Two sources of truth, combined at request time:
//  - the arch builders themselves: each arch is built once with a dummy config
//    and every node class it emits is checked against ComfyUI's node index, so
//    "available" means "this ComfyUI can run this arch's graph", not a hand-kept list;
//  - PACKS below: the custom node packs that optional features (adapter modes,
//    ControlNet, device placement) pull in, with the nodes
//    they must provide and a link. `probe` builds the feature's graph so its
//    nodes' inputs are checked too, not just their names.

const { buildWorkflow, archMeta } = require('../workflows');

const PROBE_IMAGE = { filename: 'x.png', subfolder: '' };

const PACKS = [
  {
    id: 'controlnet_aux', label: 'comfyui_controlnet_aux', url: 'https://github.com/Fannovel16/comfyui_controlnet_aux',
    nodes: ['DWPreprocessor', 'DepthAnythingV2Preprocessor', 'MiDaS-DepthMapPreprocessor', 'HEDPreprocessor', 'LineArtPreprocessor', 'AnimeLineArtPreprocessor', 'CannyEdgePreprocessor', 'ScribblePreprocessor'],
    features: [
      { archs: ['sd15', 'sdxl', 'anima', 'zimage'], feature: 'ControlNet pose drafts (DWPose skeleton extraction)' },
      { archs: ['sd15', 'sdxl', 'anima', 'zimage'], feature: 'Turning photos and drawings into ControlNet maps (pose / depth / soft edge / line art / scribble / canny)' },
    ],
  },
  {
    id: 'anima_lllite', label: 'Anima LLLite (ComfyUI core ≥ 0.29)', url: 'https://github.com/Comfy-Org/ComfyUI',
    nodes: ['ModelPatchLoader', 'AnimaLLLiteApply'],
    probe: { arch: 'anima', params: { controls: [{ image: PROBE_IMAGE, model: 'x.safetensors' }] } },
    features: [{ archs: ['anima'], feature: 'ControlNet (LLLite files in models/model_patches/)' }],
  },
  {
    id: 'anima_control_pose', label: 'Anima Control Apply (from Anima-Control-Pose)', url: 'https://huggingface.co/Claquasse/Anima-Control-Pose/tree/main/comfyui',
    nodes: ['AnimaControlApply'],
    probe: { arch: 'anima', params: { controls: [{ image: PROBE_IMAGE, model: 'x.safetensors', controlLora: true }] } },
    features: [{ archs: ['anima'], feature: 'Pose ControlNet "Anima Control Pose" (file in models/loras/)' }],
  },
  {
    id: 'zimage_control', label: 'Z-Image Fun ControlNet (ComfyUI core)', url: 'https://github.com/Comfy-Org/ComfyUI',
    nodes: ['ModelPatchLoader', 'QwenImageDiffsynthControlnet'],
    probe: { arch: 'zimage', params: { controls: [{ image: PROBE_IMAGE, model: 'x.safetensors' }] } },
    features: [{ archs: ['zimage'], feature: 'ControlNet (union file in models/model_patches/)' }],
  },
  {
    id: 'anima_ipadapter', label: 'ComfyUI-Anima_IP-Adapter', url: 'https://github.com/LuciferTC9527/ComfyUI-Anima_IP-Adapter',
    nodes: ['AnimaIPAdapterLoader', 'AnimaIPAdapterApply'],
    probe: { arch: 'anima', params: { adapterModel: 'x.safetensors', ipAdapterImages: [PROBE_IMAGE] } },
    features: [{ archs: ['anima'], feature: 'Adapter reference mode (IP-Adapter)' }],
  },
  {
    id: 'ipadapter_plus', label: 'ComfyUI_IPAdapter_plus', url: 'https://github.com/cubiq/ComfyUI_IPAdapter_plus',
    nodes: ['IPAdapterUnifiedLoader', 'IPAdapterModelLoader', 'IPAdapter'],
    features: [{ archs: ['sd15', 'sdxl'], feature: 'Adapter reference / chain mode (IP-Adapter)' }],
  },
  {
    id: 'multigpu', label: 'ComfyUI-MultiGPU', url: 'https://github.com/pollockjj/ComfyUI-MultiGPU',
    nodes: ['UNETLoaderMultiGPU', 'CLIPLoaderMultiGPU', 'DualCLIPLoaderMultiGPU', 'VAELoaderMultiGPU', 'CheckpointLoaderSimpleMultiGPU', 'CLIPVisionLoaderMultiGPU', 'ControlNetLoaderMultiGPU'],
    features: [{ archs: ['*'], feature: 'Device placement — load text encoder / VAEs on another GPU or CPU (model settings)' }],
  },
];

// Minimum ComfyUI core version an arch's native nodes shipped in (when known).
const CORE_MIN_VERSION = { minimaxh3: '0.30.0', mossimage: '0.42.0' };

// Dummy config that makes every builder produce its base graph.
const DUMMY_MODEL = {
  checkpoint: 'x.safetensors', unetName: 'x.safetensors', unetName2: 'x.safetensors', clipL: 'x.safetensors', t5xxl: 'x.safetensors',
  clipName: 'x.safetensors', vaeName: 'x.safetensors', vae: 'x.safetensors', clip: 'x.safetensors',
};

function probeGraph(arch, params = {}) {
  try {
    return buildWorkflow({ ...DUMMY_MODEL, id: 'probe', architecture: arch }, { positivePrompt: 'probe', ...params }).workflow;
  } catch (e) {
    return null; // builder needs more than the dummy provides — report as unknown
  }
}

const graphNodes = graph => [...new Set(Object.values(graph).map(n => n.class_type))].sort();

// Every node class an arch's base graph emits (text-to-image / text-to-video).
function archBaseNodes(arch) {
  const graph = probeGraph(arch);
  return graph && graphNodes(graph);
}

// Installed nodes whose required inputs the graph doesn't supply, as "Node.input".
// Catches a node that was renamed, replaced or changed under the same class name,
// which ComfyUI would only reject once a job is queued.
function inputMismatches(graph, requiredInputs) {
  const out = new Set();
  for (const { class_type, inputs } of Object.values(graph ?? {})) {
    const given = Object.keys(inputs);
    for (const name of requiredInputs[class_type] ?? []) {
      // dynamic inputs are submitted as "name.sub"
      if (!given.some(k => k === name || k.startsWith(`${name}.`))) out.add(`${class_type}.${name}`);
    }
  }
  return [...out];
}

function compareVersions(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

// nodeIndex: { className: pythonModule } from ComfyUI's /object_info.
// requiredInputs: { className: [input names] } from the same endpoint.
// coreVersion: system_stats.system.comfyui_version.
function inspect({ nodeIndex = {}, requiredInputs = {}, coreVersion = null } = {}) {
  const has = n => Object.prototype.hasOwnProperty.call(nodeIndex, n);

  const packs = PACKS.map(p => {
    const missingNodes    = (p.nodes ?? []).filter(n => !has(n));
    const badInputs = p.probe
      ? inputMismatches(probeGraph(p.probe.arch, p.probe.params), requiredInputs).filter(x => p.nodes.includes(x.split('.')[0]))
      : [];
    const installed = missingNodes.length === 0 && badInputs.length === 0;
    // Where the pack's nodes actually come from, per ComfyUI (a fork or a core
    // backport may satisfy the same nodes under another module name).
    const modules = [...new Set((p.nodes ?? []).filter(has).map(n => nodeIndex[n]))];
    return { id: p.id, label: p.label, url: p.url, nodes: p.nodes ?? [], installed, missingNodes, badInputs, modules, features: p.features };
  });

  const archs = Object.keys(archMeta).map(arch => {
    const graph = probeGraph(arch);
    const nodes = graph && graphNodes(graph);
    const badInputs = inputMismatches(graph, requiredInputs);
    const missingNodes = nodes ? nodes.filter(n => !has(n)) : [];
    const packsUsed = packs.filter(p => (p.nodes ?? []).some(n => nodes?.includes(n)));
    const minVersion = CORE_MIN_VERSION[arch] ?? null;
    const coreOk = !minVersion || !coreVersion || compareVersions(coreVersion, minVersion) >= 0;
    const optional = packs.filter(p => p.features.some(f => f.archs.includes(arch) || f.archs.includes('*')) && !packsUsed.includes(p))
      .map(p => ({ id: p.id, label: p.label, installed: p.installed, features: p.features.filter(f => f.archs.includes(arch) || f.archs.includes('*')).map(f => f.feature) }));
    return {
      arch, label: archMeta[arch].label ?? arch, videoArch: !!archMeta[arch].videoArch,
      available: nodes !== null && missingNodes.length === 0 && badInputs.length === 0 && coreOk,
      nodes, missingNodes, badInputs, minVersion, coreOk,
      requiredPacks: packsUsed.map(p => ({ id: p.id, label: p.label, installed: p.installed })),
      optionalPacks: optional,
    };
  });

  // Every custom node pack ComfyUI loaded, from the node index — installed
  // packs we don't know about are listed too (name = python module folder).
  const installedPacks = {};
  for (const [node, mod] of Object.entries(nodeIndex)) {
    if (!String(mod).startsWith('custom_nodes.')) continue;
    const name = String(mod).slice('custom_nodes.'.length).split('.')[0];
    (installedPacks[name] ??= { name, nodeCount: 0, known: packs.find(p => p.modules.some(m => String(m).startsWith(`custom_nodes.${name}`)))?.id ?? null }).nodeCount++;
  }
  return { packs, archs, installedPacks: Object.values(installedPacks).sort((a, b) => a.name.localeCompare(b.name)) };
}

module.exports = { PACKS, CORE_MIN_VERSION, inspect, archBaseNodes, compareVersions };
