# HunyuanVideo (1.0 / 1.5)

Tencent's open video model, text-to-video and image-to-video. Native ComfyUI nodes only. **Use 1.5 for new
setups**: at 8.3B parameters it is lighter than 1.0, looks better, and supports a negative prompt.

The version is picked from the UNet file name. Keep `hunyuanvideo1.5` in it, or the 1.0 graph is built.

## HunyuanVideo 1.5

| Field | File | ComfyUI folder |
|---|---|---|
| UNet — T2V | `hunyuanvideo1.5_720p_t2v_fp16.safetensors` (16.7 GB) or `hunyuanvideo1.5_480p_t2v_cfg_distilled_fp8_scaled.safetensors` (8.3 GB) | `models/diffusion_models/` |
| UNet — I2V | `hunyuanvideo1.5_720p_i2v_fp16.safetensors` or `hunyuanvideo1.5_720p_i2v_cfg_distilled_fp8_scaled.safetensors` | `models/diffusion_models/` |
| Text encoder | `qwen_2.5_vl_7b_fp8_scaled.safetensors` (9.4 GB) | `models/text_encoders/` |
| Second text encoder | `byt5_small_glyphxl_fp16.safetensors` (0.4 GB) | `models/text_encoders/` |
| VAE | `hunyuanvideo15_vae_fp16.safetensors` | `models/vae/` |
| CLIP Vision *(I2V only)* | `sigclip_vision_patch14_384.safetensors` | `models/clip_vision/` |

All files: [Comfy-Org/HunyuanVideo_1.5_repackaged](https://huggingface.co/Comfy-Org/HunyuanVideo_1.5_repackaged/tree/main/split_files).

| File name contains | Default size | Steps | CFG (Guidance) |
|---|---|---|---|
| `720p` | 1280×720 | 20 | 6 |
| `480p` | 848×480 | 20 | 6 |
| `cfg_distilled` | as above | 20 | 1 (half the time per step; no negative prompt) |
| `step_distilled` (480p I2V) | 848×480 | 8 | 1 |

Clips default to 121 frames at 24 fps. Tencent samples with 50 steps; 20 is ComfyUI's template value and a
good balance. The flow shift follows Tencent's table: 5 at 480p; at 720p, 9 for text-to-video and 7 for
image-to-video.

The `sr` (super-resolution) files and latent upsamplers in the same repo are not wired up.

## HunyuanVideo 1.0

| Field | File | ComfyUI folder |
|---|---|---|
| UNet — T2V | `hunyuan_video_t2v_720p_bf16.safetensors` | `models/diffusion_models/` |
| UNet — I2V | `hunyuan_video_v2_replace_image_to_video_720p_bf16.safetensors` | `models/diffusion_models/` |
| Text encoder | `llava_llama3_fp8_scaled.safetensors` | `models/text_encoders/` |
| Second text encoder | `clip_l.safetensors` | `models/text_encoders/` |
| VAE | `hunyuan_video_vae_bf16.safetensors` | `models/vae/` |
| CLIP Vision *(I2V only)* | `llava_llama3_vision.safetensors` | `models/clip_vision/` |

All files: [Comfy-Org/HunyuanVideo_repackaged](https://huggingface.co/Comfy-Org/HunyuanVideo_repackaged/tree/main/split_files).

Defaults: 848×480, 73 frames, 20 steps, guidance 6, shift 7. 1.0 is guidance-distilled, so there is no
negative prompt.

## Notes

- **CLIP Vision** is optional for image-to-video. Without it the start image still drives the clip, but the
  model gets less information about its content.
- **Frame counts** are 4n+1; ComfyUI rounds down to the next valid one.
- **Dimensions follow the input image** for image-to-video, unless the step sets both `width` and `height`:
  the image's aspect ratio is fitted to the default pixel budget on a 16 px grid, with neither edge longer
  than the default long edge. Set one dimension to keep it and let the other follow.
