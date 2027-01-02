'use strict';

const { applyModelOnlyLoraChain } = require('./lib/loraChain');

const defaults = {
  width:          1024,
  height:         1024,
  steps:          8,
  cfgScale:       1.0,
  sampler:        'euler',
  scheduler:      'simple',
  negativePrompt: '',
};

// TextEncodeQwenImageEditPlus has three image inputs; further references are left out.
const MAX_REFERENCES = 3;

const imagePath = ref => ref.subfolder ? `${ref.subfolder}/${ref.filename}` : ref.filename;

function build(params) {
  const p    = { ...defaults, ...params };
  const seed = p.seed ?? Math.floor(Math.random() * 2 ** 32);
  const refs = (p.referenceImages ?? []).filter(Boolean).slice(0, MAX_REFERENCES);

  if (refs.length && !p.editLoraName) {
    throw new Error('Krea 2 reference images need the style reference LoRA: set "Style reference LoRA" on the model (krea2_style_reference.safetensors), or switch the step\'s image input mode to txt2img / init-image.');
  }

  const nodes = {
    "1": { class_type: "UNETLoader", inputs: { unet_name: p.unetName, weight_dtype: "default" } },
    "2": { class_type: "CLIPLoader", inputs: { clip_name: p.clipName, type: "krea2" } },
    "3": { class_type: "VAELoader",  inputs: { vae_name: p.vaeName } },
  };

  // LoRAs are trained on the DiT only — LoraLoaderModelOnly, CLIP path untouched.
  const clipRef = ["2", 0];
  let modelRef  = applyModelOnlyLoraChain(nodes, ["1", 0], p.loras);

  let latentRef;
  let denoise;
  if (p.initImage) {
    nodes["16"] = { class_type: "LoadImage", inputs: { image: imagePath(p.initImage) } };
    nodes["17"] = { class_type: "VAEEncode",  inputs: { pixels: ["16", 0], vae: ["3", 0] } };
    latentRef = ["17", 0];
    denoise   = p.denoise ?? 0.6;
  } else {
    nodes["7"] = { class_type: "EmptyLatentImage", inputs: { width: p.width, height: p.height, batch_size: 1 } };
    latentRef = ["7", 0];
    denoise   = 1.0;
  }

  // At CFG 1.0 (Turbo default) the uncond branch is never sampled, so ComfyUI's own
  // template feeds ConditioningZeroOut as negative. Above CFG 1 (Raw territory) a real
  // negative prompt is needed for it to have any effect.
  const useNegative = p.cfgScale > 1;

  if (refs.length) {
    // Style reference, as in ComfyUI's Krea 2 style-reference template: the LoRA teaches the
    // model to read reference latents, which the encoder attaches to the prompt.
    nodes["11"] = { class_type: "LoraLoaderModelOnly", inputs: { lora_name: p.editLoraName, strength_model: p.editLoraWeight ?? 1.0, model: modelRef } };
    nodes["12"] = { class_type: "ModelSamplingFlux", inputs: { model: ["11", 0], max_shift: 1.15, base_shift: 0.5, width: p.width, height: p.height } };
    modelRef = ["12", 0];

    const images = {};
    refs.forEach((ref, i) => {
      const loadId = String(40 + i);
      nodes[loadId] = { class_type: "LoadImage", inputs: { image: imagePath(ref) } };
      images[`image${i + 1}`] = [loadId, 0];
    });
    const encode = (encId, methodId, prompt) => {
      nodes[encId]    = { class_type: "TextEncodeQwenImageEditPlus", inputs: { clip: clipRef, prompt, vae: ["3", 0], ...images } };
      nodes[methodId] = { class_type: "FluxKontextMultiReferenceLatentMethod", inputs: { conditioning: [encId, 0], reference_latents_method: "index_timestep_zero" } };
      return [methodId, 0];
    };
    const positive = encode("5", "18", p.positivePrompt);
    let negative;
    if (useNegative) {
      negative = encode("6", "19", p.negativePrompt ?? '');
    } else {
      nodes["6"] = { class_type: "ConditioningZeroOut", inputs: { conditioning: positive } };
      negative = ["6", 0];
    }
    nodes["20"] = { class_type: "CFGGuider",      inputs: { model: modelRef, positive, negative, cfg: p.cfgScale } };
    nodes["21"] = { class_type: "BasicScheduler", inputs: { model: modelRef, scheduler: p.scheduler, steps: p.steps, denoise } };
    nodes["22"] = { class_type: "KSamplerSelect", inputs: { sampler_name: p.sampler } };
    nodes["23"] = { class_type: "RandomNoise",    inputs: { noise_seed: seed } };
    nodes["8"]  = { class_type: "SamplerCustomAdvanced", inputs: { noise: ["23", 0], guider: ["20", 0], sampler: ["22", 0], sigmas: ["21", 0], latent_image: latentRef } };
  } else {
    nodes["5"] = { class_type: "CLIPTextEncode", inputs: { text: p.positivePrompt, clip: clipRef } };
    nodes["6"] = useNegative
      ? { class_type: "CLIPTextEncode",      inputs: { text: p.negativePrompt ?? '', clip: clipRef } }
      : { class_type: "ConditioningZeroOut", inputs: { conditioning: ["5", 0] } };
    // No ModelSampling* node — Krea 2's shift (1.15) is baked into ComfyUI's model detection,
    // so KSampler reads the post-LoRA model directly.
    nodes["8"]  = { class_type: "KSampler", inputs: {
      seed, steps: p.steps, cfg: p.cfgScale,
      sampler_name: p.sampler, scheduler: p.scheduler, denoise,
      model: modelRef, positive: ["5", 0], negative: ["6", 0], latent_image: latentRef,
    }};
  }

  nodes["9"]  = { class_type: "VAEDecode", inputs: { samples: ["8", 0], vae: ["3", 0] } };
  nodes["10"] = { class_type: "SaveImage",  inputs: { filename_prefix: "iterator", images: ["9", 0] } };

  return nodes;
}

// Defaults that depend on the weights, matched on the model's file name (first match wins).
const variants = [
  { match: 'raw', defaults: { steps: 52, cfgScale: 3.5 } },
];

module.exports = { build, defaults, variants, MAX_REFERENCES };
