'use strict';

const { applyModelOnlyLoraChain } = require('./lib/loraChain');

// MOSS-Image (OpenMOSS): 5B single-stream DiT, Qwen3.5-9B text encoder, FLUX.2 small VAE.
// Native ComfyUI graph (core ≥ 0.42; the edit encoder ships with 0.43): UNETLoader +
// CLIPLoader(type "moss_image") + VAELoader → KSampler on an EmptyFlux2LatentImage.
// Defaults follow the official ComfyUI template for the SFT checkpoint (25 steps, CFG 2.5,
// er_sde/simple); OpenMOSS's own reference settings are 50 steps, CFG 3, euler. Shift (5.0)
// is baked into ComfyUI's model detection, so no ModelSampling node unless `shift` is set.

const DEFAULT_NEGATIVE = 'nsfw, worst quality, bad anatomy, watermark, jpeg artifact';

const defaults = {
  width:          1024,
  height:         1024,
  steps:          25,
  cfgScale:       2.5,
  sampler:        'er_sde',
  scheduler:      'simple',
  negativePrompt: DEFAULT_NEGATIVE,
  // Skip-layer guidance on the negative branch: the official layer is 22, applied over the
  // first half of the schedule in the ComfyUI template. Off looks more "realistic" but can
  // collapse detail; it can over-saturate anime styles.
  slg:            true,
  slgLayers:      '22',
  slgEndPercent:  0.5,
};

// Edit-LoRA conditioning layouts accepted by TextEncodeMOSSImageEdit.
const EDIT_FORMATS = ['Moss-Image-Edit', 'ai-toolkit', 'ai-toolkit (kv_cache off)'];

function imagePath(ref) {
  return ref.subfolder ? `${ref.subfolder}/${ref.filename}` : ref.filename;
}

function build(params) {
  const p    = { ...defaults, ...params };
  const seed = p.seed ?? Math.floor(Math.random() * 2 ** 32);
  const refs = Array.isArray(p.referenceImages) ? p.referenceImages.filter(Boolean) : [];

  if (refs.length && !p.editLoraName) {
    throw new Error('MOSS-Image reference images need the edit LoRA: set "Edit LoRA" on the model (moss_image_edit_lora_rank_64_bf16.safetensors), or switch the step\'s image input mode to txt2img / init-image.');
  }
  if (refs.length && p.editFormat && !EDIT_FORMATS.includes(p.editFormat)) {
    throw new Error(`MOSS-Image editFormat must be one of ${EDIT_FORMATS.join(', ')}`);
  }

  const nodes = {
    "1": { class_type: "UNETLoader", inputs: { unet_name: p.unetName, weight_dtype: "default" } },
    "2": { class_type: "CLIPLoader", inputs: { clip_name: p.clipName, type: "moss_image" } },
    "3": { class_type: "VAELoader",  inputs: { vae_name: p.vaeName } },
  };

  // LoRAs are DiT-only (the text encoder is frozen for MOSS-Image training).
  let modelRef = ["1", 0];
  const clipRef = ["2", 0];
  modelRef = applyModelOnlyLoraChain(nodes, modelRef, p.loras);

  // The edit LoRA is part of the reference conditioning, chained after the user's LoRAs.
  if (refs.length) {
    nodes["11"] = { class_type: "LoraLoaderModelOnly", inputs: {
      lora_name: p.editLoraName, strength_model: p.editLoraWeight ?? 1.0, model: modelRef,
    }};
    modelRef = ["11", 0];
  }

  if (p.shift != null) {
    nodes["12"] = { class_type: "ModelSamplingAuraFlow", inputs: { model: modelRef, shift: p.shift } };
    modelRef = ["12", 0];
  }

  if (p.slg !== false && p.slg !== 'off') {
    nodes["4"] = { class_type: "SkipLayerGuidanceDiTSimple", inputs: {
      model: modelRef, double_layers: "", single_layers: String(p.slgLayers ?? '22'),
      start_percent: 0, end_percent: p.slgEndPercent ?? 0.5,
    }};
    modelRef = ["4", 0];
  }

  const negativeText = p.negativePrompt ?? DEFAULT_NEGATIVE;

  if (refs.length) {
    // References enter the diffusion model at the size they arrive with, so each is fitted to
    // the output's pixel budget on the /16 grid; the generated frame uses the step's size.
    const megapixels = Math.round((p.width * p.height) / 1e6 * 100) / 100 || 1;
    const images = {};
    refs.forEach((ref, i) => {
      const load  = String(40 + i * 2);
      const scale = String(41 + i * 2);
      nodes[load]  = { class_type: "LoadImage", inputs: { image: imagePath(ref) } };
      nodes[scale] = { class_type: "ImageScaleToTotalPixels", inputs: {
        image: [load, 0], upscale_method: "lanczos", megapixels, resolution_steps: 16,
      }};
      images[`images.image_${i}`] = [scale, 0];
    });
    const editFormat = p.editFormat ?? EDIT_FORMATS[0];
    // Both branches see the same references: the negative describes what to avoid, not what to drop.
    nodes["5"] = { class_type: "TextEncodeMOSSImageEdit", inputs: {
      clip: clipRef, prompt: p.positivePrompt, edit_format: editFormat, image_strength: 1.0, vae: ["3", 0], ...images,
    }};
    nodes["6"] = { class_type: "TextEncodeMOSSImageEdit", inputs: {
      clip: clipRef, prompt: negativeText, edit_format: editFormat, image_strength: 1.0, vae: ["3", 0], ...images,
    }};
  } else {
    nodes["5"] = { class_type: "CLIPTextEncode", inputs: { text: p.positivePrompt, clip: clipRef } };
    nodes["6"] = { class_type: "CLIPTextEncode", inputs: { text: negativeText,     clip: clipRef } };
  }

  let latentRef;
  let denoise;
  if (p.initImage) {
    nodes["16"] = { class_type: "LoadImage", inputs: { image: imagePath(p.initImage) } };
    nodes["17"] = { class_type: "VAEEncode",  inputs: { pixels: ["16", 0], vae: ["3", 0] } };
    latentRef = ["17", 0];
    denoise   = p.denoise ?? 0.6;
  } else {
    nodes["7"] = { class_type: "EmptyFlux2LatentImage", inputs: { width: p.width, height: p.height, batch_size: 1 } };
    latentRef = ["7", 0];
    denoise   = 1.0;
  }

  nodes["8"]  = { class_type: "KSampler", inputs: {
    seed, steps: p.steps, cfg: p.cfgScale,
    sampler_name: p.sampler, scheduler: p.scheduler, denoise,
    model: modelRef, positive: ["5", 0], negative: ["6", 0], latent_image: latentRef,
  }};
  nodes["9"]  = { class_type: "VAEDecode", inputs: { samples: ["8", 0], vae: ["3", 0] } };
  nodes["10"] = { class_type: "SaveImage",  inputs: { filename_prefix: "iterator", images: ["9", 0] } };

  return nodes;
}

// Defaults that depend on the weights, matched on the model's file name (first match wins).
const variants = [
  { match: 'moss_image_base', defaults: { steps: 50, cfgScale: 3, sampler: 'euler' } },
];

module.exports = { build, defaults, variants, DEFAULT_NEGATIVE, EDIT_FORMATS };
