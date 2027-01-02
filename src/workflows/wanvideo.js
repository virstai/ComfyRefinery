'use strict';

// WanVideo workflow — native ComfyUI nodes only (no kijai/ComfyUI-WanVideoWrapper).
//
// Three model shapes, following ComfyUI's Wan 2.2 templates:
//   2.2 14B MoE   both unetName (high-noise expert) and unetName2 (low-noise expert).
//                 Two KSamplerAdvanced: high-noise runs the first half of the steps, low-noise
//                 the second. Optional 4-step turbo LoRA per expert (steps 4, CFG 1).
//   2.2 5B TI2V   unetName only. One checkpoint for T2V and I2V, in the wan2.2_vae latent space
//                 (48 channels, 16× smaller), so the latent must come from Wan22ImageToVideoLatent.
//   2.1 14B       unetName only, wan_2.1_vae.
//
// ModelSamplingSD3 applies the flow-matching shift: 5 for the 14B MoE pair, 8 for single models.

const SHIFT_MOE    = 5.0;
const SHIFT_SINGLE = 8.0;
const TURBO_STEPS  = 4;

// Wan's official negative prompt (the model was trained with it in Chinese).
const DEFAULT_NEGATIVE = "色调艳丽，过曝，静态，细节模糊不清，字幕，风格，作品，画作，画面，静止，整体发灰，最差质量，低质量，JPEG压缩残留，丑陋的，残缺的，多余的手指，画得不好的手部，画得不好的脸部，畸形的，毁容的，形态畸形的肢体，手指融合，静止不动的画面，杂乱的背景，三条腿，背景人很多，倒着走";

const defaults = {
  width:     832,
  height:    480,
  frames:    81,
  fps:       16,
  steps:     20,
  guidance:  3.5,
  sampler:   'euler',
  scheduler: 'simple',
  negativePrompt: DEFAULT_NEGATIVE,
};

// Defaults that depend on the weights, matched on the model's file name (first match wins).
const variants = [
  { match: '5b',            defaults: { width: 1280, height: 704, frames: 121, fps: 24, guidance: 5, sampler: 'uni_pc' } },
  { match: 'wan_?2[._]?1',  defaults: { guidance: 5 } },
];

// The 5B TI2V model, recognised by its UNet or (for renamed files) by the VAE only it uses.
function is5B({ unetName, unetName2, vaeName }) {
  return !unetName2 && (/5b/i.test(unetName ?? '') || /wan_?2[._]?2.*vae/i.test(vaeName ?? ''));
}

function build(params) {
  const {
    unetName, unetName2, vaeName, clipName, distilledLoraName, distilledLoraName2,
    modelQuantization = 'default',
    positivePrompt = '',
    negativePrompt = defaults.negativePrompt,
    frames    = defaults.frames,
    fps       = defaults.fps,
    sampler   = defaults.sampler,
    scheduler = defaults.scheduler,
    seed      = Math.floor(Math.random() * 2 ** 32),
    inputRef  = null,
    isI2V     = true,
  } = params;

  const imgPath = inputRef
    ? (inputRef.subfolder ? `${inputRef.subfolder}/${inputRef.filename}` : inputRef.filename)
    : null;

  const isMoE = !!unetName2;
  const ti2v  = is5B(params);
  const turbo = !!(distilledLoraName || distilledLoraName2);
  if (isMoE && turbo && !(distilledLoraName && distilledLoraName2)) {
    throw new Error('WanVideo 14B: the turbo LoRAs come as a pair — set both the high-noise and the low-noise file on the model, or neither');
  }

  const steps    = params.steps ?? (turbo ? TURBO_STEPS : defaults.steps);
  // Turbo LoRAs are CFG-distilled: any other CFG burns the picture.
  const guidance = turbo ? 1 : (params.guidance ?? (isMoE ? defaults.guidance : 5.0));

  // The 5B latent is 16× smaller and patched in pairs, so its sizes sit on a /32 grid.
  const grid   = ti2v ? 32 : 16;
  const width  = Math.floor((params.width  ?? defaults.width)  / grid) * grid;
  const height = Math.floor((params.height ?? defaults.height) / grid) * grid;
  const splitStep = isMoE ? Math.ceil(steps / 2) : steps;

  // Map legacy 'disabled' option name to the native UNETLoader value
  const weightDtype = modelQuantization === 'disabled' ? 'default' : (modelQuantization || 'default');

  const nodes = {};
  let n = 1;
  const id = () => String(n++);

  // ── Model loader(s) ──────────────────────────────────────────────────────────
  const highModelId = id();
  nodes[highModelId] = {
    class_type: 'UNETLoader',
    inputs: { unet_name: unetName, weight_dtype: weightDtype },
  };

  let lowModelId = null;
  if (isMoE) {
    lowModelId = id();
    nodes[lowModelId] = {
      class_type: 'UNETLoader',
      inputs: { unet_name: unetName2, weight_dtype: 'default' },
    };
  }

  // ── VAE + CLIP ────────────────────────────────────────────────────────────────
  const vaeId = id();
  nodes[vaeId] = { class_type: 'VAELoader', inputs: { vae_name: vaeName } };

  const clipLoaderId = id();
  nodes[clipLoaderId] = { class_type: 'CLIPLoader', inputs: { clip_name: clipName, type: 'wan' } };

  // ── Text conditioning ─────────────────────────────────────────────────────────
  const posEncId = id();
  nodes[posEncId] = { class_type: 'CLIPTextEncode', inputs: { clip: [clipLoaderId, 0], text: positivePrompt } };

  const negEncId = id();
  nodes[negEncId] = { class_type: 'CLIPTextEncode', inputs: { clip: [clipLoaderId, 0], text: negativePrompt ?? '' } };

  // ── Flow-matching shift (ModelSamplingSD3) ────────────────────────────────────
  function sampledModel(modelId, loraName) {
    let ref = [modelId, 0];
    if (loraName) {
      const loraId = id();
      nodes[loraId] = { class_type: 'LoraLoaderModelOnly', inputs: { model: ref, lora_name: loraName, strength_model: 1.0 } };
      ref = [loraId, 0];
    }
    const shiftId = id();
    nodes[shiftId] = { class_type: 'ModelSamplingSD3', inputs: { model: ref, shift: isMoE ? SHIFT_MOE : SHIFT_SINGLE } };
    return shiftId;
  }
  const sampledHighId = sampledModel(highModelId, distilledLoraName);

  const sampledLowId  = isMoE ? sampledModel(lowModelId, distilledLoraName2) : null;

  // ── Latent + I2V conditioning ─────────────────────────────────────────────────
  // The 14B I2V weights expect the image as extra conditioning channels encoded with
  // wan_2.1_vae (WanImageToVideo). The 5B model instead takes the first frame inside the latent
  // itself, encoded with wan2.2_vae (Wan22ImageToVideoLatent). The two are not interchangeable.
  let posRef    = [posEncId, 0];
  let negRef    = [negEncId, 0];
  let latentRef;

  if (ti2v) {
    const inputs = { vae: [vaeId, 0], width, height, length: frames, batch_size: 1 };
    if (isI2V && imgPath) {
      const loadImgId = id();
      nodes[loadImgId] = { class_type: 'LoadImage', inputs: { image: imgPath } };
      inputs.start_image = [loadImgId, 0];
    }
    const latentId = id();
    nodes[latentId] = { class_type: 'Wan22ImageToVideoLatent', inputs };
    latentRef = [latentId, 0];
  } else if (isI2V && imgPath) {
    const loadImgId = id();
    nodes[loadImgId] = { class_type: 'LoadImage', inputs: { image: imgPath } };

    const i2vId = id();
    nodes[i2vId] = {
      class_type: 'WanImageToVideo',
      inputs: {
        positive:    [posEncId, 0],
        negative:    [negEncId, 0],
        vae:         [vaeId, 0],
        start_image: [loadImgId, 0],
        width, height, length: frames, batch_size: 1,
      },
    };
    posRef    = [i2vId, 0];
    negRef    = [i2vId, 1];
    latentRef = [i2vId, 2];
  } else {
    // T2V — standard empty latent; only valid with T2V model files (16-channel patchify)
    const emptyId = id();
    nodes[emptyId] = {
      class_type: 'EmptyHunyuanLatentVideo',
      inputs: { width, height, length: frames, batch_size: 1 },
    };
    latentRef = [emptyId, 0];
  }

  // ── Sampler(s) ────────────────────────────────────────────────────────────────
  let finalSamplesRef;

  if (isMoE) {
    const highSamplerId = id();
    nodes[highSamplerId] = {
      class_type: 'KSamplerAdvanced',
      inputs: {
        model: [sampledHighId, 0], positive: posRef, negative: negRef,
        latent_image: latentRef,
        add_noise: 'enable', noise_seed: seed, steps, cfg: guidance,
        sampler_name: sampler, scheduler,
        start_at_step: 0, end_at_step: splitStep,
        return_with_leftover_noise: 'enable',
      },
    };

    const lowSamplerId = id();
    nodes[lowSamplerId] = {
      class_type: 'KSamplerAdvanced',
      inputs: {
        model: [sampledLowId, 0], positive: posRef, negative: negRef,
        latent_image: [highSamplerId, 0],
        add_noise: 'disable', noise_seed: seed, steps, cfg: guidance,
        sampler_name: sampler, scheduler,
        start_at_step: splitStep, end_at_step: 10000,
        return_with_leftover_noise: 'disable',
      },
    };
    finalSamplesRef = [lowSamplerId, 0];
  } else {
    const samplerId = id();
    nodes[samplerId] = {
      class_type: 'KSampler',
      inputs: {
        model: [sampledHighId, 0], positive: posRef, negative: negRef,
        latent_image: latentRef,
        seed, steps, cfg: guidance, sampler_name: sampler, scheduler, denoise: 1.0,
      },
    };
    finalSamplesRef = [samplerId, 0];
  }

  // ── Decode + output ───────────────────────────────────────────────────────────
  const decodeId = id();
  nodes[decodeId] = { class_type: 'VAEDecode', inputs: { vae: [vaeId, 0], samples: finalSamplesRef } };

  const createVideoId = id();
  nodes[createVideoId] = { class_type: 'CreateVideo', inputs: { images: [decodeId, 0], fps } };

  const saveVideoId = id();
  nodes[saveVideoId] = {
    class_type: 'SaveVideo',
    inputs: { video: [createVideoId, 0], filename_prefix: 'iterator_video', format: 'auto', codec: 'auto' },
  };

  return nodes;
}

module.exports = { build, defaults, variants, DEFAULT_NEGATIVE };
