# Anima

A 2B anime and illustration model by CircleStone Labs, with a Qwen 3 0.6B text encoder and the Qwen-Image VAE.
It follows both booru tags and plain sentences. Native ComfyUI nodes only for generation.

## Files needed in ComfyUI

| Field | File | ComfyUI folder |
|---|---|---|
| UNet | `anima-base-v1.0.safetensors`, `anima-aesthetic-v1.1.safetensors` or `anima-turbo-v1.2.safetensors` (4.2 GB each), or a community fine-tune | `models/diffusion_models/` |
| Text encoder | `qwen_3_06b_base.safetensors` | `models/text_encoders/` |
| VAE | `qwen_image_vae.safetensors` | `models/vae/` |
| Reference adapter *(optional)* | e.g. `ip_adapter-Character_Reference-10.safetensors` | `models/ipadapter/` |
| ControlNet-LLLite weights *(optional)* | e.g. `anima-lllite-any-test-like-v2.safetensors` | `models/model_patches/` |
| Anima Control Pose *(optional)* | `anima_pose_preview2.safetensors` | `models/loras/` |

## Where to download

- **Model, text encoder, VAE** — [circlestone-labs/Anima](https://huggingface.co/circlestone-labs/Anima/tree/main/split_files)
- **ControlNet-LLLite weights** — [Comfy-Org/Anima-LLLite](https://huggingface.co/Comfy-Org/Anima-LLLite/tree/main/model_patches) (start with `anima-lllite-any-test-like-v2`)
- **3D pose and regional LLLite weights** — [toyxyz/Anima_ControlNet-LLLite](https://huggingface.co/toyxyz/Anima_ControlNet-LLLite)
- **Anima Control Pose** — [Claquasse/Anima-Control-Pose](https://huggingface.co/Claquasse/Anima-Control-Pose) (only `anima_pose_preview2.safetensors`)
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

- **comfyui_controlnet_aux** *(for ControlNets that read a photo or drawing, and for the pose draft; not needed for maps you made yourself)* — [Fannovel16/comfyui_controlnet_aux](https://github.com/Fannovel16/comfyui_controlnet_aux)
- **Anima Control Apply** *(only for Anima Control Pose)* — the [`anima_control_lora`](https://huggingface.co/Claquasse/Anima-Control-Pose/tree/main/comfyui/anima_control_lora) folder
- **ComfyUI-Anima_IP-Adapter** *(only for the reference adapter)* — [LuciferTC9527/ComfyUI-Anima_IP-Adapter](https://github.com/LuciferTC9527/ComfyUI-Anima_IP-Adapter)

LLLite itself needs no node pack: ComfyRefinery uses the native `ModelPatchLoader` + `AnimaLLLiteApply` nodes (ComfyUI ≥ 0.29).

## ControlNet (LLLite)

A ControlNet makes the image follow a picture: its outlines, its depth or a pose. The prompt still decides what is
drawn and in which style. Anima uses a small kind of ControlNet called LLLite.

### Set it up

1. Put the weights in ComfyUI's `models/model_patches/` folder (not `models/controlnet/`), and install the
   `comfyui_controlnet_aux` node pack. Restart ComfyUI.
2. Open **Components → ControlNets** and press **Rescan**. Each file is listed with what it follows. This is only
   needed once per new file.
3. Open **Workflows** → your workflow → the generate step → **ControlNets** and press **+ Add ControlNet**. Pick
   the file, leave **Picture it follows** on *Uploaded picture*, and save. Click **Use** so the workflow is
   the active one.
4. On **Generate**, a box for the picture now waits next to the prompt, for example **Lines**. Add your picture
   there, write the prompt and start.

The picture can be an ordinary photo or drawing; it is turned into the map the weights read. Changing the step's
model keeps the ControlNets. You only pick another file when the new model needs one.

### Which weights

| You want to copy | Weights | Listed as | Trained on |
|---|---|---|---|
| outlines, or a sketch | **`anima-lllite-any-test-like-v2`** | Several kinds | Base 1.0 |
| a 3D pose map you made | `anima_3dpose_6200`, or `anima_3dpose_outline_7000` for overlapping bodies | 3D pose map | Base 1.0 |
| areas marked with colours | `anima_regional_4335` | Region colour map | Base 1.0 |
| depth: overall shapes, near and far | `anima-lllite-depth-1` | Depth | Preview 3 |
| a pose, from a photo or a pose skeleton | **`anima_pose_preview2`** ([setup](#anima-control-pose)) | Pose | Base 1.0 |
| a pose (older, weak) | `anima-lllite-pose-1` | Pose | Preview 3 |
| outlines, or a sketch (older) | `anima-lllite-lineart-1`, `anima-lllite-scribble-1`, `anima-lllite-any-test-like-1` | Line art, Scribble, Several kinds | Preview 3 |

- **Start with `any-test-like-v2`.** It reads line art, sketches and grayscale pictures. In the ControlNet's card,
  **Turn the picture into** chooses between them; the default is anime line art.
- **The files ending in `-1` were made for Anima Preview 3**, a test version from before Base 1.0. They still work on
  Base 1.0 with somewhat reduced quality. Depth has no newer version yet.
- **Depth maps** are made with Depth Anything V2, which the depth weights were trained on.
- **Inpainting weights** need a mask, which ComfyRefinery does not provide.

**Anima 2.9B needs its own weights.** Everything above is for Anima Base and fine-tunes of it. On 2.9B these files
do almost nothing, without an error from ComfyUI (Base has 28 blocks, 2.9B has 40). ComfyRefinery compares the file
names and warns you. If you have weights made for 2.9B that are not recognised, set **Made for** on the Components page.

### Settings

| Setting | What it does |
|---|---|
| **Picture it follows** | *Uploaded picture*, *Previous step's result* (later steps), *This step's start image* (img2img), *Picture saved in the workflow*, or *No picture: pose from the prompt* (see [Pose](#pose)) |
| **Strength** | how firmly the picture is followed, 0.9 by default. Lower it if the result copies too much |
| **End at** (under **More**) | the part of the steps the ControlNet is active for, 1 by default. At 0.65 it lets go after 65% of the steps, which leaves more freedom in the details |

Defaults per file can be changed on the **Components** page. In the run view you can change the picture, the strength
or switch a ControlNet off for one session. A step can use several ControlNets at once.

### Pose

There are four ways to control a pose:

1. **A 3D pose map** with the `anima_3dpose` weights. You make the map yourself, see below.
2. **A picture with the pose you want, copying only the pose.** Use `anima_pose_preview2`, see
   [Anima Control Pose](#anima-control-pose). A ready-made pose skeleton (the coloured stick figure on black) works too: tick *This is already a
   pose skeleton* under the picture.
3. **A picture with the pose you want, copying its outlines too.** Use `any-test-like-v2`. It follows the picture
   closely, so clothes and body shape carry over.
4. **No picture at all.** Add `anima_pose_preview2` and set **Picture it follows** to *No picture: pose
   from the prompt*. ComfyRefinery first renders a quick draft from your prompt, reads the pose from it, and the real image
   follows that pose. **When** decides if this happens for every image or only when the LLM asks for it. If no person
   is found in the draft, the step stops with an error.

`anima-lllite-pose-1` is weak: it nudges the stance, does not fix hands or exact gestures, and can ignore the pose
entirely. Use one of the ways above instead. With any of them, describing the pose in the prompt helps.

#### Anima Control Pose

Anima Control Pose is not an LLLite file. It is a LoRA that reads a pose skeleton, with a node from its author.

1. Put `anima_pose_preview2.safetensors` in `models/loras/`, **not** in `models/model_patches/`. Keep the file name:
   ComfyRefinery recognises it by that. `adapter_model.safetensors` in the same place is not needed.
2. Copy the folder `comfyui/anima_control_lora` from its page into ComfyUI's `custom_nodes/` and restart ComfyUI. The
   other folder there, `ComfyUI-anima-pose-control`, is not needed: ComfyRefinery reads the pose with
   `comfyui_controlnet_aux`.
3. Press **Rescan** on the Components page. The file is listed under **ControlNets** as *Anima Control Pose*, not under
   LoRAs. A note says so if ComfyUI does not have the node yet. Add it to a step
   like any other ControlNet.

- It is made for Anima Base 1.0 and fine-tunes of it, and does not work on 2.9B.
- It works best at around 1024x1024 pixels in total, which is the default.
- Set **Image size** to *Automatic*, or use a picture of the same shape as the image. A small figure with much empty
  space around it is followed loosely.
- It is an early version. Standing poses work best; running, jumping and sitting can fail, and hands can merge. Try
  another seed first. A higher **Strength** (up to 2) follows the pose more closely but can cost quality.
- There is no **End at** setting: it is active for all steps.
- The weights carry Anima Base's non-commercial license.

### 3D pose and regional maps

These weights read a map you made, not a photo. A 3D pose map shows how bodies stand. A region map marks with flat
colours which area each subject fills.

| Weights | Map | Strength | End at |
|---|---|---|---|
| `anima_3dpose_6200` | shaded 3D body on black | 1.0 | 1.0 |
| `anima_3dpose_outline_7000` | the same with coloured outlines | 1.0 | 1.0 |
| `anima_regional_4335` | one flat colour per subject or object, black for the rest | 1.0 | 1.0 for strict shapes, 0.3 for loose placement |

1. Make the map and save it as an image. Set **Image size** to *Automatic* in the step to get an image of the same shape.
   [ComfyUI_toyxyz_test_nodes](https://github.com/toyxyz/ComfyUI_toyxyz_test_nodes) has a **3D Pose Editor** and a
   **Region painter** for this. You only need that pack to make maps, and any drawing or 3D program works too.
2. Add the weights to the step as described above. The box in the prompt bar is called **3D pose map** or
   **Region map**.

Draw each area in the rough outline of its subject: plain ovals or boxes can show up as shapes in the image. Colours
only mark areas; they don't tie a part of the prompt to an area. Describe the positions in the prompt: "a
knight on the left, a fox on the right". The weights carry Anima Base's non-commercial license.

### If it doesn't work

| What you see | Check |
|---|---|
| the picture is ignored | the image shows a warning when a ControlNet had no picture or the weights are for another model size. Click the picture in the prompt bar to see what it is used for, and check that the workflow is the active one |
| the layout is wrong or messy | open the image and look at the map under **ControlNets**. If it is empty or wrong, try another **Turn the picture into**. If you uploaded a finished map, click it in the prompt bar and tick *This is already …, use it as it is* |
| the ControlNet has little effect | the step also starts from a picture (img2img): raise **Denoise**, or set **Draw from a picture** to *None*. The `-1` pose file is weak by itself |
| a warning says the pose was read a second way | the figure was hard to find in the picture. Open the image and check the skeleton under **ControlNets** |
| a warning says no person was found | the pose could not be read from the picture. A clearer picture of one whole figure helps. If it already is a pose skeleton, tick *This is already a pose skeleton* |
| the result copies too much, or small things in the picture turn into something else (ribbons become ears, or a second head) | lower **Strength**, for example to 0.6. Depth also copies hair, clothes and accessories; use a pose ControlNet to take over only the stance |
| the image has bars or the figure is cut off | set **Image size** to *Automatic* in the step so the image takes the shape of the picture, and upload the picture without added bars. Open the image to see what was done to each picture |
| a file is missing from the list | it is in `models/model_patches/` (Anima Control Pose: `models/loras/`); press **Rescan** on the Components page |
| a file is not recognised | set **What it follows** on the Components page |
| an error about a missing node | `comfyui_controlnet_aux` (`AnimaControlApply`: the `anima_control_lora` folder) is installed and ComfyUI was restarted |

## Reference adapter (IP-Adapter)

The adapter takes over a character's look from a picture, not the layout.

1. Install the custom node pack above, place the weights in `models/ipadapter/` and press **Rescan** under
   **Components → Adapters**.
2. In the workflow step, set **Draw from a picture** to *Reference adapter* and pick the **Adapter file**.

The SigLIP2 vision encoder downloads on first use. Only one image is used: the first picture set to *Reference
adapter*, or in a later step the previous step's result unless **Picture to use** says otherwise. Weight defaults to
1.0; lower it (0.5–0.8) if the reference overrides the prompt.
