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
  },
  flux2: {
    label:        'Flux 2 (Dev / Klein)',
    loadingMode:  'split',
    capabilities: { lora: true, adapter: true, controlNet: false },
    fields:       { unetName: true, clipName: true, vaeName: true, guidance: true },
  },
  sd3: {
    label:        'SD 3 / SD 3.5',
    loadingMode:  'checkpoint',
    capabilities: { lora: true, adapter: false, controlNet: false },
    fields:       { checkpoint: true, vae: true, cfgScale: true, negativePrompt: true },
  },
  chroma: {
    label:        'ChromaHD',
    loadingMode:  'split',
    capabilities: { lora: true, adapter: false, controlNet: false },
    fields:       { unetName: true, clipName: true, vaeName: true, guidance: true, negativePrompt: true },
    notes:        'No custom nodes required. Needs a T5 encoder (e.g. t5xxl_flan_latest_float8_e4m3fn_scaled_stochastic.safetensors) in the text_encoders folder.',
  },
  anima: {
    label:        'Anima',
    loadingMode:  'split',
    capabilities: { lora: true, adapter: true, controlNet: true, structuralControlNet: true },
    fields:       { unetName: true, clipL: true, vaeName: true, cfgScale: true, negativePrompt: true, adapterModel: 'ipa', adapterWeight: true, controlNetModel: 'model_patch', structuralControlNetModel: 'model_patch' },
    notes:        'Requires Qwen-3 text encoder (qwen_3_06b_base.safetensors) and Qwen-Image VAE. The er_sde sampler is available in recent ComfyUI builds or via the RES4LYF custom node pack. ControlNet uses Anima-LLLite weights in models/model_patches/ through native ComfyUI nodes (core ≥ 0.29); pose and the other preprocessors need Fannovel16/comfyui_controlnet_aux. LLLite weights must match the UNet: files trained on Anima Base (28 blocks) have almost no effect on 40-block Anima 2.9B models unless remapped, and ComfyUI reports no error. Reference adapter mode needs LuciferTC9527/ComfyUI-Anima_IP-Adapter and uses the first reference image only.',
  },
  wanvideo: {
    label:        'WanVideo (Wan 2.2)',
    loadingMode:  'split',
    capabilities: { lora: false, adapter: false, controlNet: false },
    videoArch:    true,
    dimMultiple:  16,
    followInputAspect: true,
    fields:      {
      unetName:          true,
      unetName2:         true,
      modelQuantization: ['default', 'fp8_e4m3fn', 'fp8_e4m3fn_fast', 'fp8_e5m2'],
      clipName:          true,
      vaeName:           true,
      guidance:          true,
    },
    fieldHints:  {
      unetName:  'High-noise expert — e.g. wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors',
      unetName2: 'Low-noise expert — e.g. wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors (leave blank for 5B TI2V)',
    },
    fieldLabels: {
      modelQuantization: 'Model quantization',
    },
    notes:       'No custom nodes required — uses native ComfyUI nodes. Primary mode is image-to-video (I2V). 14B MoE: set both UNet fields (two-sampler cascade). 5B TI2V: first UNet field only. Pre-quantized models (e.g. _fp8_scaled) should use "default" quantization.',
  },
  hunyuanvideo: {
    label:        'HunyuanVideo',
    loadingMode:  'split',
    capabilities: { lora: false, adapter: false, controlNet: false },
    videoArch:    true,
    dimMultiple:  16,
    followInputAspect: true,
    fields:       { unetName: true, clipL: true, clipName: true, vaeName: true, clipVisionModel: true, guidance: true },
    fieldHints:   {
      clipName: 'LLaVA text encoder — llava_llama3_fp8_scaled.safetensors',
    },
    notes:       'Native ComfyUI nodes, no custom node pack. Main model goes in models/diffusion_models/. Requires two text encoders: clip_l.safetensors (CLIP-L) and llava_llama3_fp8_scaled.safetensors. For image-to-video also set CLIP Vision to llava_llama3_vision.safetensors.',
  },
  ltxvideo: {
    label:        'LTX-Video',
    loadingMode:  'checkpoint',
    capabilities: { lora: false, adapter: false, controlNet: false },
    videoArch:    true,
    dimMultiple:  32,
    followInputAspect: true,
    fields:       { checkpoint: true, clipName: 'always', distilledLoraName: 'lora', enableAudio: 'toggle', guidance: true },
    fieldHints:   {
      clipName:          'Text encoder — e.g. gemma_3_12B_it_fp4_mixed.safetensors (models/text_encoders/)',
      distilledLoraName: 'Optional distilled guidance LoRA — e.g. ltx-2.3-22b-distilled-lora-384.safetensors',
      enableAudio:       'Generate audio alongside video. No extra model download needed — audio VAE is embedded in the checkpoint.',
    },
    notes:       'Checkpoint goes in models/checkpoints/. Text encoder (Gemma 3 for LTX-2.3) goes in models/text_encoders/. Distilled guidance LoRA goes in models/loras/. Uses built-in ComfyUI nodes (LTXAVTextEncoderLoader, LTXVConditioning, etc.) — no custom node pack required.',
  },
  minimaxh3: {
    label:           'MiniMax H3 (Hailuo 3)',
    loadingMode:     'split',
    capabilities:    { lora: false, adapter: false, controlNet: false },
    videoArch:       true,
    dimMultiple:  32,
    followInputAspect: true,
    referenceToVideo: true,
    maxReferences:    9,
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
      audioVaeName:         'Audio VAE — minimax_h3_audio_vae_fp32.safetensors. Leave blank to skip audio generation.',
      distilledLoraName:    'Optional 8-step turbo LoRA for FL2VA (~2× faster, small quality cost). Step count defaults to 8 automatically while active — clear this field for maximum quality at 20 steps.',
      refDistilledLoraName: 'Optional 4-step turbo LoRA for Ref2VA. Step count defaults to 4 automatically while active.',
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
    label:        'CogVideoX',
    loadingMode:  'checkpoint',
    capabilities: { lora: false, adapter: false, controlNet: false },
    videoArch:    true,
    dimMultiple:  8,
    // CogVideoX weights are fixed-resolution (720×480) — never follow the input image's ratio.
    followInputAspect: false,
    fields:       { checkpoint: true, vae: true, clipName: true, cfgScale: true },
    notes:       'Requires kijai/ComfyUI-CogVideoXWrapper. The wrapper auto-downloads models to models/CogVideo/. T5 encoder goes in models/clip/. Available in 2B, 5B, and 5B-I2V variants — no 9B variant exists.',
  },
  zimage: {
    label:        'Z-Image',
    loadingMode:  'split',
    capabilities: { lora: true, adapter: false, controlNet: false },
    fields:       { unetName: true, clipName: true, vaeName: true, cfgScale: true, negativePrompt: true },
    notes:        'No custom nodes required — uses standard ComfyUI nodes. Diffusion model goes in models/diffusion_models/, text encoder (Qwen 3 4B) in models/text_encoders/, VAE in models/vae/.',
  },
  krea2: {
    label:        'Krea 2',
    loadingMode:  'split',
    capabilities: { lora: true, adapter: false, controlNet: false },
    fields:       { unetName: true, clipName: true, vaeName: true, cfgScale: true, negativePrompt: true },
    notes:        'No custom nodes required, but needs a recent ComfyUI build with Krea 2 support. Diffusion model goes in models/diffusion_models/, Qwen3-VL-4B text encoder in models/text_encoders/, Qwen-Image VAE in models/vae/. Defaults target Krea 2 Turbo (8 steps, CFG 1.0); for Krea 2 Raw set steps ~52 and CFG 3.0–3.5. LoRAs use LoraLoaderModelOnly (DiT only, text encoder untouched).',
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
    notes:        'No custom nodes required — native ComfyUI nodes (core ≥ 0.42; the edit encoder from 0.43). Diffusion model (moss_image_sft_* or moss_image_base_*) goes in models/diffusion_models/, the Qwen3.5-9B text encoder in models/text_encoders/, flux2-vae_small.safetensors in models/vae/. Defaults follow the ComfyUI SFT template (25 steps, CFG 2.5, er_sde/simple, skip-layer guidance on layer 22); the Base checkpoint prefers 50 steps, CFG 3, euler. Sizes on a /16 grid, 1–2 MP recommended. LoRAs are DiT-only (LoraLoaderModelOnly).',
  },
};

function buildWorkflow(modelConfig, generationParams) {
  const { architecture } = modelConfig;
  if (!architecture) throw new Error('Model config is missing architecture.');
  const profile = profiles[architecture];
  if (!profile) throw new Error(`Unknown architecture "${architecture}". Valid: ${Object.keys(profiles).join(', ')}`);
  // Strip null/undefined so each profile's defaults fill in properly
  const merged = { ...modelConfig, ...generationParams };
  const params = Object.fromEntries(Object.entries(merged).filter(([, v]) => v != null));
  return { workflow: applyDevicePlacement(profile.build(params), modelConfig), architecture };
}

function getDefaults(architecture) {
  const profile = profiles[architecture];
  if (!profile) throw new Error(`Unknown architecture: ${architecture}`);
  return { ...profile.defaults };
}

module.exports = {
  buildWorkflow,
  getDefaults,
  architectures: Object.keys(profiles),
  archMeta: ARCH_META,
};
