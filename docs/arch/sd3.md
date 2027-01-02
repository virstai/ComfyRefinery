# SD 3 / SD 3.5

Stability AI's third-generation model, a Multimodal Diffusion Transformer (MMDiT). Loaded as a single
checkpoint. SD 3.5 Large and Medium are the versions worth using. Native ComfyUI nodes only.

## Files needed in ComfyUI

| Field | File | ComfyUI folder |
|---|---|---|
| Checkpoint | `sd3.5_large_fp8_scaled.safetensors` (14.9 GB) or `sd3.5_medium_incl_clips_t5xxlfp8scaled.safetensors` (11.6 GB) | `models/checkpoints/` |
| VAE *(optional)* | Leave blank to use the one in the checkpoint | `models/vae/` |

> The checkpoint must include the text encoders. Both files above do; Stability's own
> `sd3.5_large.safetensors` does not and fails at the prompt encode.

## Where to download

- **Recommended** — [Comfy-Org/stable-diffusion-3.5-fp8](https://huggingface.co/Comfy-Org/stable-diffusion-3.5-fp8)
- **Original weights** — [stabilityai/stable-diffusion-3.5-large](https://huggingface.co/stabilityai/stable-diffusion-3.5-large), [stabilityai/stable-diffusion-3.5-large-turbo](https://huggingface.co/stabilityai/stable-diffusion-3.5-large-turbo), [stabilityai/stable-diffusion-3.5-medium](https://huggingface.co/stabilityai/stable-diffusion-3.5-medium) *(require accepting the licence)*

## Recommended settings

| Parameter | Large | Medium | Large Turbo |
|---|---|---|---|
| Steps | 28–40 | 40 | 4 (default when the file name contains `turbo`) |
| CFG | 4–4.5 | 4.5–5 | 1 |
| Negative prompt | yes | yes | no effect |
