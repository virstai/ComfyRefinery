'use strict';

const { applyDevicePlacement } = require('./lib/devicePlacement');

const profiles = {
  sd15:         require('./sd15'),
  sdxl:         require('./sdxl'),
  flux:         require('./flux'),
  flux2:        require('./flux2'),
  sd3:          require('./sd3'),
  chroma:       require('./chroma'),
  anima:        require('./anima'),
  wanvideo:     require('./wanvideo'),
  hunyuanvideo: require('./hunyuanvideo'),
  ltxvideo:     require('./ltxvideo'),
  cogvideox:    require('./cogvideox'),
  minimaxh3:    require('./minimaxh3'),
  zimage:       require('./zimage'),
  krea2:        require('./krea2'),
  mossimage:    require('./mossimage'),
};

const ARCH_META = {
  sd15: {
    label:        'SD 1.5 / SD 2.x',
    loadingMode:  'checkpoint',
    capabilities: { lora: true, adapter: true, controlNet: true, tileControlNet: true, structuralControlNet: true },
    fields:       { checkpoint: true, vae: true, cfgScale: true, negativePrompt: true, adapterModel: 'ipa', adapterWeight: true, controlNetModel: 'controlnet', tileControlNetModel: 'controlnet', structuralControlNetModel: 'controlnet' },
    notes:        'Tile and structural ControlNet require comfyui_controlnet_aux (Fannovel16) for preprocessor nodes. Structural CN enables cross-model composition transfer — use a CN model matching the checkpoint prediction type (eps vs v-pred).',
  },
  sdxl: {
    label:        'SDXL',
    loadingMode:  'checkpoint',
    capabilities: { lora: true, adapter: true, controlNet: true, tileControlNet: true, structuralControlNet: true },
    fields:       { checkpoint: true, vae: true, cfgScale: true, negativePrompt: true, refiner: true, adapterModel: 'ipa', adapterWeight: true, controlNetModel: 'controlnet', tileControlNetModel: 'controlnet', structuralControlNetModel: 'controlnet' },
    notes:        'Tile and structural ControlNet require comfyui_controlnet_aux (Fannovel16) for preprocessor nodes. For Illustrious XL checkpoints use the MIC-Lab eps-trained CNs (illustriousXLv0.1_depth_midas_fp16.safetensors, illustriousXLv0.1_Softedge_fp16.safetensors) — the windsingai tile model is v-pred only and will produce washed-out output with eps Illustrious v0.1.',
  },
  flux: {
    label:        'Flux.1',
    loadingMode:  'split-or-checkpoint',
    capabilities: { lora: true, adapter: true, controlNet: false },
    fields:       { checkpoint: true, unetName: true, clipL: true, t5xxl: true, vaeName: true, guidance: true, adapterModel: 'redux', clipVisionModel: true },
    notes:        'No custom nodes required. Defaults target Flux.1 Dev (20 steps, guidance 3.5); a file with "schnell" in its name defaults to 4 steps. Adapter mode uses Flux Redux.',
  },
  flux2: {
    label:        'Flux 2 (Dev / Klein)',
    loadingMode:  'split',
    capabilities: { lora: true, adapter: true, controlNet: false },
    fields:       { unetName: true, clipName: true, vaeName: true, guidance: true, cfgScale: true, negativePrompt: true },
    fieldHints:   {
      clipName: 'Must match the model: Mistral 3 Small for Dev, Qwen 3 4B for Klein 4B, Qwen 3 8B for Klein 9B.',
      vaeName:  'flux2-vae.safetensors (the same file for every Flux 2 model).',
    },
    notes:        'No custom nodes required. Defaults follow the file name: Dev 20 steps with guidance 4; Klein (distilled) 4 steps; Klein Base 20 steps at CFG 5. CFG and the negative prompt only matter for Klein Base — leave CFG at 1 for the distilled models. Reference images are native (no adapter file).',
  },
  sd3: {
    label:        'SD 3 / SD 3.5',
    loadingMode:  'checkpoint',
    capabilities: { lora: true, adapter: false, controlNet: false },
    fields:       { checkpoint: true, vae: true, cfgScale: true, negativePrompt: true },
    notes:        'No custom nodes required. Use a checkpoint with the text encoders built in (sd3.5_large_fp8_scaled, sd3.5_medium_incl_clips_t5xxlfp8scaled). Files with "turbo" in the name default to 4 steps at CFG 1.',
  },
  chroma: {
    label:        'Chroma1-HD',
    loadingMode:  'split',
    capabilities: { lora: true, adapter: false, controlNet: false },
    fields:       { unetName: true, clipName: true, vaeName: true, guidance: true, negativePrompt: true },
    notes:        'No custom nodes required. Needs only a T5-XXL encoder (e.g. t5xxl_fp8_e4m3fn_scaled.safetensors, or a flan-t5-xxl build) and the Flux.1 VAE. Guidance is real CFG here: the negative prompt works, and each step samples twice.',
  },
  anima: {
    label:        'Anima',
    loadingMode:  'split',
    capabilities: { lora: true, adapter: true, controlNet: true, structuralControlNet: true },
    singleAdapterImage: true, // its IP-Adapter reads one picture
    fields:       { unetName: true, clipL: true, vaeName: true, cfgScale: true, negativePrompt: true, adapterModel: 'ipa', adapterWeight: true, controlNetModel: 'model_patch', structuralControlNetModel: 'model_patch' },
    fieldLabels:  { clipL: 'Text encoder file' },
    fieldHints:   {
      clipL:                     'Qwen 3 0.6B — qwen_3_06b_base.safetensors.',
      vaeName:                   'qwen_image_vae.safetensors.',
      controlNetModel:           'Anima-LLLite pose weights. They must match the UNet: files trained on Anima Base (28 blocks) have almost no effect on 40-block Anima 2.9B models unless remapped, and ComfyUI reports no error.',
      structuralControlNetModel: 'The preprocessor must match the weights: depth → Depth, lineart → Lineart anime, scribble → Scribble, any-test-like → lineart or scribble, pose → Pose. Use None for weights that take a prepared map (3D pose, regional colours). See docs/arch/anima.md.',
    },
    notes:        'ControlNet uses Anima-LLLite weights in models/model_patches/ through native ComfyUI nodes (core ≥ 0.29); pose and the other preprocessors need Fannovel16/comfyui_controlnet_aux. Reference adapter mode needs LuciferTC9527/ComfyUI-Anima_IP-Adapter and uses the first reference image only. Files with "turbo" in the name default to 10 steps at CFG 1.',
  },
  wanvideo: {
    label:        'WanVideo (Wan 2.2)',
    loadingMode:  'split',
    capabilities: { lora: false, adapter: false, controlNet: false },
    videoArch:    true,
    dimMultiple:  16,
    followInputAspect: true,
    fields:      {
      unetName:           true,
      unetName2:          true,
      modelQuantization:  ['default', 'fp8_e4m3fn', 'fp8_e4m3fn_fast', 'fp8_e5m2'],
      clipName:           true,
      vaeName:            true,
      distilledLoraName:  'lora',
      distilledLoraName2: 'lora',
      guidance:           true,
      negativePrompt:     true,
    },
    fieldHints:  {
      unetName:           'High-noise expert — e.g. wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors. The 5B TI2V model goes here too.',
      unetName2:          'Low-noise expert — e.g. wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors (leave blank for 5B TI2V and Wan 2.1).',
      clipName:           'umt5_xxl_fp8_e4m3fn_scaled.safetensors.',
      vaeName:            '14B models: wan_2.1_vae.safetensors. 5B TI2V: wan2.2_vae.safetensors. They are not interchangeable.',
      distilledLoraName:  '4-step turbo LoRA for the high-noise expert — wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors (or the t2v build). Steps default to 4 and CFG is fixed at 1 while set.',
      distilledLoraName2: 'The matching low-noise file. Set both or neither.',
    },
    fieldLabels: {
      modelQuantization:  'Model quantization',
      distilledLoraName:  'Turbo LoRA (high noise)',
      distilledLoraName2: 'Turbo LoRA (low noise)',
    },
    notes:       'Native ComfyUI nodes only. 14B: set both UNet fields; text-to-video and image-to-video are separate weights. 5B TI2V: first UNet field only, one file for both, 1280×704 at 24 fps. Pre-quantized files (_fp8_scaled) use "default" quantization.',
  },
  hunyuanvideo: {
    label:        'HunyuanVideo (1.0 / 1.5)',
    loadingMode:  'split',
    capabilities: { lora: false, adapter: false, controlNet: false },
    videoArch:    true,
    dimMultiple:  16,
    followInputAspect: true,
    fields:       { unetName: true, clipL: true, clipName: true, vaeName: true, clipVisionModel: true, guidance: true, negativePrompt: true },
    fieldLabels:  { clipL: 'Second text encoder file' },
    fieldHints:   {
      unetName: 'Keep "hunyuanvideo1.5" in the file name — that is how the 1.5 graph is selected.',
      clipName: '1.5: qwen_2.5_vl_7b_fp8_scaled.safetensors. 1.0: llava_llama3_fp8_scaled.safetensors.',
      clipL:    '1.5: byt5_small_glyphxl_fp16.safetensors. 1.0: clip_l.safetensors.',
      vaeName:  '1.5: hunyuanvideo15_vae_fp16.safetensors. 1.0: hunyuan_video_vae_bf16.safetensors.',
    },
    notes:       'Native ComfyUI nodes only. 1.5 (8B) replaces 1.0 for new setups: lighter, sharper, real CFG with a negative prompt. For image-to-video set CLIP Vision to sigclip_vision_patch14_384.safetensors (1.5) or llava_llama3_vision.safetensors (1.0); 1.0 ignores the negative prompt.',
  },
  ltxvideo: {
    label:        'LTX-Video 2.3',
    loadingMode:  'checkpoint',
    // LoRAs are DiT-only (LoraLoaderModelOnly)
    capabilities: { lora: true, adapter: false, controlNet: false },
    videoArch:    true,
    // The two-stage recipe samples at half size and doubles it, so output sizes are 2 × the /32 latent grid.
    dimMultiple:  64,
    followInputAspect: true,
    fields:       {
      checkpoint:        true,
      clipName:          'always',
      distilledLoraName: 'lora',
      upscaleModel:      'latentUpscale',
      samplingMode:      ['distilled', 'full'],
      enableAudio:       'toggle',
      vae:               true,
      audioVaeName:      'always',
      guidance:          true,
      negativePrompt:    true,
    },
    fieldHints:   {
      checkpoint:        'Full LTX-2.3 checkpoint (models/checkpoints/) — ltx-2.3-22b-dev-fp8.safetensors or a fine-tune in the same layout. Video VAE, audio VAE and vocoder are inside the file.',
      clipName:          'Gemma 3 12B text encoder (models/text_encoders/) — gemma_3_12B_it_fp4_mixed.safetensors, or gemma_3_12B_it_fp8_scaled.safetensors where fp4 is unsupported.',
      distilledLoraName: 'Distilled LoRA (models/loras/) — e.g. ltx-2.3-22b-distilled-lora-384-1.1.safetensors. Drives the distilled sampling mode and is required for the two-stage refine.',
      upscaleModel:      'Spatial latent upscaler (models/latent_upscale_models/) — ltx-2.3-spatial-upscaler-x2-1.1.safetensors. When set, clips are sampled at half size and refined at full size (the official recipe; much lighter on VRAM). Needs the distilled LoRA.',
      samplingMode:      'distilled: the distilled LoRA drives sampling (CFG 1, 8 steps — fast). full: the base model samples with CFG and the negative prompt (30+ steps, slower; the distilled LoRA is only used for the refine). Defaults to distilled when a LoRA is set.',
      enableAudio:       'Generate audio alongside video. No extra model download needed — the audio VAE is embedded in the checkpoint.',
      vae:               'Optional standalone video VAE (models/vae/) instead of the one inside the checkpoint, so it can be placed on another device. See docs/arch/ltxvideo.md for how to extract it.',
      audioVaeName:      'Optional standalone audio VAE + vocoder (models/vae/). Blank = loaded from the checkpoint.',
    },
    fieldLabels:  {
      distilledLoraName: 'Distilled LoRA',
      upscaleModel:      'Spatial upscaler (two-stage)',
      samplingMode:      'Sampling mode',
      audioVaeName:      'Audio VAE file (optional)',
    },
    notes:       'Native ComfyUI nodes only. Follows the official LTX-2.3 templates: half-size sampling → ×2 latent upscale → short refine, tiled decode. Frame counts snap to 8n+1 (121 ≈ 5 s at 24 fps). The negative prompt applies in full sampling mode only.',
  },
  minimaxh3: {
    label:           'MiniMax H3 (Hailuo 3)',
    loadingMode:     'split',
    // LoRAs are DiT-only (LoraLoaderModelOnly)
    capabilities:    { lora: true, adapter: false, controlNet: false },
    videoArch:       true,
    dimMultiple:     32,
    followInputAspect: true,
    referenceToVideo: true,
    maxReferences:    9,
    // MiniMaxH3ReferenceToVideo requires audio_vae, so reference-to-video needs both files set.
    referenceToVideoRequires: ['refUnetName', 'audioVaeName'],
    fields:      {
      unetName:             true,
      refUnetName:          true,
      clipName:             true,
      vaeName:              true,
      audioVaeName:         true,
      distilledLoraName:    'lora',
      refDistilledLoraName: 'lora',
    },
    fieldHints:  {
      unetName:             'FL2VA model (T2V + I2V) — e.g. minimax_h3_fl2va_pruned_int8_convrot.safetensors',
      refUnetName:          'Optional Ref2VA model (reference-to-video) — e.g. minimax_h3_ref2va_pruned_int8_convrot.safetensors. Uploaded reference images route to it automatically.',
      clipName:             'Qwen3-VL-32B text encoder (models/text_encoders/) — qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors on NVIDIA; on AMD/ROCm use qwen3vl_32b_minimax_h3_int8_convrot.safetensors, since the nvfp4 file yields NaN conditioning there (the prompt is ignored).',
      vaeName:              'Video VAE — minimax_h3_video_vae_fp16.safetensors',
      audioVaeName:         'Audio VAE — minimax_h3_audio_vae_fp32.safetensors. Required for reference-to-video; leave blank to skip audio otherwise.',
      distilledLoraName:    'Optional turbo LoRA for FL2VA — the 8-step file, or the faster 4-step 768p one. The step count follows the file name while set; clear this field for maximum quality at 20 steps.',
      refDistilledLoraName: 'Optional 4-step turbo LoRA for Ref2VA. The step count follows the file name while set.',
    },
    fieldLabels: {
      unetName:             'FL2VA UNet file',
      refUnetName:          'Ref2VA UNet file',
      vaeName:              'Video VAE file',
      audioVaeName:         'Audio VAE file',
      distilledLoraName:    'Turbo LoRA (FL2VA)',
      refDistilledLoraName: 'Turbo LoRA (Ref2VA)',
    },
    notes:       'Native ComfyUI nodes only, requires ComfyUI ≥ 0.30.0. Model files go in models/diffusion_models/, text encoder in models/text_encoders/, both VAEs in models/vae/, turbo LoRAs in models/loras/. Generates video with native stereo audio in one pass (audio VAE required for sound). Guidance-free — no negative prompt or CFG. Frame counts snap to 17k+5 (73 ≈ 3s at 24fps); native resolution 1344×768.',
  },
  cogvideox: {
    label:        'CogVideoX 1.5',
    loadingMode:  'split',
    capabilities: { lora: false, adapter: false, controlNet: false },
    videoArch:    true,
    dimMultiple:  16,
    // CogVideoX 1.5 is trained at one size (1360×768) — never follow the input image's ratio.
    followInputAspect: false,
    fields:       { unetName: true, clipName: true, vaeName: true, cfgScale: true, negativePrompt: true },
    fieldHints:   {
      unetName: 'CogVideoX 1.5 transformer converted with scripts/convert-cogvideox.js — ComfyUI cannot detect the published files as they are.',
      clipName: 'T5-XXL — t5xxl_fp8_e4m3fn_scaled.safetensors (the file Flux.1 uses).',
      vaeName:  'cogvideox_vae_bf16.safetensors (Kijai/CogVideoX-comfy) — works as downloaded.',
    },
    notes:       'Native ComfyUI nodes; the CogVideoXWrapper pack is no longer used. Only the 1.5 weights work; text-to-video and image-to-video are separate files. An older model — Wan 2.2 5B is the better choice for new setups.',
  },
  zimage: {
    label:        'Z-Image',
    loadingMode:  'split',
    capabilities: { lora: true, adapter: false, controlNet: true, structuralControlNet: true },
    fields:       { unetName: true, clipName: true, vaeName: true, cfgScale: true, negativePrompt: true, controlNetModel: 'model_patch', structuralControlNetModel: 'model_patch' },
    fieldHints:   {
      controlNetModel:           'Z-Image Fun ControlNet Union (models/model_patches/) — one file covers pose, depth, edges and scribble. Turbo and Base need their own build; strength 0.65–1.0.',
      structuralControlNetModel: 'The same union file works here with any preprocessor below.',
    },
    notes:        'No custom nodes required for generation. Diffusion model in models/diffusion_models/, text encoder (Qwen 3 4B) in models/text_encoders/, VAE (ae.safetensors) in models/vae/. Files with "turbo" in the name default to 8 steps at CFG 1. ControlNet preprocessors need Fannovel16/comfyui_controlnet_aux.',
  },
  krea2: {
    label:        'Krea 2',
    loadingMode:  'split',
    capabilities: { lora: true, adapter: true, controlNet: false },
    fields:       { unetName: true, clipName: true, vaeName: true, cfgScale: true, negativePrompt: true, editLoraName: 'lora' },
    fieldLabels:  { editLoraName: 'Style reference LoRA' },
    fieldHints:   {
      editLoraName: 'krea2_style_reference.safetensors (Comfy-Org/Krea-2, loras/). Needed only for the adapter image-input mode: the output takes its style from up to 3 reference images.',
    },
    notes:        'No custom nodes required, but needs a ComfyUI build with Krea 2 support. Diffusion model in models/diffusion_models/, Qwen3-VL-4B text encoder in models/text_encoders/, Qwen-Image VAE in models/vae/. Defaults target Krea 2 Turbo (8 steps, CFG 1); files with "raw" in the name default to 52 steps at CFG 3.5. LoRAs are DiT-only (LoraLoaderModelOnly).',
  },
  mossimage: {
    label:        'MOSS-Image',
    loadingMode:  'split',
    dimMultiple:  16,
    capabilities: { lora: true, adapter: true, controlNet: false },
    fields:       { unetName: true, clipName: true, vaeName: true, cfgScale: true, negativePrompt: true, editLoraName: 'lora', slg: true },
    fieldLabels:  { editLoraName: 'Edit LoRA (reference images)' },
    fieldHints:   {
      clipName:     'Qwen3.5-9B from Comfy-Org/MOSS-Image (qwen3.5_9b_w4a8_gptq.safetensors, or the larger int8_convrot build) — the stock Qwen3.5 with its vision tower, loaded with type moss_image.',
      editLoraName: 'moss_image_edit_lora_rank_64_bf16.safetensors (Comfy-Org/MOSS-Image, loras/). Needed only for the adapter image-input mode: references are encoded with TextEncodeMOSSImageEdit and the model redraws the frame with the described change.',
    },
    notes:        'No custom nodes required — native ComfyUI nodes (core ≥ 0.42; the edit encoder from 0.43). Diffusion model (moss_image_sft_* or moss_image_base_*) goes in models/diffusion_models/, the Qwen3.5-9B text encoder in models/text_encoders/, flux2-vae_small.safetensors in models/vae/. Defaults follow the ComfyUI SFT template (25 steps, CFG 2.5, er_sde/simple, skip-layer guidance on layer 22); a moss_image_base_* file defaults to 50 steps, CFG 3, euler. Sizes on a /16 grid, 1–2 MP recommended. LoRAs are DiT-only (LoraLoaderModelOnly).',
  },
};

function buildWorkflow(modelConfig, generationParams) {
  const { architecture } = modelConfig;
  if (!architecture) throw new Error('Model config is missing architecture.');
  const profile = profiles[architecture];
  if (!profile) throw new Error(`Unknown architecture "${architecture}". Valid: ${Object.keys(profiles).join(', ')}`);
  // Strip null/undefined so each profile's defaults fill in properly
  const given  = Object.fromEntries(Object.entries({ ...modelConfig, ...generationParams }).filter(([, v]) => v != null));
  const params = { ...variantDefaults(architecture, modelConfig), ...given };
  return { workflow: applyDevicePlacement(profile.build(params), modelConfig), architecture };
}

// Defaults that follow from which weights a model entry points at (e.g. a "turbo" file).
function variantDefaults(architecture, modelConfig) {
  const file = modelConfig?.unetName || modelConfig?.checkpoint;
  if (!file) return {};
  return profiles[architecture]?.variants?.find(v => new RegExp(v.match, 'i').test(file))?.defaults ?? {};
}

function getDefaults(architecture, modelConfig = null) {
  const profile = profiles[architecture];
  if (!profile) throw new Error(`Unknown architecture: ${architecture}`);
  return { ...profile.defaults, ...variantDefaults(architecture, modelConfig) };
}

module.exports = {
  buildWorkflow,
  getDefaults,
  architectures: Object.keys(profiles),
  archVariants: Object.fromEntries(Object.entries(profiles).map(([k, p]) => [k, p.variants ?? []])),
  archMeta: ARCH_META,
};
