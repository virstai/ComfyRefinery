# Flux.1

Black Forest Labs' Flux.1, a 12B flow-matching model with strong prompt adherence. Two releases: **Dev**
(guidance-distilled, non-commercial licence) and **Schnell** (4 steps, Apache 2.0). Native ComfyUI nodes only.

## Files needed in ComfyUI

### Option A — Single checkpoint

| Field | File | ComfyUI folder |
|---|---|---|
| Checkpoint | `flux1-dev-fp8.safetensors` or `flux1-schnell-fp8.safetensors` (17.2 GB) | `models/checkpoints/` |

These files hold the diffusion model, both text encoders and the VAE, so nothing else is needed. The
original `flux1-dev.safetensors` holds the diffusion model only; use it with option B.

### Option B — Split loading

| Field | File | ComfyUI folder |
|---|---|---|
| UNet | `flux1-dev.safetensors`, `flux1-schnell.safetensors` or an fp8 UNet-only build | `models/diffusion_models/` |
| CLIP-L | `clip_l.safetensors` | `models/text_encoders/` |
| T5-XXL | `t5xxl_fp8_e4m3fn_scaled.safetensors` (5.2 GB) or `t5xxl_fp16.safetensors` (9.8 GB) | `models/text_encoders/` |
| VAE | `ae.safetensors` | `models/vae/` |

### Redux *(optional — reference adapter)*

| Field | File | ComfyUI folder |
|---|---|---|
| Adapter model | `flux1-redux-dev.safetensors` | `models/style_models/` |
| CLIP Vision | `sigclip_vision_patch14_384.safetensors` | `models/clip_vision/` |

Press **Rescan** under **Components → Adapters**, and check there that the Redux file has its CLIP Vision file selected.
Then set **Draw from a picture** to *Reference adapter* in the workflow step and pick Redux as the **Adapter file**.

## Where to download

- **All-in-one checkpoints** — [Comfy-Org/flux1-dev](https://huggingface.co/Comfy-Org/flux1-dev), [Comfy-Org/flux1-schnell](https://huggingface.co/Comfy-Org/flux1-schnell)
- **Original weights** — [black-forest-labs/FLUX.1-dev](https://huggingface.co/black-forest-labs/FLUX.1-dev) *(requires accepting the licence)*, [black-forest-labs/FLUX.1-schnell](https://huggingface.co/black-forest-labs/FLUX.1-schnell)
- **Text encoders** — [comfyanonymous/flux_text_encoders](https://huggingface.co/comfyanonymous/flux_text_encoders)
- **VAE** — [Comfy-Org/z_image_turbo](https://huggingface.co/Comfy-Org/z_image_turbo/tree/main/split_files/vae) hosts the same `ae.safetensors` without a licence gate
- **Redux** — [Comfy-Org/Flux1-Redux-Dev](https://huggingface.co/Comfy-Org/Flux1-Redux-Dev)
- **CLIP Vision** — [Comfy-Org/sigclip_vision_384](https://huggingface.co/Comfy-Org/sigclip_vision_384)

## Recommended settings

| Parameter | Dev | Schnell |
|---|---|---|
| Steps | 20–30 (default 20) | 4 (default when the file name contains `schnell`) |
| Guidance | 3.5; lower (2–3) looks less glossy | no effect |
| Sampler / scheduler | `euler` / `simple` | `euler` / `simple` |

## Notes

- **Guidance is not CFG.** The value is an input to the model (`FluxGuidance`); sampling always runs one
  pass per step, so there is no negative prompt.
- **Graph:** `BasicGuider` + `SamplerCustomAdvanced`, following ComfyUI's Flux templates, with a 16-channel
  empty latent (`EmptySD3LatentImage`).
- **Redux** carries the look and subject of the reference images. It works best with a short prompt, since
  the image tokens can drown out a long one.
