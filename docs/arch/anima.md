# Anima

A 2B anime and illustration model by CircleStone Labs, with a Qwen 3 0.6B text encoder and the Qwen-Image VAE.
It follows both booru tags and plain sentences. Native ComfyUI nodes only for generation.

## Files needed in ComfyUI

| Field | File | ComfyUI folder |
|---|---|---|
| UNet | `anima-base-v1.0.safetensors`, `anima-aesthetic-v1.1.safetensors` or `anima-turbo-v1.2.safetensors` (4.2 GB each), or a community fine-tune | `models/diffusion_models/` |
| Text encoder | `qwen_3_06b_base.safetensors` | `models/text_encoders/` |
| VAE | `qwen_image_vae.safetensors` | `models/vae/` |
| Adapter model *(optional, adapter mode only)* | e.g. `ip_adapter-Character_Reference-10.safetensors` | `models/ipadapter/` |
| ControlNet-LLLite weights *(optional)* | e.g. `anima-lllite-depth-1.safetensors` | `models/model_patches/` |

## Where to download

- **Model, text encoder, VAE** — [circlestone-labs/Anima](https://huggingface.co/circlestone-labs/Anima/tree/main/split_files)
- **ControlNet-LLLite weights** — [Comfy-Org/Anima-LLLite](https://huggingface.co/Comfy-Org/Anima-LLLite/tree/main/model_patches) (pose, depth, lineart, scribble, any-test-like)
- **3D pose and regional LLLite weights** — [toyxyz/Anima_ControlNet-LLLite](https://huggingface.co/toyxyz/Anima_ControlNet-LLLite)
- **IP-Adapter weights** — [LuciferTC/Anima-IP-Adapter](https://huggingface.co/LuciferTC/Anima-IP-Adapter)

## Recommended settings

| Parameter | Base / Aesthetic | Turbo |
|---|---|---|
| Steps | 30–50 (default 35) | 8–12 (default 10) |
| CFG scale | 4–5 (default 5) | 1 |
| Sampler / scheduler | `er_sde` / `simple` | `er_sde` / `simple` |
| Negative prompt | works well | no effect |

A file with `turbo` in its name gets the Turbo defaults. `er_sde` is part of ComfyUI; the RES4LYF pack is not
needed. **Aesthetic** is Base tuned for a more polished default look, **Base** is the better one for LoRAs and
for varied styles.

## Required custom nodes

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
The v1 pose weights are weak: they nudge the stance rather than fix it. When the layout matters, use depth or
lineart weights in Structural mode, which hold it closely.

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
| `anima_3dpose_6200`, `anima_3dpose_outline_7000`, `anima_regional_4335` | None — see below |

Pose and structural control can be active in the same step. Inpainting weights need a mask, which
ComfyRefinery doesn't provide.

### 3D pose and regional maps

These weights follow a map you prepare yourself instead of one extracted from an image:

| Weights | Map | Strength | End at step % |
|---|---|---|---|
| `anima_3dpose_6200` | shaded 3D body on black | 1.0 | 1.0 |
| `anima_3dpose_outline_7000` | the same with coloured outlines, for overlapping bodies | 1.0 | 1.0 |
| `anima_regional_4335` | one flat colour per subject or object, black for the rest | 1.0 | 1.0 for strict shapes, 0.3 for loose placement |

1. Make the map. [ComfyUI_toyxyz_test_nodes](https://github.com/toyxyz/ComfyUI_toyxyz_test_nodes) has a **3D Pose
   Editor** and a **Region painter** for this; save their image output. The pack is only needed to make maps, and
   any drawing or 3D program works too.
2. In the model editor, select the weights under **Structural ControlNet** and set the preprocessor to **None**
3. In the workflow step, set **Image inputs** to `Structural ControlNet` and enter the values above (the defaults,
   0.9 and 0.65, are meant for extracted maps)
4. Upload the map as the first reference, with the same aspect ratio as the output. Leave **Pass
   references to LLM** unticked, so the LLM doesn't describe the map in the prompt.

The weights are trained on Anima Base 1.0 and carry its non-commercial license. A step takes one map, so pose and
regional weights can't be combined yet. Colours only mark areas: they don't tie a prompt to a region, so describe
positions in the prompt ("a knight on the left, a fox on the right").

## Reference adapter (IP-Adapter)

1. Install the custom node pack above and place the weights in `models/ipadapter/`
2. In the model editor, select them in the **Adapter model** dropdown
3. Set a workflow step's **Image inputs** to `Adapter`

The SigLIP2 vision encoder downloads on first use. Only the first image is used (the previous step's output
when there is one). Weight defaults to 1.0; lower it (0.5–0.8) if the reference overrides the prompt.

