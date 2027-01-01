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

- **comfyui_controlnet_aux** *(for pose and structural ControlNet; not needed for maps you made yourself)* — [Fannovel16/comfyui_controlnet_aux](https://github.com/Fannovel16/comfyui_controlnet_aux)
- **ComfyUI-Anima_IP-Adapter** *(only for adapter reference mode)* — [LuciferTC9527/ComfyUI-Anima_IP-Adapter](https://github.com/LuciferTC9527/ComfyUI-Anima_IP-Adapter)

LLLite itself needs no node pack: ComfyRefinery uses the native `ModelPatchLoader` + `AnimaLLLiteApply` nodes (ComfyUI ≥ 0.29).

## ControlNet (LLLite)

ControlNet controls **where things go and what shape they have**. The prompt still decides what is drawn and in
which style. Anima uses a lightweight kind called LLLite. Pick the one that fits:

| You want to… | Use | You provide |
|---|---|---|
| copy the layout, outlines or pose of a picture | [Structural](#structural-follow-a-picture) | a picture, or the previous step's result |
| turn a sketch into a finished image | [Structural](#structural-follow-a-picture), scribble weights | the sketch |
| place bodies with a 3D pose, or mark areas with colours | [3D pose and regional maps](#3d-pose-and-regional-maps) | a map you made |
| get help with a pose, without a picture | [Pose](#pose-from-an-automatic-draft) | only the prompt |
| keep a character's look rather than the layout | [Reference adapter](#reference-adapter-ip-adapter) | a picture of the character |

### Before you start

1. Download the weights and put them in ComfyUI's `models/model_patches/` folder (not `models/controlnet/`).
2. Install the `comfyui_controlnet_aux` node pack and restart ComfyUI. It is not needed for maps you made yourself.
3. Reload the ComfyRefinery page so the new files show up in the lists.

**Use weights made for your model.** The weights linked above are for Anima Base and fine-tunes of it. They do
almost nothing on **Anima 2.9B**, and there is no error: the picture is simply ignored. (Base has 28 blocks and
2.9B has 40, so the control lands on the wrong layers.) 2.9B needs weights trained on or converted for it, which
those repos don't offer. Without them, use a Base model for the step that needs ControlNet.

### Structural: follow a picture

It is set up in two places: the model holds the weights, and the workflow step switches them on.

1. **Models** → your Anima model → **Structural ControlNet**: select the weights, for example
   `anima-lllite-depth-1`, and the **Preprocessor** from the table below. Save the model.
2. **Workflows** → your workflow → the generate step → **Image inputs**: set **Mode** to
   `Structural ControlNet`. Save, and click **Use** so the workflow is the active one.
3. **Generate**: add your picture as the first reference image, write the prompt and start.

The preprocessor turns your picture into the kind of map the weights understand, so the two must match:

| Weights | Preprocessor | What is copied |
|---|---|---|
| `anima-lllite-depth-1` | Depth | overall shapes and what is near or far; a good first choice |
| `anima-lllite-lineart-1` | Lineart anime | the outlines, closely |
| `anima-lllite-scribble-1` | Scribble | rough shapes, for sketches |
| `anima-lllite-any-test-like-v2` | Lineart anime, Scribble, or None for a grayscale image | depends on the preprocessor |
| `anima-lllite-pose-1` | Pose | the body position, loosely |
| `anima_3dpose_6200`, `anima_3dpose_outline_7000`, `anima_regional_4335` | None | see [3D pose and regional maps](#3d-pose-and-regional-maps) |

Each preprocessor downloads its own model the first time it is used.

**Which picture is used:** in the first step, the first reference image you upload. In a later step, the previous
step's result, unless you set **Picture to use** to `Uploaded reference` (in the workflow step, or in the run view
for one session).

**Settings in the step:**

- **Strength** (default 0.9): how firmly the layout is held. Lower it if the result sticks too close to the picture.
- **End at** (0–1, default 1): the part of the steps the control stays active for. At 0.65 it lets go after 65% of
  the steps, which leaves the model more freedom in the details.

**If it doesn't work:**

| What you see | Check |
|---|---|
| the picture is ignored | weights selected on the model; the step's **Mode**; the workflow is the active one; a reference image is uploaded; the weights fit your model (Base or 2.9B) |
| the layout is wrong or messy | the preprocessor matches the weights |
| the result copies too much | lower **Strength** or **End at**, or use depth instead of lineart |
| the weights are not in the list | they are in `models/model_patches/`; reload the page |
| an error about a missing node | `comfyui_controlnet_aux` is installed and ComfyUI was restarted |

Inpainting weights need a mask, which ComfyRefinery doesn't provide.

### 3D pose and regional maps

These weights follow a map you make yourself. A 3D pose map shows how bodies stand; a regional map marks with flat
colours which area each subject fills.

| Weights | Map | Strength | End at |
|---|---|---|---|
| `anima_3dpose_6200` | shaded 3D body on black | 1.0 | 1.0 |
| `anima_3dpose_outline_7000` | the same with coloured outlines, for overlapping bodies | 1.0 | 1.0 |
| `anima_regional_4335` | one flat colour per subject or object, black for the rest | 1.0 | 1.0 for strict shapes, 0.3 for loose placement |

1. Make the map in the same aspect ratio as the output, and save it as an image.
   [ComfyUI_toyxyz_test_nodes](https://github.com/toyxyz/ComfyUI_toyxyz_test_nodes) has a **3D Pose Editor** and a
   **Region painter** for this. You only need that pack to make maps, and any drawing or 3D program works too.
2. Follow the [Structural](#structural-follow-a-picture) steps with these weights, the preprocessor set to
   **None**, and the map as the first reference image.
3. In the workflow step, enter the values from the table and leave **Pass references to LLM** unticked, so the LLM
   doesn't describe the map in the prompt.

Colours only mark areas; they don't tie a part of the prompt to an area. Describe the positions in the prompt: "a
knight on the left, a fox on the right". A step takes one map, so pose and regional weights can't be combined yet.
The weights are trained on Anima Base 1.0 and carry its non-commercial license.

### Pose: from an automatic draft

You don't upload anything here. ComfyRefinery renders a quick draft from your prompt, reads the pose from it and
uses that pose for the real image.

1. **Models** → your Anima model → **Pose ControlNet**: select the pose weights. Save the model.
2. **Workflows** → the generate step → **Pose ControlNet**: set **Pose mode** to `auto` (the LLM decides per
   prompt) or `always`.

The v1 pose weights are weak: they nudge the stance rather than fix it. To hold a layout, use Structural with depth
or lineart weights. Strength defaults to 1.0; lower values let the prompt override the pose. If no person is found
in the draft, the step fails rather than generating without pose control. The pose detector downloads on first use.

Pose and Structural can be active in the same step.

## Reference adapter (IP-Adapter)

1. Install the custom node pack above and place the weights in `models/ipadapter/`
2. In the model editor, select them in the **Adapter model** dropdown
3. In a workflow step, under **Image inputs**, set **Mode** to `Adapter`

The SigLIP2 vision encoder downloads on first use. Only one image is used: your first reference, or in a later step
the previous step's result unless **Picture to use** says otherwise. Weight defaults to 1.0; lower it (0.5–0.8) if the reference overrides the prompt.

