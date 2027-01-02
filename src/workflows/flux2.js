'use strict';

const { applyLoraChain } = require('./lib/loraChain');

// Flux 2 Dev / Klein workflow, following ComfyUI's own templates.
// Single CLIPLoader (type "flux2") covers Mistral 3 Small (Dev) and Qwen 3 4B / 8B (Klein).
// Flux2Scheduler derives the noise schedule from the output size; setting `scheduler` on the
// step swaps in BasicScheduler instead.
// Multi-reference conditioning is native via chained ReferenceLatent nodes — no external adapter needed.
//
// Dev and distilled Klein are guidance-distilled: CFG 1, no negative prompt. Klein Base is not:
// it needs CFG 5, and only then is the negative prompt encoded.
const defaults = {
  width:    1024,
  height:   1024,
  steps:    20,
  guidance: 4.0,
  cfgScale: 1,
  sampler:  'euler',
  negativePrompt: '',
};

const imagePath = ref => ref.subfolder ? `${ref.subfolder}/${ref.filename}` : ref.filename;

function build(params) {
  const p    = { ...defaults, ...params };
  const seed = p.seed ?? Math.floor(Math.random() * 2 ** 32);

  let counter = 0;
  const nodes  = {};
  const add    = (class_type, inputs) => { const id = String(++counter); nodes[id] = { class_type, inputs }; return id; };

  const unetId = add("UNETLoader", { unet_name: p.unetName, weight_dtype: "default" });
  const clipId = add("CLIPLoader", { clip_name: p.clipName, type: "flux2" });
  const vaeRef = [add("VAELoader", { vae_name: p.vaeName }), 0];

  const { modelRef, clipRef } = applyLoraChain(nodes, [unetId, 0], [clipId, 0], p.loras, () => String(++counter));

  // Each reference: LoadImage → scale to 1 MP → VAEEncode, shared by both prompt branches.
  const refLatents = (p.referenceImages ?? []).map(ref => {
    const loadId  = add("LoadImage", { image: imagePath(ref) });
    const scaleId = add("ImageScaleToTotalPixels", { image: [loadId, 0], upscale_method: "lanczos", megapixels: 1.0, resolution_steps: 64 });
    return [add("VAEEncode", { pixels: [scaleId, 0], vae: vaeRef }), 0];
  });
  const withReferences = cond => refLatents.reduce(
    (c, latent) => [add("ReferenceLatent", { conditioning: c, latent }), 0], cond);

  const textId  = add("CLIPTextEncode", { text: p.positivePrompt, clip: clipRef });
  const guidId  = add("FluxGuidance",   { conditioning: [textId, 0], guidance: p.guidance });
  const condRef = withReferences([guidId, 0]);

  let guiderId;
  if (p.cfgScale > 1) {
    const negId = add("CLIPTextEncode", { text: p.negativePrompt ?? '', clip: clipRef });
    guiderId = add("CFGGuider", { model: modelRef, positive: condRef, negative: withReferences([negId, 0]), cfg: p.cfgScale });
  } else {
    guiderId = add("BasicGuider", { model: modelRef, conditioning: condRef });
  }

  let latentRef;
  let denoise = 1;
  if (p.initImage) {
    const loadId = add("LoadImage", { image: imagePath(p.initImage) });
    latentRef = [add("VAEEncode", { pixels: [loadId, 0], vae: vaeRef }), 0];
    denoise   = Math.min(1, Math.max(0.01, p.denoise ?? 0.6));
  } else {
    latentRef = [add("EmptyFlux2LatentImage", { width: p.width, height: p.height, batch_size: 1 }), 0];
  }

  let sigmasRef;
  if (p.scheduler) {
    sigmasRef = [add("BasicScheduler", { model: modelRef, scheduler: p.scheduler, steps: p.steps, denoise }), 0];
  } else if (denoise < 1) {
    // Flux2Scheduler has no denoise input: lay out the longer schedule and keep its tail, so
    // img2img still runs `steps` steps (the same arithmetic as KSampler's denoise).
    const schedId = add("Flux2Scheduler", { steps: Math.floor(p.steps / denoise), width: p.width, height: p.height });
    sigmasRef = [add("SplitSigmasDenoise", { sigmas: [schedId, 0], denoise }), 1];
  } else {
    sigmasRef = [add("Flux2Scheduler", { steps: p.steps, width: p.width, height: p.height }), 0];
  }

  const noiseId   = add("RandomNoise",    { noise_seed: seed });
  const samplerId = add("KSamplerSelect", { sampler_name: p.sampler });
  const sampId    = add("SamplerCustomAdvanced", {
    noise: [noiseId, 0], guider: [guiderId, 0], sampler: [samplerId, 0], sigmas: sigmasRef, latent_image: latentRef,
  });
  const decId = add("VAEDecode", { samples: [sampId, 0], vae: vaeRef });
  add("SaveImage", { filename_prefix: "iterator", images: [decId, 0] });

  return nodes;
}

// Defaults that depend on the weights, matched on the model's file name (first match wins).
const variants = [
  { match: 'klein.*base|base.*klein', defaults: { steps: 20, cfgScale: 5 } },
  { match: 'klein',                   defaults: { steps: 4 } },
];

module.exports = { build, defaults, variants };
