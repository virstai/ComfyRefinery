'use strict';

// Anima — 2B parameter anime/illustration model by CircleStone Labs.
// Split loading only: UNETLoader + CLIPLoader (Qwen-3) + VAELoader (Qwen-Image).
// er_sde is the recommended sampler (ComfyUI core).

const { applyLoraChain } = require('./lib/loraChain');
const { applyModelPatchControls } = require('./lib/controls');

const imagePath = ref => ref.subfolder ? `${ref.subfolder}/${ref.filename}` : ref.filename;

const defaults = {
  width:          1024,
  height:         1024,
  steps:          35,
  cfgScale:       5,
  sampler:        'er_sde',
  scheduler:      'simple',
  negativePrompt: '',
};

function build(params) {
  const p = { ...defaults, ...params };
  const seed = p.seed ?? Math.floor(Math.random() * 2 ** 32);

  const nodes = {
    "1": { class_type: "UNETLoader", inputs: { unet_name: p.unetName, weight_dtype: "default" } },
    "2": { class_type: "CLIPLoader", inputs: { clip_name: p.clipL, type: "qwen_image" } },
    "3": { class_type: "VAELoader",  inputs: { vae_name: p.vaeName } },
  };

  let modelRef = ["1", 0];
  let clipRef  = ["2", 0];

  ({ modelRef, clipRef } = applyLoraChain(nodes, modelRef, clipRef, p.loras));

  nodes["4"] = { class_type: "CLIPTextEncode", inputs: { text: p.positivePrompt, clip: clipRef } };
  nodes["5"] = { class_type: "CLIPTextEncode", inputs: { text: p.negativePrompt, clip: clipRef } };

  // ControlNets (nodes 700+): Anima-LLLite through ComfyUI core's nodes, and Anima Control Pose.
  modelRef = applyModelPatchControls(nodes, p, modelRef, "AnimaLLLiteApply", {}, ["3", 0]);

  // IP-Adapter (nodes 50–52, LuciferTC9527/ComfyUI-Anima_IP-Adapter). The apply node keeps
  // one set of image tokens per model, so a second apply would replace the first:
  // only the first reference is used.
  if (p.ipAdapterImages?.length && p.adapterModel) {
    nodes["50"] = { class_type: "AnimaIPAdapterLoader", inputs: { ip_adapter_name: p.adapterModel, auto_download: true } };
    nodes["51"] = { class_type: "LoadImage", inputs: { image: imagePath(p.ipAdapterImages[0]) } };
    // use_lora stays off: the pack installs its LoRA on the shared model and never removes it,
    // so every later render on that checkpoint would change until the model is unloaded.
    nodes["52"] = { class_type: "AnimaIPAdapterApply", inputs: {
      model: modelRef, ip_adapter: ["50", 0], ref_image: ["51", 0],
      strength: p.ipAdapterImages[0].weight ?? p.adapterWeight ?? 1.0, ref_image_size: 512, siglip_layer: -1,
      ip_cfg_scale: 4.0, ip_cfg_separate: false, gray_null: false, use_lora: false,
    }};
    modelRef = ["52", 0];
  }

  let latentRef;
  let denoise;
  if (p.initImage) {
    const imgPath = p.initImage.subfolder
      ? `${p.initImage.subfolder}/${p.initImage.filename}`
      : p.initImage.filename;
    nodes["10"] = { class_type: "LoadImage", inputs: { image: imgPath } };
    nodes["11"] = { class_type: "VAEEncode", inputs: { pixels: ["10", 0], vae: ["3", 0] } };
    latentRef = ["11", 0];
    denoise   = p.denoise ?? 0.6;
  } else {
    nodes["6"] = { class_type: "EmptyLatentImage", inputs: { width: p.width, height: p.height, batch_size: 1 } };
    latentRef = ["6", 0];
    denoise   = 1.0;
  }

  nodes["7"] = {
    class_type: "KSampler",
    inputs: {
      seed, steps: p.steps, cfg: p.cfgScale,
      sampler_name: p.sampler, scheduler: p.scheduler, denoise,
      model: modelRef, positive: ["4", 0], negative: ["5", 0], latent_image: latentRef,
    },
  };
  nodes["8"] = { class_type: "VAEDecode", inputs: { samples: ["7", 0], vae: ["3", 0] } };
  nodes["9"] = { class_type: "SaveImage", inputs: { filename_prefix: "iterator", images: ["8", 0] } };
  return nodes;
}

// Defaults that depend on the weights, matched on the model's file name (first match wins).
const variants = [
  { match: 'turbo', defaults: { steps: 10, cfgScale: 1 } },
];

module.exports = { build, defaults, variants };
