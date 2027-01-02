# Flux 2 (Dev / Klein)

Black Forest Labs' second generation. It uses a language model as its text encoder and accepts reference
images natively. Always split-loaded. Native ComfyUI nodes only.

| Model | Size | Text encoder | Steps | Guidance / CFG |
|---|---|---|---|---|
| **Dev** | 32B | Mistral 3 Small | 20 | guidance 4, CFG 1 |
| **Klein 4B** / **9B** | 4B / 9B | Qwen 3 4B / 8B | 4 | CFG 1 |
| **Klein Base 4B** / **9B** | 4B / 9B | Qwen 3 4B / 8B | 20 | CFG 5, negative prompt works |

Defaults follow the file name: `klein` selects the 4-step defaults, `klein` plus `base` the CFG 5 ones,
anything else the Dev ones.

## Files needed in ComfyUI

| Field | File | ComfyUI folder |
|---|---|---|
| UNet | `flux2_dev_fp8mixed.safetensors` (35.5 GB), `flux-2-klein-4b.safetensors` or `flux-2-klein-base-4b.safetensors` (7.8 GB), or a Klein 9B file | `models/diffusion_models/` |
| Text encoder — Dev | `mistral_3_small_flux2_fp8.safetensors` (also `_bf16`, `_fp4_mixed`) | `models/text_encoders/` |
| Text encoder — Klein 4B | `qwen_3_4b.safetensors` (8 GB) or `qwen_3_4b_fp4_flux2.safetensors` (3.9 GB) | `models/text_encoders/` |
| Text encoder — Klein 9B | `qwen_3_8b_fp8mixed.safetensors` (8.7 GB; also `_fp4mixed`) | `models/text_encoders/` |
| VAE | `flux2-vae.safetensors` | `models/vae/` |

> The encoder must match the model; the wrong size fails with a shape error. The VAE is **not** the
> Flux.1 `ae.safetensors`: Flux 2 has its own 128-channel latent space.

## Where to download

- **Dev + encoder + VAE** — [Comfy-Org/flux2-dev](https://huggingface.co/Comfy-Org/flux2-dev)
- **Klein 4B + encoder + VAE** — [Comfy-Org/flux2-klein-4B](https://huggingface.co/Comfy-Org/flux2-klein-4B)
- **Klein 9B encoder + VAE** — [Comfy-Org/flux2-klein-9B](https://huggingface.co/Comfy-Org/flux2-klein-9B); the 9B weights are at [black-forest-labs/FLUX.2-klein-9B](https://huggingface.co/black-forest-labs/FLUX.2-klein-9B) *(requires accepting the licence)*
- **Turbo LoRA for Dev** *(optional, 8 steps)* — `Flux_2-Turbo-LoRA_comfyui.safetensors` in [Comfy-Org/flux2-dev](https://huggingface.co/Comfy-Org/flux2-dev). Add it as an always-on LoRA and set the step's **Steps** to 8.

## Reference images

In a workflow step, set **Draw from a picture** to *Reference adapter*. Each reference is scaled to about 1 MP, encoded with the VAE and
attached to the prompt with `ReferenceLatent`. No adapter file or CLIP Vision model is needed. Say in the
prompt what each image is for ("the woman from image 1, in the style of image 2"). References add to
sampling time and memory roughly in proportion to their number.

## Notes

- **CFG and the negative prompt are for Klein Base only.** Dev and distilled Klein are guidance-distilled:
  leave CFG at 1. Dev uses the **Guidance** field instead.
- **Scheduler:** `Flux2Scheduler` works out the noise schedule from the image size, as in ComfyUI's
  templates. Choosing a scheduler on the step replaces it with `BasicScheduler`.
- **img2img** runs the full number of steps on the last part of the schedule, so a 4-step Klein model still
  gets 4 steps.
- Model entries saved with the Flux.1 VAE need switching to `flux2-vae.safetensors`.
