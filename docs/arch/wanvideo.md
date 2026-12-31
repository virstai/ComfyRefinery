# WanVideo (Wan 2.2)

Alibaba's open video model. ComfyRefinery uses native ComfyUI nodes only. Three model shapes are supported:

| Model | Files | Modes | Size and rate | VAE |
|---|---|---|---|---|
| **Wan 2.2 14B** | two UNets (high-noise + low-noise expert) | T2V and I2V are separate weights | 832×480 or 1280×720, 16 fps | `wan_2.1_vae` |
| **Wan 2.2 5B TI2V** | one UNet | T2V and I2V in one file | 1280×704, 24 fps | `wan2.2_vae` |
| **Wan 2.1 14B** | one UNet | T2V and I2V are separate weights | 832×480, 16 fps | `wan_2.1_vae` |

## Files needed in ComfyUI

### 14B — text-to-video or image-to-video

| Field | T2V file | I2V file | ComfyUI folder |
|---|---|---|---|
| High-noise UNet | `wan2.2_t2v_high_noise_14B_fp8_scaled.safetensors` | `wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors` | `models/diffusion_models/` |
| Low-noise UNet | `wan2.2_t2v_low_noise_14B_fp8_scaled.safetensors` | `wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors` | `models/diffusion_models/` |
| Text encoder | `umt5_xxl_fp8_e4m3fn_scaled.safetensors` | same | `models/text_encoders/` |
| VAE | `wan_2.1_vae.safetensors` | same | `models/vae/` |
| Turbo LoRA (high noise) *(optional)* | `wan2.2_t2v_lightx2v_4steps_lora_v1.1_high_noise.safetensors` | `wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors` | `models/loras/` |
| Turbo LoRA (low noise) *(optional)* | `wan2.2_t2v_lightx2v_4steps_lora_v1.1_low_noise.safetensors` | `wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors` | `models/loras/` |

### 5B TI2V

| Field | File | ComfyUI folder |
|---|---|---|
| High-noise UNet field | `wan2.2_ti2v_5B_fp16.safetensors` | `models/diffusion_models/` |
| Low-noise UNet field | leave blank | |
| Text encoder | `umt5_xxl_fp8_e4m3fn_scaled.safetensors` | `models/text_encoders/` |
| VAE | `wan2.2_vae.safetensors` | `models/vae/` |

> The two VAEs are not interchangeable. The 14B models work in the Wan 2.1 latent space (16 channels), the
> 5B model in its own (48 channels); the wrong one fails with a channel mismatch.

All files: [Comfy-Org/Wan_2.2_ComfyUI_Repackaged](https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/tree/main/split_files). Wan 2.1: [Comfy-Org/Wan_2.1_ComfyUI_repackaged](https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/tree/main/split_files).

## Recommended settings

| Parameter | 14B | 14B + turbo LoRAs | 5B TI2V | Wan 2.1 14B |
|---|---|---|---|---|
| Steps | 20 | 4 | 20 | 20 |
| CFG (Guidance) | 3.5 | 1 (fixed) | 5 | 5 |
| Shift | 5 | 5 | 8 | 8 |
| Sampler / scheduler | `euler` / `simple` | `euler` / `simple` | `uni_pc` / `simple` | `euler` / `simple` |
| Default clip | 832×480, 81 frames | same | 1280×704, 121 frames | 832×480, 81 frames |

Defaults follow the file name (`5b`, `wan2.1`); everything else is treated as Wan 2.2 14B. A renamed 5B file is
still recognised by its VAE, but set size, rate and sampler yourself.

## How the 14B pair is sampled

Each expert covers half the steps, through two `KSamplerAdvanced` nodes: high-noise from step 0 to the
midpoint, keeping the leftover noise, then low-noise to the end. Each has its own `ModelSamplingSD3`.

**Turbo LoRAs** (lightx2v) cut this to 2 + 2 steps, roughly ten times faster, with somewhat less motion. They
come as a pair: set both fields or neither. The builder fixes CFG at 1 while they are set, because any other
value burns the image, and the negative prompt has no effect.

## Image-to-video

The previous step's output, or the first uploaded reference, becomes the first frame. The 14B models take it
through `WanImageToVideo`; the 5B model has it written into the latent by `Wan22ImageToVideoLatent`. CLIP
Vision is not used by Wan 2.2.

**Dimensions follow the input image.** Unless the step sets both `width` and `height`, the size is derived
from the image's aspect ratio, fitted to the model's default pixel budget, with neither edge longer than the
default long edge. Set one dimension to keep it and let the other follow. Sizes snap to 16 px (32 px for 5B).

## Notes

- **Frame counts** are 4n+1; ComfyUI rounds down to the next valid one.
- **Negative prompt:** blank uses Wan's official one, in Chinese, which the model was trained with.
- **Quantization:** pre-quantized files (`_fp8_scaled`) use `default`.
- **Memory:** the 14B experts are loaded one after the other, about 14 GB each at fp8. ComfyUI offloads to
  system RAM, so 16 GB cards work with enough RAM. The 5B model is the light option.
