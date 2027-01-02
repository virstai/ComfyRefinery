'use strict';

// CogVideoX 1.5 — native ComfyUI nodes. Core reads the transformer in its own layer naming, so the
// published diffusers files need converting once: scripts/convert-cogvideox.js.
// Text-to-video and image-to-video are separate checkpoints. Only 1.5 is supported: the 1.0 and
// 2B weights load in core too, but give noise instead of video.

const defaults = {
  width:     1360,
  height:    768,
  frames:    81,
  fps:       16,
  steps:     50,
  cfgScale:  4.0, // the published 6 comes out overexposed with a constant CFG
  scheduler: 'simple',
  negativePrompt: '',
};

function build(params) {
  const {
    unetName, clipName, vaeName,
    positivePrompt = '',
    negativePrompt = defaults.negativePrompt,
    width     = defaults.width,
    height    = defaults.height,
    frames    = defaults.frames,
    fps       = defaults.fps,
    steps     = defaults.steps,
    cfgScale  = defaults.cfgScale,
    scheduler = defaults.scheduler,
    seed      = Math.floor(Math.random() * 2 ** 32),
    inputRef  = null,
    isI2V     = false,
  } = params;

  if (!unetName || !vaeName) {
    throw new Error('CogVideoX now runs on native ComfyUI nodes: set the UNet, text encoder and VAE files on the model (see docs/arch/cogvideox.md)');
  }

  const nodes = {
    "1": { class_type: "UNETLoader",     inputs: { unet_name: unetName, weight_dtype: "default" } },
    "2": { class_type: "CLIPLoader",     inputs: { clip_name: clipName, type: "cogvideox" } },
    "3": { class_type: "VAELoader",      inputs: { vae_name: vaeName } },
    "4": { class_type: "CLIPTextEncode", inputs: { clip: ["2", 0], text: positivePrompt } },
    "5": { class_type: "CLIPTextEncode", inputs: { clip: ["2", 0], text: negativePrompt ?? '' } },
    // CogVideoX shares HunyuanVideo's latent layout: 16 channels, 4n+1 frames, 1/8 size.
    "6": { class_type: "EmptyHunyuanLatentVideo", inputs: { width, height, length: frames, batch_size: 1 } },
  };

  let positiveRef = ["4", 0];
  let negativeRef = ["5", 0];

  if (isI2V && inputRef) {
    const imgPath = inputRef.subfolder ? `${inputRef.subfolder}/${inputRef.filename}` : inputRef.filename;
    nodes["7"] = { class_type: "LoadImage",  inputs: { image: imgPath } };
    nodes["8"] = { class_type: "ImageScale", inputs: { image: ["7", 0], upscale_method: "lanczos", width, height, crop: "center" } };
    // Only the conditioning outputs are used: they carry the encoded first frame, and the model
    // pads the remaining frames with zeros. Its latent output is a single frame long.
    nodes["9"] = { class_type: "InstructPixToPixConditioning", inputs: { positive: positiveRef, negative: negativeRef, vae: ["3", 0], pixels: ["8", 0] } };
    positiveRef = ["9", 0];
    negativeRef = ["9", 1];
  }

  // CogVideoX works on latents scaled the DDPM way, which the regular samplers do not produce
  // (they return pure noise). VOIDSampler is ComfyUI's port of its original DDIM sampler; the
  // name comes from VOID, an inpainting model built on CogVideoX.
  nodes["10"] = { class_type: "CFGGuider",      inputs: { model: ["1", 0], positive: positiveRef, negative: negativeRef, cfg: cfgScale } };
  nodes["14"] = { class_type: "RandomNoise",    inputs: { noise_seed: seed } };
  nodes["15"] = { class_type: "VOIDSampler",    inputs: {} };
  nodes["16"] = { class_type: "BasicScheduler", inputs: { model: ["1", 0], scheduler, steps, denoise: 1.0 } };
  nodes["17"] = { class_type: "SamplerCustomAdvanced", inputs: {
    noise: ["14", 0], guider: ["10", 0], sampler: ["15", 0], sigmas: ["16", 0], latent_image: ["6", 0],
  } };
  nodes["11"] = { class_type: "VAEDecode",   inputs: { samples: ["17", 0], vae: ["3", 0] } };
  nodes["12"] = { class_type: "CreateVideo", inputs: { images: ["11", 0], fps } };
  nodes["13"] = { class_type: "SaveVideo",   inputs: { video: ["12", 0], filename_prefix: "iterator_video", format: "auto", codec: "auto" } };

  return nodes;
}

module.exports = { build, defaults };
