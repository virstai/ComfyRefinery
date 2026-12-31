# Anima

A flow-matching diffusion model using Qwen-3 as its text encoder and a custom Qwen-Image VAE. Requires the `er_sde` sampler, available in recent ComfyUI builds or via the RES4LYF custom node pack.

## Files needed in ComfyUI

| Field | File | ComfyUI folder |
|---|---|---|
| UNet | e.g. `anima.safetensors` | `models/diffusion_models/` |
| CLIP-L (text encoder) | e.g. `qwen_3_06b_base.safetensors` | `models/clip/` or `models/text_encoders/` |
| VAE | Qwen-Image VAE — see release page | `models/vae/` |
| Adapter model *(optional, adapter mode only)* | e.g. `ip_adapter.safetensors` | `models/ipadapter/` |
| ControlNet-LLLite weights *(optional)* | e.g. `anima-lllite-pose-1.safetensors` | `models/model_patches/` |

## Where to download

- **Anima UNet + VAE** — [circlestone-labs/Anima on Hugging Face](https://huggingface.co/circlestone-labs/Anima) or [Civitai](https://civitai.com/models/2458426/anima-official)
- **Qwen-3 encoder** — see the Anima release notes for the specific quantised filename
- **ControlNet-LLLite weights** — [Comfy-Org/Anima-LLLite](https://huggingface.co/Comfy-Org/Anima-LLLite) (pose, depth, lineart, scribble, any-test-like)
- **Anima IP-Adapter weights** — [LuciferTC/Anima-IP-Adapter](https://huggingface.co/LuciferTC/Anima-IP-Adapter)

## Required custom nodes

- **RES4LYF** *(for the `er_sde` sampler, if not in your ComfyUI build)* — [ClownsharkBatwing/RES4LYF](https://github.com/ClownsharkBatwing/RES4LYF)
- **comfyui_controlnet_aux** *(only for pose and structural ControlNet — provides the preprocessors)* — [Fannovel16/comfyui_controlnet_aux](https://github.com/Fannovel16/comfyui_controlnet_aux)
- **ComfyUI-Anima_IP-Adapter** *(only for adapter reference mode)* — [LuciferTC9527/ComfyUI-Anima_IP-Adapter](https://github.com/LuciferTC9527/ComfyUI-Anima_IP-Adapter)

LLLite itself needs no node pack: ComfyRefinery uses the native `ModelPatchLoader` + `AnimaLLLiteApply` nodes (ComfyUI ≥ 0.29).

## ControlNet (LLLite)

LLLite is a lightweight ControlNet variant for Anima's DiT. Put the weights in `models/model_patches/`
(files kept in `models/controlnet/` for the older kohya-ss node pack can be symlinked).

**Match the weights to the UNet.** Published files are trained on Anima Base, which has 28 blocks. Anima 2.9B
models have 40, with the original blocks at different positions, so a 28-block file lands on the wrong layers:
ComfyUI reports no error and the control has almost no effect. Use weights trained on or remapped to 40 blocks
with 2.9B models.

### Pose

1. In the model editor, select pose weights in the **ControlNet model** dropdown
2. In a workflow step, set **Pose mode** to `auto` (LLM decides per prompt) or `always`

A draft is rendered with the step's own model from a detection-friendly prompt, DWPose extracts a skeleton
from it, and the main generation follows that skeleton. The DWPose detector models download on first use.
If no person can be detected in the draft, the step fails rather than generating without pose control.
Strength defaults to 1.0; lower values let the text prompt override the pose.

### Structural

Controls the layout with a map taken from an image: the previous step's output, or the first uploaded reference.

1. In the model editor, select the weights under **Structural ControlNet** and the matching preprocessor
2. In a workflow step, set **Image inputs** to `Structural ControlNet`

| Weights | Preprocessor |
|---|---|
| `anima-lllite-depth-1` | Depth |
| `anima-lllite-lineart-1` | Lineart anime |
| `anima-lllite-scribble-1` | Scribble |
| `anima-lllite-any-test-like-v2` | Lineart anime, Scribble, or None (grayscale image) |
| `anima-lllite-pose-1` | Pose — takes the pose from your image instead of a draft |
| Weights that take a prepared map (3D pose, regional colours) | None |

Pose and structural control can be active in the same step. Inpainting weights need a mask, which
ComfyRefinery doesn't provide.

## Reference adapter (IP-Adapter)

1. Install the custom node pack above and place the weights in `models/ipadapter/`
2. In the model editor, select them in the **Adapter model** dropdown
3. Set a workflow step's **Image inputs** to `Adapter`

The SigLIP2 vision encoder downloads on first use. Only the first image is used (the previous step's output
when there is one). Weight defaults to 1.0; lower it (0.5–0.8) if the reference overrides the prompt.

## Notes

CFG scale applies. `er_sde` at 30–35 steps is a common starting point. Check the model release page for current recommended settings.
