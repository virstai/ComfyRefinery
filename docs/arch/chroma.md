# Chroma1-HD

An 8.9B model derived from Flux.1 Schnell and retrained as a normal, undistilled model: it uses real CFG
and a working negative prompt. Apache 2.0. Native ComfyUI nodes only.

## Files needed in ComfyUI

| Field | File | ComfyUI folder |
|---|---|---|
| UNet | `Chroma1-HD-fp8mixed.safetensors` (9.2 GB) or `Chroma1-HD.safetensors` (17.8 GB) | `models/diffusion_models/` |
| Text encoder | `t5xxl_fp8_e4m3fn_scaled.safetensors` (or `t5xxl_fp16`, or a flan-t5-xxl build) | `models/text_encoders/` |
| VAE | `ae.safetensors` (the Flux.1 VAE) | `models/vae/` |

Only T5 is needed: Chroma has no CLIP-L.

## Where to download

- **Chroma1-HD** — [Comfy-Org/Chroma1-HD_repackaged](https://huggingface.co/Comfy-Org/Chroma1-HD_repackaged); original at [lodestones/Chroma1-HD](https://huggingface.co/lodestones/Chroma1-HD)
- **T5 encoder** — [comfyanonymous/flux_text_encoders](https://huggingface.co/comfyanonymous/flux_text_encoders)
- **VAE** — [Comfy-Org/z_image_turbo](https://huggingface.co/Comfy-Org/z_image_turbo/tree/main/split_files/vae) (`ae.safetensors`)

## Recommended settings

| Parameter | Value |
|---|---|
| Resolution | 1024×1024 |
| Steps | 26–40 (default 26) |
| Guidance | 3–4 (default 3.5) |
| Sampler / scheduler | `euler` / `beta` |

## Notes

- **Guidance is CFG here**, unlike Flux.1. Each step samples twice, and the negative prompt matters.
  The builder therefore ships a default negative prompt, adapted from
  ComfyUI's template; a negative prompt on the step replaces it.
- `T5TokenizerOptions` turns off prompt padding, which Chroma was trained without.
