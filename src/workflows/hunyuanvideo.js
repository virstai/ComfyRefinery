'use strict';

// HunyuanVideo — native ComfyUI nodes. Guidance-distilled: FluxGuidance + BasicGuider,
// no negative prompt or CFG.

const defaults = {
  width:     848,
  height:    480,
  frames:    45,
  fps:       24,
  steps:     30,
  guidance:  6.0,
  sampler:   'euler',
  scheduler: 'simple',
};

const SHIFT = 7.0;

function build(params) {
  const {
    unetName, vaeName, clipL, clipName, clipVisionModel,
    positivePrompt = '',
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
    isI2V     = false,
  } = params;

  const nodes = {
    "1": { class_type: "UNETLoader",       inputs: { unet_name: unetName, weight_dtype: "default" } },
    "2": { class_type: "DualCLIPLoader",   inputs: { clip_name1: clipL, clip_name2: clipName, type: "hunyuan_video" } },
    "3": { class_type: "VAELoader",        inputs: { vae_name: vaeName } },
    "4": { class_type: "ModelSamplingSD3", inputs: { model: ["1", 0], shift: SHIFT } },
    "5": { class_type: "CLIPTextEncode",   inputs: { text: positivePrompt, clip: ["2", 0] } },
  };

  let condRef = ["5", 0];
  let latentRef;

  if (isI2V && inputRef) {
    const imgPath = inputRef.subfolder ? `${inputRef.subfolder}/${inputRef.filename}` : inputRef.filename;
    nodes["6"] = { class_type: "LoadImage", inputs: { image: imgPath } };
    // With the LLaVA vision tower the text encoder also sees the start image.
    if (clipVisionModel) {
      nodes["7"] = { class_type: "CLIPVisionLoader", inputs: { clip_name: clipVisionModel } };
      nodes["8"] = { class_type: "CLIPVisionEncode", inputs: { clip_vision: ["7", 0], image: ["6", 0], crop: "center" } };
      nodes["5"] = { class_type: "TextEncodeHunyuanVideo_ImageToVideo", inputs: {
        clip: ["2", 0], clip_vision_output: ["8", 0], prompt: positivePrompt, image_interleave: 2,
      } };
    }
    nodes["9"] = { class_type: "HunyuanImageToVideo", inputs: {
      positive: condRef, vae: ["3", 0], width, height, length: frames, batch_size: 1,
      guidance_type: "v2 (replace)", start_image: ["6", 0],
    } };
    condRef   = ["9", 0];
    latentRef = ["9", 1];
  } else {
    nodes["9"] = { class_type: "EmptyHunyuanLatentVideo", inputs: { width, height, length: frames, batch_size: 1 } };
    latentRef = ["9", 0];
  }

  nodes["10"] = { class_type: "FluxGuidance",          inputs: { conditioning: condRef, guidance } };
  nodes["11"] = { class_type: "BasicGuider",           inputs: { model: ["4", 0], conditioning: ["10", 0] } };
  nodes["12"] = { class_type: "RandomNoise",           inputs: { noise_seed: seed } };
  nodes["13"] = { class_type: "KSamplerSelect",        inputs: { sampler_name: sampler } };
  nodes["14"] = { class_type: "BasicScheduler",        inputs: { model: ["4", 0], scheduler, steps, denoise: 1.0 } };
  nodes["15"] = { class_type: "SamplerCustomAdvanced", inputs: {
    noise: ["12", 0], guider: ["11", 0], sampler: ["13", 0], sigmas: ["14", 0], latent_image: latentRef,
  } };
  nodes["16"] = { class_type: "VAEDecodeTiled", inputs: {
    samples: ["15", 0], vae: ["3", 0], tile_size: 256, overlap: 64, temporal_size: 64, temporal_overlap: 8,
  } };
  nodes["17"] = { class_type: "CreateVideo", inputs: { images: ["16", 0], fps } };
  nodes["18"] = { class_type: "SaveVideo",   inputs: { video: ["17", 0], filename_prefix: "iterator_video", format: "auto", codec: "auto" } };

  return nodes;
}

module.exports = { build, defaults };
