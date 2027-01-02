'use strict';

// HunyuanVideo — native ComfyUI nodes. Two generations share this arch:
//   1.0  CLIP-L + LLaVA encoders; guidance-distilled (FluxGuidance + BasicGuider, no negative prompt).
//   1.5  Qwen2.5-VL + ByT5 encoders, its own VAE and latent; real CFG with a negative prompt.
// 1.5 is recognised by its UNet file name (hunyuanvideo1.5_*).

const defaults = {
  width:     848,
  height:    480,
  frames:    73,
  fps:       24,
  steps:     20,
  guidance:  6.0,
  sampler:   'euler',
  scheduler: 'simple',
  negativePrompt: '',
};

// Defaults that depend on the weights, matched on the model's file name (first match wins).
const variants = [
  { match: '1[._]?5.*step_distill',   defaults: { frames: 121, guidance: 1, steps: 8 } },
  { match: '1[._]?5.*480p.*distill', defaults: { frames: 121, guidance: 1 } },
  { match: '1[._]?5.*480p',          defaults: { frames: 121 } },
  { match: '1[._]?5.*distill',       defaults: { width: 1280, height: 720, frames: 121, guidance: 1 } },
  { match: 'video[-_]?1[._]?5',      defaults: { width: 1280, height: 720, frames: 121 } },
];

const isV15 = unetName => /video[-_]?v?1[._]?5/i.test(unetName ?? '');

// Tencent's shift values for 1.5: 5 at 480p; at 720p 9 for text-to-video and 7 for image-to-video.
const shiftV15 = (width, height, isI2V) => Math.min(width, height) < 600 ? 5 : isI2V ? 7 : 9;

function build(params) {
  const {
    unetName, vaeName, clipL, clipName, clipVisionModel,
    positivePrompt = '',
    negativePrompt = defaults.negativePrompt,
    width     = defaults.width,
    height    = defaults.height,
    frames    = defaults.frames,
    fps       = defaults.fps,
    steps     = defaults.steps,
    guidance  = defaults.guidance,
    sampler   = defaults.sampler,
    scheduler = defaults.scheduler,
    seed      = Math.floor(Math.random() * 2 ** 32),
    inputRef  = null,
  } = params;

  const v15   = isV15(unetName);
  const isI2V = !!(params.isI2V && inputRef);
  const size  = { width, height, length: frames, batch_size: 1 };

  const nodes = {
    "1": { class_type: "UNETLoader",       inputs: { unet_name: unetName, weight_dtype: "default" } },
    "2": { class_type: "DualCLIPLoader",   inputs: v15
      ? { clip_name1: clipName, clip_name2: clipL, type: "hunyuan_video_15" }
      : { clip_name1: clipL, clip_name2: clipName, type: "hunyuan_video" } },
    "3": { class_type: "VAELoader",        inputs: { vae_name: vaeName } },
    "4": { class_type: "ModelSamplingSD3", inputs: { model: ["1", 0], shift: v15 ? shiftV15(width, height, isI2V) : 7 } },
    "5": { class_type: "CLIPTextEncode",   inputs: { text: positivePrompt, clip: ["2", 0] } },
  };
  if (v15) nodes["20"] = { class_type: "CLIPTextEncode", inputs: { text: negativePrompt ?? '', clip: ["2", 0] } };

  let positiveRef = ["5", 0];
  let negativeRef = ["20", 0];
  let latentRef;

  if (isI2V) {
    const imgPath = inputRef.subfolder ? `${inputRef.subfolder}/${inputRef.filename}` : inputRef.filename;
    nodes["6"] = { class_type: "LoadImage", inputs: { image: imgPath } };
    if (clipVisionModel) {
      nodes["7"] = { class_type: "CLIPVisionLoader", inputs: { clip_name: clipVisionModel } };
      nodes["8"] = { class_type: "CLIPVisionEncode", inputs: { clip_vision: ["7", 0], image: ["6", 0], crop: "center" } };
    }
    if (v15) {
      nodes["9"] = { class_type: "HunyuanVideo15ImageToVideo", inputs: {
        positive: positiveRef, negative: negativeRef, vae: ["3", 0], ...size, start_image: ["6", 0],
        ...(clipVisionModel ? { clip_vision_output: ["8", 0] } : {}),
      } };
      negativeRef = ["9", 1];
      latentRef   = ["9", 2];
    } else {
      // With the LLaVA vision tower the text encoder also sees the start image.
      if (clipVisionModel) {
        nodes["5"] = { class_type: "TextEncodeHunyuanVideo_ImageToVideo", inputs: {
          clip: ["2", 0], clip_vision_output: ["8", 0], prompt: positivePrompt, image_interleave: 2,
        } };
      }
      nodes["9"] = { class_type: "HunyuanImageToVideo", inputs: {
        positive: positiveRef, vae: ["3", 0], ...size, guidance_type: "v2 (replace)", start_image: ["6", 0],
      } };
      latentRef = ["9", 1];
    }
    positiveRef = ["9", 0];
  } else {
    nodes["9"] = { class_type: v15 ? "EmptyHunyuanVideo15Latent" : "EmptyHunyuanLatentVideo", inputs: size };
    latentRef = ["9", 0];
  }

  if (v15) {
    nodes["11"] = { class_type: "CFGGuider",    inputs: { model: ["4", 0], positive: positiveRef, negative: negativeRef, cfg: guidance } };
  } else {
    nodes["10"] = { class_type: "FluxGuidance", inputs: { conditioning: positiveRef, guidance } };
    nodes["11"] = { class_type: "BasicGuider",  inputs: { model: ["4", 0], conditioning: ["10", 0] } };
  }
  nodes["12"] = { class_type: "RandomNoise",           inputs: { noise_seed: seed } };
  nodes["13"] = { class_type: "KSamplerSelect",        inputs: { sampler_name: sampler } };
  nodes["14"] = { class_type: "BasicScheduler",        inputs: { model: ["4", 0], scheduler, steps, denoise: 1.0 } };
  nodes["15"] = { class_type: "SamplerCustomAdvanced", inputs: {
    noise: ["12", 0], guider: ["11", 0], sampler: ["13", 0], sigmas: ["14", 0], latent_image: latentRef,
  } };
  nodes["16"] = { class_type: "VAEDecodeTiled", inputs: {
    samples: ["15", 0], vae: ["3", 0], tile_size: v15 ? 512 : 256, overlap: 64, temporal_size: 64, temporal_overlap: 8,
  } };
  nodes["17"] = { class_type: "CreateVideo", inputs: { images: ["16", 0], fps } };
  nodes["18"] = { class_type: "SaveVideo",   inputs: { video: ["17", 0], filename_prefix: "iterator_video", format: "auto", codec: "auto" } };

  return nodes;
}

module.exports = { build, defaults, variants };
