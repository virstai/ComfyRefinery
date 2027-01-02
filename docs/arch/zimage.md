# Z-Image

**Architecture key:** `zimage`
**Loading mode:** Split (UNETLoader + CLIPLoader + VAELoader)
**Custom nodes required:** None for generation; `comfyui_controlnet_aux` for the ControlNet preprocessors

Z-Image is a 6B single-stream diffusion transformer from Alibaba's Tongyi Lab, Apache 2.0. Two releases:

- **Base** — undistilled. CFG, negative prompts, and the better starting point for LoRA training.
- **Turbo** — distilled to 8 steps at CFG 1. Fast; the negative prompt has no effect.

- HuggingFace: [Tongyi-MAI/Z-Image](https://huggingface.co/Tongyi-MAI/Z-Image), [Tongyi-MAI/Z-Image-Turbo](https://huggingface.co/Tongyi-MAI/Z-Image-Turbo)
- GitHub: [Tongyi-MAI/Z-Image](https://github.com/Tongyi-MAI/Z-Image)

---

## Model files

| Field | File | ComfyUI folder |
|---|---|---|
| UNet | Turbo: `z_image_turbo_int8_convrot.safetensors` (6.2 GB) or `z_image_turbo_bf16.safetensors` (12.3 GB). Base: `z_image_bf16.safetensors` | `models/diffusion_models/` |
| Text encoder | `qwen_3_4b.safetensors` (8 GB), `_fp8_mixed` (5.6 GB) or `_fp4_mixed` (3.5 GB) | `models/text_encoders/` |
| VAE | `ae.safetensors` (the Flux.1 VAE) | `models/vae/` |
| ControlNet *(optional)* | Fun ControlNet Union — see [ControlNet](#controlnet) | `models/model_patches/` |

Downloads: [Comfy-Org/z_image_turbo](https://huggingface.co/Comfy-Org/z_image_turbo/tree/main/split_files) and [Comfy-Org/z_image](https://huggingface.co/Comfy-Org/z_image/tree/main/split_files). The text
encoder and VAE are the same for both.

---

## Recommended settings

| Parameter | Turbo | Base |
|---|---|---|
| Resolution | 1024×1024 | 1024×1024 (512×512 to 2048×2048) |
| Steps | 8 | 25–50 |
| CFG scale | 1 | 3–5 |
| Sampler / scheduler | `res_multistep` / `simple` | `res_multistep` / `simple` |
| Negative prompt | no effect | works well |

A file with `turbo` in its name gets the Turbo defaults; anything else gets 25 steps at CFG 4. If you rename
a Turbo file, set steps and CFG on the workflow step.

---

## Capabilities

### LoRA

Standard `LoraLoader` chain (UNet and text encoder). Base is the version meant for training.

### img2img (init-image)

Supported. Default denoise is 0.6.

### ControlNet

Alibaba's **Z-Image Fun ControlNet Union** covers pose, depth, canny, soft edge and scribble in one file. It is
a model patch, applied with the native `ModelPatchLoader` + `QwenImageDiffsynthControlnet` nodes. Turbo and
Base need different files:

| Model | File | Repo |
|---|---|---|
| Turbo | `Z-Image-Turbo-Fun-Controlnet-Union-2.1-lite-2602-8steps.safetensors` (2 GB) or the full `…-2.1-2602-8steps` (6.7 GB) | [alibaba-pai/Z-Image-Turbo-Fun-Controlnet-Union-2.1](https://huggingface.co/alibaba-pai/Z-Image-Turbo-Fun-Controlnet-Union-2.1) |
| Base | `Z-Image-Fun-Controlnet-Union-2.1-lite.safetensors` (2 GB) or the full `…-2.1` (6.7 GB) | [alibaba-pai/Z-Image-Fun-Controlnet-Union-2.1](https://huggingface.co/alibaba-pai/Z-Image-Fun-Controlnet-Union-2.1) |

1. Put the file in `models/model_patches/` and install [Fannovel16/comfyui_controlnet_aux](https://github.com/Fannovel16/comfyui_controlnet_aux).
2. Open **Components → ControlNets** and press **Rescan**.
3. In the workflow's generate step, press **+ Add ControlNet** and pick the file. **Turn the picture into** chooses
   what to copy: depth (the default), pose, soft edges, canny or scribble.
4. Choose the **Picture it follows**: one you upload in the prompt bar, the previous step's result, or *No picture: pose from the prompt*, which needs no picture.

To follow two kinds at once, for example pose and depth, add the same file twice with different settings.

The recommended strength is 0.65–1.0. **End at** defaults to 1, which keeps the control active for all steps. The full
files follow the map more closely than the lite ones. The `Tile` files in the same repos are not wired up.

### Adapter (reference images)

Not available: no adapter weights have been released for Z-Image.

---

## Notes

- `ModelSamplingAuraFlow` is applied at shift 3, as in ComfyUI's templates. LoRAs go before it, control
  patches after it.
- At CFG 1 the negative branch is never sampled, so the builder skips encoding it.
