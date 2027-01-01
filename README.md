# ComfyRefinery

A workflow orchestration layer on top of ComfyUI. Describe what you want, pick a
**Workflow**, and ComfyRefinery iterates: build prompt → generate → AI reviews →
optionally pause for human review → repeat until accepted. Workflows are reusable,
configurable chains of steps (generate → upscale → video → …), and each model builds up a
**skill** — a short prompt-engineering guide the LLM improves over time.

The prompt builder runs as a tool-calling **agent**: based on the step's settings it can
pick **LoRAs** from a registry (auto-detected per architecture, with trigger words and
descriptions you curate) and request a **pose ControlNet** guide — a draft image is
rendered from a pose description, a skeleton is extracted with DWPose, and the main
generation follows it.

All LLM features are individually optional. With all four disabled ComfyRefinery acts
as a pure ComfyUI frontend with structured workflows — no LLM server required.

> **Note:** This is a vibe-coded / AI-assisted project. Most features work, but many have not been fully human-tested — especially less common model architectures and more complex multi-step workflows. Expect rough edges and bugs.

## Prerequisites

- **Node.js** 22.19 or newer
- **ComfyUI** running, with the files for at least one model installed. Use a recent version: this release
  was checked against ComfyUI 0.50, and older ones may lack nodes that some architectures need
- **An OpenAI-compatible LLM** with vision support *(optional)* — Ollama (`gemma4:31b`,
  `llava:13b`), LM Studio, OpenAI, vLLM, or any server that speaks
  `/v1/chat/completions`. Required only when one or more LLM features are enabled.

## ComfyUI custom nodes and models

Most architectures work with stock ComfyUI. The table below lists every custom node
pack and special model type referenced across the architecture guides — install only
what you need for the archs you actually use.

### Custom node packs

| Pack | Repo | Required for | Archs |
|---|---|---|---|
| **ComfyUI_IPAdapter_plus** | [cubiq/ComfyUI_IPAdapter_plus](https://github.com/cubiq/ComfyUI_IPAdapter_plus) | Adapter reference mode (IPAdapter) | SD 1.5, SDXL |
| **comfyui_controlnet_aux** | [Fannovel16/comfyui_controlnet_aux](https://github.com/Fannovel16/comfyui_controlnet_aux) | Pose ControlNet (DWPose skeleton extractor) and structural ControlNet preprocessors (MiDaS depth, HED, lineart, scribble, canny, pose) | SD 1.5, SDXL, Anima, Z-Image |
| **ComfyUI-Anima_IP-Adapter** | [LuciferTC9527/ComfyUI-Anima_IP-Adapter](https://github.com/LuciferTC9527/ComfyUI-Anima_IP-Adapter) | Adapter reference mode on Anima | Anima |
| **ComfyUI-MultiGPU** | [pollockjj/ComfyUI-MultiGPU](https://github.com/pollockjj/ComfyUI-MultiGPU) | Device placement: load text encoders or VAEs on another GPU or the CPU (model settings) | All |

Every architecture generates on ComfyUI's built-in nodes alone; the packs above are only for the
optional features listed.

### Special model files

Some architectures need model files that sit outside the usual checkpoint/VAE/LoRA
categories:

| Model | File(s) | Folder | Used for |
|---|---|---|---|
| **DWPose detectors** | `yolox_l.onnx`, `dw-ll_ucoco_384.onnx` | Auto-downloaded by `comfyui_controlnet_aux` | Person detection + keypoint extraction for pose pre-pass (SD 1.5, SDXL, Anima, Z-Image) |
| **Anima-LLLite weights** | e.g. `anima-lllite-pose-1.safetensors` | `models/model_patches/` | Anima pose and structural ControlNet — from [Comfy-Org/Anima-LLLite](https://huggingface.co/Comfy-Org/Anima-LLLite) |
| **Illustrious XL structural CNs** | `illustriousXLv0.1_depth_midas_fp16.safetensors`, `illustriousXLv0.1_Softedge_fp16.safetensors` | `models/controlnet/` | Structural ControlNet on Illustrious XL checkpoints — from [MIC-Lab/illustriousXLv0.1_controlnet](https://huggingface.co/MIC-Lab/illustriousXLv0.1_controlnet); use eps-trained CNs with eps checkpoints |
| **Flux Redux** | `flux1-redux-dev.safetensors` + `sigclip_vision_patch14_384.safetensors` | `models/style_models/`, `models/clip_vision/` | Adapter reference mode on Flux.1 |
| **HunyuanVideo CLIP Vision** | `sigclip_vision_patch14_384.safetensors` (1.5) or `llava_llama3_vision.safetensors` (1.0) | `models/clip_vision/` | Image-to-video conditioning on HunyuanVideo |
| **Z-Image Fun ControlNet Union** | `Z-Image-Turbo-Fun-Controlnet-Union-2.1-lite-2602-8steps.safetensors` (Turbo) or `Z-Image-Fun-Controlnet-Union-2.1-lite.safetensors` (Base) | `models/model_patches/` | Pose and structural ControlNet on Z-Image — see [docs/arch/zimage.md](docs/arch/zimage.md) |
| **Krea 2 style reference LoRA** | `krea2_style_reference.safetensors` | `models/loras/` | Adapter reference mode on Krea 2 — from [Comfy-Org/Krea-2](https://huggingface.co/Comfy-Org/Krea-2/tree/main/loras) |
| **MOSS-Image edit LoRA** | `moss_image_edit_lora_rank_64_bf16.safetensors` | `models/loras/` | Adapter reference mode on MOSS-Image — see [docs/arch/mossimage.md](docs/arch/mossimage.md) |
| **LTX-2.3 spatial upscaler** | `ltx-2.3-spatial-upscaler-x2-1.1.safetensors` | `models/latent_upscale_models/` | Two-stage sampling on LTX-Video — see [docs/arch/ltxvideo.md](docs/arch/ltxvideo.md) |

See each architecture's guide in [`docs/arch/`](docs/arch/) for exact filenames, download
links, and step-by-step setup instructions.

---

## Install

```bash
git clone https://github.com/virstai/ComfyRefinery.git
cd ComfyRefinery
npm install
npm run ui:build
```

## Run

```bash
npm start
```

Opens on **http://localhost:3000**. Override the port with `PORT=8080 npm start`.

## First-time setup

ComfyRefinery is an orchestration layer — it builds prompts, submits workflows to
ComfyUI, and reviews the results. **ComfyUI must already be running** with your model
files in place before the app is useful.

Two things need to be configured before generating:

- **Model** — a named entry that points to model files already present in ComfyUI
  (checkpoint, UNet, VAE, CLIP, etc.). ComfyRefinery reads what's available directly
  from ComfyUI, so it only lists files ComfyUI can actually load.
- **Workflow** — a pipeline (generate → upscale → …) that references one or more
  Models. You must have at least one Model before you can create a Workflow.

### Step 1 — Settings

Open **Settings** (⚙) and fill in:

- **ComfyUI URL** — default `http://127.0.0.1:8188`. Change if ComfyUI is on another
  host or port.
- **LLM base URL** *(optional)* — any OpenAI-compatible server, e.g.
  `http://127.0.0.1:11434/v1` for Ollama or `https://api.openai.com/v1` for OpenAI.
- **API key** *(optional)* — leave blank for local servers.
- **LLM model** *(optional)* — the model name your server exposes (e.g. `gemma4:31b`).
  When image review or vision guidance is enabled the model must support image inputs.

### Step 2 — Add a Model

Open **Models** (⊞) and click **Add model**:

1. Choose an **architecture** (SDXL, Flux, SD 1.5, …). Each architecture shows a
   short note describing which files and folders ComfyUI expects, and whether any
   custom nodes are required.
2. Fill in the file fields. The dropdowns are populated from ComfyUI's own file lists —
   if they are empty, click **Reload asset lists** (this calls ComfyUI's API to refresh
   its model cache and re-reads all available files). Files must already be present in
   the correct ComfyUI folder for their type:

   | Field | ComfyUI folder |
   |---|---|
   | Checkpoint | `models/checkpoints/` |
   | UNet / diffusion model | `models/diffusion_models/` or `models/unet/` |
   | VAE | `models/vae/` |
   | CLIP / text encoder | `models/clip/` or `models/text_encoders/` |
   | IP-Adapter | `models/ipadapter/` |
   | CLIP Vision | `models/clip_vision/` |
   | ControlNet model (SD 1.5, SDXL) | `models/controlnet/` |
   | ControlNet model (Anima, Z-Image) | `models/model_patches/` |
   | LoRA | `models/loras/` |
   | Redux style model (Flux.1) | `models/style_models/` |
   | Upscale model | `models/upscale_models/` |
   | Spatial upscaler (LTX-Video) | `models/latent_upscale_models/` |

3. Give the model a label and save.

The **System** page shows which architectures your ComfyUI can run and which optional node packs are
installed. Check it first if a model fails to start.

### Step 3 — Add a Workflow

Open **Workflows** (▶) and click **Add workflow**:

1. Add a **generate step** and select the Model you just created.
2. Configure resolution, sampler, and scheduler.
3. Under **Image inputs**, configure how reference images and (for step 2+) the
   previous step's output are used — init-image, adapter, tile or structural ControlNet, or ignored.
4. Optionally add an **upscale** or **video** step after the generate step.
5. Click **Use** to make it the active workflow.

### Optional — LoRAs

Open **LoRAs** (✦) and click **Rescan ComfyUI** to discover LoRA files. Each entry's
architecture is auto-detected from its training metadata where possible; assign it
manually otherwise (untagged LoRAs are never offered to the LLM). Add trigger words and
a description — the LLM uses these to decide when a LoRA helps.

In a workflow generate step you can then pin **always-on LoRAs** (e.g. turbo LoRAs —
remember to set the step's Steps/CFG to the LoRA's recommended values) and/or enable
**LLM may add LoRAs**, which lets the prompt-builder agent apply catalog LoRAs per
prompt. LLM LoRA selection requires the **Vision guidance & LoRA selection** LLM feature
to be enabled.

LoRAs are supported on every image architecture (SD 1.5, SDXL, SD3, Flux, Flux 2,
Chroma, Anima, Z-Image, Krea 2, MOSS-Image) and on LTX-Video and MiniMax H3 video steps
(always-on LoRAs only).

### Optional — Pose ControlNet

Supported on **SD 1.5**, **SDXL**, **Anima**, and **Z-Image**. Select the ControlNet weights in the
**model's** settings, then set a workflow step's **Pose mode** to `auto` (the LLM
decides per prompt) or `always`. A pose draft is rendered with the step's model from a
detection-friendly pose description, DWPose extracts the skeleton, and the main generation
follows it. If no pose can be extracted, the step fails rather than generating without
pose control. Strength below ~1.0 lets the prompt override the pose.

- **SD 1.5 / SDXL** use standard ComfyUI `ControlNetLoader` + `ControlNetApplyAdvanced`
  nodes (no custom nodes) — requires a matching OpenPose ControlNet model in
  `models/controlnet/` and `comfyui_controlnet_aux` for the DWPose extractor.
- **Anima** uses LLLite weights from `models/model_patches/` through native ComfyUI nodes
  (`ModelPatchLoader` + `AnimaLLLiteApply`, core ≥ 0.29) — see the in-app Anima setup guide.
- **Z-Image** uses the Fun ControlNet Union file from `models/model_patches/` through native nodes
  (`QwenImageDiffsynthControlnet`).

### Optional — Image input modes

Each generate step has an **Image inputs** section controlling how external images
influence generation. **Mode** sets how a picture is used. Which picture that is depends on the step:

- **First step** — the reference you upload in the prompt bar.
- **Later steps** — the setting **Picture to use**:

| Picture to use | What the step builds on |
|---|---|
| **Previous step's result** (default) | The chain: each step feeds the next. Uploaded references are not used to draw here |
| **Uploaded reference** | Your reference again, skipping the previous result. Without an upload, the previous result is used and the image shows a warning |
| **Both** (Adapter only, its default) | The previous result and your references together. Not on Anima, whose adapter reads one picture |

You can also change the picture and its denoise or strength **between runs**: each step in the run
view has the same choice. It applies to that session from the next ↻ Redo, ▶ From here or Continue;
**Reset to workflow** undoes it. Click an image to see what it was **made from**.

The modes:

- **Init-image (img2img)** — denoises at a configurable strength. Simple, but loses
  detail at any denoise value.
- **Adapter** — feeds the image in as a reference, via IPAdapter, Redux, ReferenceLatent or a reference LoRA.
  No denoising, but less spatially faithful.
- **Tile ControlNet** — the source image guides generation via tile ControlNet while
  the model renders from noise. Supported on **SD 1.5** and **SDXL**. Requires a tile
  ControlNet model in `models/controlnet/` (set in the model's settings). Strength
  defaults to 0.5.
- **Structural ControlNet** — copies the layout of a picture while the prompt decides what
  is drawn. It extracts a depth map or edge map from the source via an
  inline preprocessor node, then uses it as ControlNet guidance while the model runs as
  pure txt2img (no init image). The target model contributes all pixel-level aesthetic;
  only the composition is borrowed from the source. Ideal for cross-model chaining (e.g.
  Flux 2 Klein provides layout fidelity → Illustrious SDXL applies anime style).
  Supported on **SD 1.5**, **SDXL**, **Anima** and **Z-Image**. Requires a structural ControlNet model
  (set in the model's settings; without one the picture is ignored) and `comfyui_controlnet_aux`. See the
  model's guide for a walkthrough, e.g. [Anima](docs/arch/anima.md#structural-follow-a-picture).
- **Ignore** — no picture is used; the step draws from the prompt only. On a later step this
  breaks the chain, and the editor says so.

**Pass references to LLM** is separate: it shows your uploaded references to the LLM while it
writes the prompt, whatever the step draws from. It requires the Vision guidance & LoRA
selection feature.

### Step 4 — Generate

Type a prompt and click **Generate**. With default settings the LLM builds the prompt,
ComfyUI generates the image, and the AI reviews it — repeating until accepted or the
iteration limit is reached. Disable any or all LLM features in Settings to simplify or
remove the LLM from the loop entirely.

After a session finishes, each step keeps its results and can be revisited:

- **↻ Redo** (step header) re-runs just that step, appending a new variant/take —
  earlier steps keep their outputs (e.g. keep the generated image, roll new video takes).
- **▶ From here** re-runs a step *and everything after it*.
- **Continue** makes more images in the same session: every step runs again, and the LLM takes
  into account what was wrong with the earlier ones.
- All three use the prompt and reference images shown in the prompt bar, so you can edit the
  prompt or add a reference first. **Generate** starts a new session instead.
- Click any variant to open it. **▶ Use for … step** runs the following steps with it right
  away; **Mark as step output only** keeps it for the next "From here" run. The variant in
  use shows an `Output` badge. Navigate variants with the ‹ › arrows or arrow keys.

### Repeating an image: the seed

The **Seed** field next to **Generate** is blank by default, which means a new random seed for
every image. Type a number, or press **Keep last** (or **Use this seed** on any image), and every
run, redo and continue uses that seed in all steps until you press **Random**.

The same image needs the same seed, prompt, model and settings. The LLM words the prompt
differently each time, so turn **Prompt refinement** off to repeat an image exactly. When a
rejected image is retried with an unchanged prompt, the seed goes up by one, because the same
seed would only give the same image again. The seed that was used is shown with each image.

### Where the time goes

Each step header shows how long it took, split into **LLM** (writing prompts and reviewing) and
**ComfyUI** (pose guide and rendering), and the status bar shows the total. Click an image for
its own times. All tries count; waiting for your review does not. Loading a model counts
towards the side that loads it, and **switching** is the time spent unloading models or waiting
for other work when *Unload models when switching* is on.

---

## Settings

All settings are configured in-app via the **Settings** panel (⚙). No environment
variables are needed for application config — the only supported env var is `PORT`
to override the HTTP listen port.

### Connection

| Setting | Default | Notes |
|---|---|---|
| ComfyUI URL | `http://127.0.0.1:8188` | Base URL of your ComfyUI instance |
| LLM base URL | `http://127.0.0.1:11434/v1` | OpenAI-compatible endpoint; unused when all LLM features are off |
| API key | *(blank)* | Leave blank for Ollama / local servers |
| LLM model | *(blank)* | Model name as your server exposes it; must support vision if image review or vision guidance is enabled |
| Unload models when switching | on | Frees VRAM and RAM each time work moves between the LLM and ComfyUI, see below |

### Sharing a GPU between the LLM and ComfyUI

Both servers keep their models loaded after a request. With **Unload models when switching between the LLM
and ComfyUI** on, ComfyRefinery:

- asks the LLM server to unload its model before a ComfyUI job, and ComfyUI to free its models before an LLM call;
- does so only when the work changes sides, so several jobs in a row load their models once;
- lets running work on the other side finish first;
- shows a warning and carries on if an unload fails.

llama-swap, Ollama, LM Studio and Unsloth are recognised automatically, and only the configured LLM model is unloaded.
For another server, set its unload request under **Custom unload call**; without one, only ComfyUI is freed.
The API key is sent with a custom call when its URL is on the LLM server.
Nothing is unloaded when the LLM is a hosted API.

**Unsloth** needs two things:

- **Switch model by request** turned on in its API settings (it is off by default). Otherwise Unsloth does not
  load the model again after an unload, so ComfyRefinery leaves it loaded and shows a warning.
- an API key with full access. An *inference only* key can chat but not unload.

Models reload after every switch, which takes time. Turn the setting off when the LLM and ComfyUI run on
separate GPUs or machines.

### Review

These settings are hidden when **Image review** is disabled.

| Setting | Default | Notes |
|---|---|---|
| Max iterations | 3 | Maximum generate-review cycles per step; overridable per workflow step |
| Acceptance grace period | 10 s | Seconds to hold an accepted result before finalising; 0 = disabled |
| Human review | off | Pause for manual accept/reject after each iteration |
| Bypass grace period | off | Skip the grace period hold, finalise immediately on acceptance |

Per-step overrides for max iterations, grace period, and human review are available
in each workflow step's **Review** block (hidden when image review is globally off).

### LLM features

Four independent toggles control how much the LLM is involved. Disabling all four
removes the LLM from the generation loop entirely — only ComfyUI is needed.

| Feature | Default | What it does when enabled |
|---|---|---|
| **Prompt refinement** | on | The LLM rewrites the user's prompt using the model's skill before each generate. When off, the raw prompt is passed directly to ComfyUI with no modification. |
| **Image review** | on | After each generation the LLM reviews the image and returns a verdict. An answer without a clear verdict is asked for once more, then counts as a rejection. Rejected iterations retry with a refined prompt. When off, every generation auto-accepts on the first attempt. |
| **Learn from results** | on | The LLM improves each model's skill — a compact prompt-engineering guide — from accepted and rejected images. When off, every model uses its architecture's built-in default skill and no updates are written. |
| **Vision guidance & LoRA selection** | on | The LLM receives reference images for compositional guidance, and can select LoRAs from the registry via tool calling. When off, references are only used for diffusion (adapter/init-image/tile), and LoRA selection falls back to always-on LoRAs only. |

**Typical combinations:**

- **All on** — full AI loop: prompt built from skill, image reviewed and retried, skill
  learned over time, LoRAs and references inform the prompt.
- **Prompt refinement off** — raw user prompt goes to ComfyUI as-is; review still runs
  (a different seed on each retry), skill still updated.
- **Image review off** — one generation per step, auto-accepted; no LLM review calls.
  Fastest mode when you trust the prompt.
- **All off** — ComfyUI-only mode. No LLM server required. Prompts pass through
  unchanged, every generation accepts immediately, skills are not updated.

### Acceptance grace period

When the AI accepts an iteration the result is held for a configurable window. During
this time a **Refuse** button appears, letting you reject without restarting. After the
timer the session completes normally. You can also refuse after the session ends: click the
image, press **Refuse acceptance**, then **Continue** to keep iterating.

---

## Supported architectures

### Image

| Key | Name | Loader | LoRA | Adapter | Pose CN | Tile CN | Structural CN |
|---|---|---|---|---|---|---|---|
| `sd15` | SD 1.5 / SD 2.x | Checkpoint + optional external VAE | ✓ | IPAdapter | ✓ | ✓ | ✓ |
| `sdxl` | SDXL | Checkpoint + optional VAE + optional refiner | ✓ | IPAdapter | ✓ | ✓ | ✓ |
| `flux` | Flux.1 | Checkpoint, or split (UNet + CLIP-L + T5-XXL + VAE) | ✓ | Redux | — | — | — |
| `flux2` | Flux 2 (Dev / Klein) | Split only (UNet + CLIP/Mistral or Qwen-3 + VAE) | ✓ | ReferenceLatent | — | — | — |
| `sd3` | SD 3 / SD 3.5 | Checkpoint + optional external VAE | ✓ | — | — | — | — |
| `chroma` | Chroma1-HD | Split only (UNet + T5 encoder + VAE); standard ComfyUI nodes | ✓ | — | — | — | — |
| `anima` | Anima | Split only (UNet + CLIP/Qwen-3 + Qwen-Image VAE) | ✓ | IP-Adapter ¹ | LLLite ² | — | LLLite ² |
| `zimage` | Z-Image | Split only (UNet + CLIP/Qwen-3 4B + VAE); standard ComfyUI nodes | ✓ | — | Fun Union ² | — | Fun Union ² |
| `krea2` | Krea 2 | Split only (UNet + CLIP/Qwen3-VL-4B + Qwen-Image VAE); standard ComfyUI nodes | ✓ | Style LoRA ³ | — | — | — |
| `mossimage` | MOSS-Image | Split only (UNet + CLIP/Qwen3.5-9B + FLUX.2 small VAE); native ComfyUI ≥ 0.42 nodes | ✓ | Edit LoRA ⁴ | — | — | — |

¹ Uses the first reference image only; requires ComfyUI-Anima_IP-Adapter.  
² Anima (LLLite) and Z-Image (Fun ControlNet Union) ControlNets are model patches in `models/model_patches/` rather than standard ControlNets; pose and the other preprocessors come from comfyui_controlnet_aux.  
Structural CN: extracts depth/edges/pose from a previous step's output or a reference image as structure-only guidance while the model generates pure txt2img — used for cross-model style transfer (e.g. Flux 2 Klein → Illustrious SDXL). Requires comfyui_controlnet_aux preprocessor nodes and a matching ControlNet model.  
³ Up to three style references through the official style reference LoRA set on the model — see [docs/arch/krea2.md](docs/arch/krea2.md).  
⁴ MOSS-Image references go through the official edit LoRA (`TextEncodeMOSSImageEdit`, ComfyUI ≥ 0.43) set on the model — see [docs/arch/mossimage.md](docs/arch/mossimage.md).

Step defaults follow the model file where it matters: Turbo, Schnell, Klein, Raw and similar files get the
steps and CFG they were trained for, recognised by file name. The workflow editor shows the resulting
values, and anything set on the step wins.

### Video

Video architectures are used in **video steps** within a workflow. They generate a short
clip from the final prompt text (T2V), the previous step's output image (I2V), or
uploaded reference images (R2V, where supported). With **Prompt refinement** on, video
steps use a video-specific system prompt (motion, camera movement, scene dynamics). For I2V/R2V, the input image(s) are included in the LLM
prompt to guide motion description. Duration is set in seconds in the workflow editor
and converted to frames automatically. When the step's width/height are left blank,
I2V runs match the input image's aspect ratio (fitted to the model's pixel budget) —
so a portrait generate step chains into a portrait video.

| Key | Name | Loader | Audio |
|---|---|---|---|
| `wanvideo` | WanVideo (Wan 2.2) | Split (UNet × 2 for 14B, × 1 for 5B + UMT5 + VAE); optional 4-step turbo LoRAs | — |
| `hunyuanvideo` | HunyuanVideo 1.0 / 1.5 | Split (UNet + two text encoders + VAE) | — |
| `ltxvideo` | LTX-Video 2.3 | Checkpoint + Gemma 3 12B; optional distilled LoRA + spatial upscaler (two-stage) | ✓ ¹ |
| `cogvideox` | CogVideoX 1.5 | Split (UNet + T5-XXL + VAE); weights need `scripts/convert-cogvideox.js` | — |
| `minimaxh3` | MiniMax H3 (Hailuo 3) | Split (UNet + Qwen3-VL-32B + video/audio VAEs) | ✓ ² |

¹ LTX-Video 2.3 carries its audio VAE inside the checkpoint. Enable the **Generate audio** toggle in model settings; the output is a single MP4 with sound. See [docs/arch/ltxvideo.md](docs/arch/ltxvideo.md).

² MiniMax H3 generates native stereo audio in the same sampling pass — set the **Audio VAE file** in model settings (leave blank to skip audio). It is also the first architecture with reference-to-video: configure the optional **Ref2VA UNet file** and uploaded references route to `MiniMaxH3ReferenceToVideo` automatically, cited in the prompt as `<Picture 1>…<Picture N>`. Guidance-free (no negative prompt / CFG); optional turbo LoRAs (8 or 4 steps). Requires ComfyUI ≥ 0.30.0 — see [docs/arch/minimaxh3.md](docs/arch/minimaxh3.md).

---

## Development

```bash
npm run dev     # Express --watch on :3000 + Vite hot-reload on :5173
npm test        # all tests
```

---

## Native API

All endpoints under `/api`.

### Generate (SSE streams)

**`POST /api/generate`** — start a new session using the active workflow.

```json
{
  "prompt": "a cat on the moon",
  "references": [],
  "overrides": { "width": 1024, "height": 1024 }
}
```

**`POST /api/generate/continue/:id`** — resume an existing session (full re-run).

**`POST /api/generate/rerun/:id`** — partial re-run: body `{ "fromStep": 1, "toStep": 1 }`.
Runs only steps `fromStep..toStep` (default `toStep` = last), chaining from the kept
output of the step before `fromStep` (honoring any variant selection). Streams the same
SSE events, replaying full history first.

**`POST /api/generate/run`** — full per-request control.

```json
{
  "prompt": "a cat on the moon",
  "workflowId": "portrait-sd15",
  "overrides": { "steps": 28, "sampler": "euler" },
  "humanReview": false,
  "acceptanceGracePeriod": 10
}
```

| Field | Required | Description |
|---|---|---|
| `prompt` | yes | Image description |
| `workflowId` | no | Override active workflow |
| `references` | no | Array of ComfyUI image refs `[{ filename, subfolder, type }]` |
| `overrides` | no | Override generation params (`width`, `height`, `steps`, `sampler`, `scheduler`, `cfgScale`, `guidance`, `negativePrompt`, `seed`: blank or -1 = random) — also accepts `maxIterations`, `humanReview`, `acceptanceGracePeriod` to override per-step review |
| `humanReview` | no | Override human review for this request |
| `acceptanceGracePeriod` | no | Override grace period in seconds |

The SSE endpoints emit:

| Event | Payload |
|---|---|
| `session` | `{ id, prompt }` (plus `resume: true` when resuming) |
| `step` | `{ index, type, label, total }` — start of each pipeline step |
| `phase` | `{ step, phase, iteration }` — `prompt_building`, `posing`, `generating`, `reviewing` |
| `token` | `{ step, iteration, phase, token }` — streaming LLM token |
| `prompt` | `{ step, iteration, prompt }` — finalised prompt |
| `progress` | `{ step, iteration, pct }` — ComfyUI progress 0–100 |
| `preview` | `{ step, iteration, url }` — base64 data URL preview frame |
| `image` | `{ step, iteration, url }` |
| `video` | `{ step, iteration, url, seed, timings }` — final video URL for a video-step take |
| `pose` | `{ step, iteration, url }` — extracted pose skeleton image |
| `warning` | `{ step, iteration, message }` — non-fatal issue (e.g. unknown LoRA dropped) |
| `review` | `{ step, iteration, verdict, diagnosis, timings, review?, seed?, loras?, poseUsed? }` — `review` is the reviewer's full answer; `timings` is in ms: `{ prompt?, pose?, generate?, review?, switching?, total }` |
| `human_review` | `{ step, iteration, aiVerdict, aiDiagnosis }` |
| `human_verdict` | `{ step, iteration, accepted, feedback }` |
| `accepted_pending` | `{ step, iteration, gracePeriod, humanReview, maxIterations? }` |
| `acceptance_refused` | `{ step, iteration }` |
| `step_complete` | `{ step, imageUrl?, videoUrl?, accepted, selectedIteration }` — step finished |
| `done` | `{ accepted, imageUrl?, videoUrl?, sessionId, prompt, iterations, seed }` |
| `stopped` | `{ step, keptIterations, selectedIteration }` — stopped by the user; images added by this run of the step are dropped |
| `history` | `{ step, iteration, … }` — an earlier iteration, replayed when a session resumes |
| `error` | `{ message }` |

### Human review

**`POST /api/generate/human-review/:sessionId`**

```json
{ "stepIndex": 0, "accept": true, "feedback": "try warmer colours" }
```

### Refusing an accepted result

**`POST /api/generate/sessions/:id/refuse-accepted`**

Marks an accepted iteration as refused. Pass `{ "stepIndex": 0, "iterationN": 2 }` to
target a specific iteration; with an empty body the most recent accepted iteration is
used. Safe on completed sessions.

### Selecting a variant

**`POST /api/generate/sessions/:id/select`**

```json
{ "stepIndex": 0, "iteration": 2 }
```

Picks which iteration (variant) of a step feeds downstream steps on the next partial
re-run. Recomputes the step's output URLs; a fresh run of the step clears the selection.

### Adding a video step and steering it

**`POST /api/generate/sessions/:id/steps`** — adds a video step that animates an image of this
session: `{ "type": "video", "modelId": "…", "inputFrom": 0, "iteration": 2, "steering": "slow push-in" }`.
Returns `{ "stepIndex": 1 }`; run it with `/rerun`.

**`PUT /api/generate/sessions/:id/steps/:index/steering`** — `{ "steering": "…" }` sets the notes for a
video step's next take; empty clears them.

### Choosing a step's picture for one session

**`PUT /api/generate/sessions/:id/steps/:index/picture`** — `{ "source": "reference", "amount": 0.4 }`
sets what a generate step works from (`previous`, `reference` or `both`) and its denoise or strength
for this session's next runs. An empty body goes back to the workflow's settings. In a workflow the
same choice is the step's `pictureSource`.

`/continue` and `/rerun` also accept `prompt` and `references` to replace the session's own.

### Kill a running generation

**`POST /api/generate/kill`**

```json
{ "sessionId": "…" }
```

Aborts the running pipeline, cancels the in-progress ComfyUI job, and emits `stopped`.

### Broadcast event stream

**`GET /api/generate/events`** — SSE stream broadcasting every generation event to all
connected clients. The browser subscribes on load so externally-triggered sessions
(SDAPI, scripts) show live progress in the UI.

### Sessions

```
GET    /api/generate/sessions
GET    /api/generate/sessions/:id
DELETE /api/generate/sessions/:id
```

### Media proxy

**`GET /api/video`** — proxies ComfyUI video output so the browser doesn't need direct
access. Same query string as ComfyUI's `/view` endpoint (`filename`, `subfolder`, `type`).

**`GET /api/audio`** — proxies ComfyUI audio output (used when audio is embedded separately). Same query string as `/api/video`.

### Config, models, workflows

```
GET    /api/sessions/config
PATCH  /api/sessions/config

GET    /api/sessions/models/list
POST   /api/sessions/models
PUT    /api/sessions/models/:id
DELETE /api/sessions/models/:id

GET    /api/sessions/workflows
POST   /api/sessions/workflows
PUT    /api/sessions/workflows/:id
DELETE /api/sessions/workflows/:id

GET    /api/sessions/architectures
GET    /api/sessions/assets

GET    /api/sessions/loras          # LoRA registry
POST   /api/sessions/loras/scan     # sync registry against ComfyUI's lora list
PUT    /api/sessions/loras          # update one entry ({ filename, ...fields } in body)
```

### Skills

Each model has a **skill**: the prompt-engineering guide the LLM follows when building
prompts. There is always one in use, and the model's page shows which:

- **Built-in default** — every architecture ships with one. New models start here.
- **Learned skill** — replaces the default once the LLM has written a better one. The first
  automatic update comes at the end of a session once 10 images have been accepted or
  rejected, and each version then needs 10 more before the next. You can
  switch back to an earlier version (up to five are kept) or to the default.

To change a skill right away, write a note on the model's page and press **Update skill now**;
this works on a new model too. **Lock updates** keeps the current skill as it is. Video models
do not collect results, so they only change through notes.

A model can also have enforce rules (style mandates) and a blacklist (words stripped from all
generated prompts).

**`GET /api/sessions/skills/:modelId`**

**`PATCH /api/sessions/skills/:modelId/notes`**

```json
{ "notes": [ { "id": "…", "type": "enforce", "text": "Always use Danbooru tags", "enabled": true, "auto": false } ] }
```

**`POST /api/sessions/skills/:modelId/refresh`**

```json
{ "note": "This model only produces anime — never attempt photorealistic prompts." }
```

Triggers an immediate re-synthesis. Use the optional `note` to correct wrong lessons the
model has learned; it takes priority over inferred patterns. Returns the
skill record plus `refresh`: `{ "updated": true }`, or `{ "updated": false, "reason": … }` with
`too_few` (under 10 results and no note) or `reverted` (the last version did worse, so the
previous one is active again and locked). A locked skill returns an error.

```
PATCH  /api/sessions/skills/:modelId/lock                        { "locked": true }
POST   /api/sessions/skills/:modelId/reset                       # back to the built-in default
POST   /api/sessions/skills/:modelId/versions/:versionId/activate
DELETE /api/sessions/skills/:modelId/versions/:versionId
```

---

## Stable Diffusion WebUI API (`/sdapi/v1`)

Partial [Automatic1111](https://github.com/AUTOMATIC1111/stable-diffusion-webui)
compatible API so existing SD tooling works as a drop-in backend.

| Endpoint | Method | Description |
|---|---|---|
| `/sdapi/v1/txt2img` | POST | Generate (blocking — full iteration loop) |
| `/sdapi/v1/img2img` | POST | Generate with reference images (see Notes) |
| `/sdapi/v1/progress` | GET | Poll progress during a running request |
| `/sdapi/v1/interrupt` | POST | Abort current generation |
| `/sdapi/v1/sd-models` | GET | List configured models |
| `/sdapi/v1/options` | GET/POST | Get/set active workflow via `sd_model_checkpoint` |
| `/sdapi/v1/samplers` | GET | |
| `/sdapi/v1/schedulers` | GET | ComfyUI scheduler names |
| `/sdapi/v1/upscalers` | GET | Stub |
| `/sdapi/v1/latent-upscale-modes` | GET | Stub |
| `/sdapi/v1/sd-vae` | GET | Stub |

**Supported txt2img parameters:** `prompt`, `negative_prompt`, `steps`, `cfg_scale`,
`width`, `height`, `sampler_name`, `scheduler`, `seed`, `batch_size`, `n_iter`,
`override_settings.sd_model_checkpoint`.

`sd_model_checkpoint` accepts a model label (`SDXL Base`), model ID (`sdxl-base`), or
`Label [id]` format. The active workflow is switched to the first workflow whose generate
step uses the matched model.

**Python example:**
```python
import requests, base64

r = requests.post('http://localhost:3000/sdapi/v1/txt2img', json={
    'prompt': 'a tiger in golden light, photorealistic',
    'steps': 26, 'cfg_scale': 3.8, 'width': 1152, 'height': 1152,
})
with open('output.png', 'wb') as f:
    f.write(base64.b64decode(r.json()['images'][0]))
```

### Notes
- The acceptance grace period applies to SDAPI sessions; the browser UI (via the
  broadcast stream) shows the result and a refuse button while it is active.
- `cfg_scale` sets each step's main strength value: `guidance` on architectures that have that
  field (Flux, Flux 2, Chroma), `cfgScale` on the rest.
- `POST /sdapi/v1/img2img`: `init_images` are forwarded to the LLM as vision context
  when vision guidance is enabled. They are also uploaded to ComfyUI and used as
  diffusion references when the active workflow step is configured for `adapter` or
  `init-image` mode. `denoising_strength` maps to `denoise` in `init-image` mode.

---

## Data

```
data/
  config.json       global settings, model registry, workflow registry
  sessions/         one JSON file per session
  skills/           one JSON file per model id (skill versions + outcomes)
```

Each `skills/<modelId>.json` contains:
- **`versions`** — learned skill texts with their accept/reject counts (`outcomes`). A version
  with `skill: null` only counts results for the built-in default
- **`activeVersionId`** — the version in use; `null` means the built-in default
- **`skillLocked`** — whether updates are paused

Enforce rules and blacklist words are stored with the model in `config.json` (`notes`); each has
an `enabled` toggle and an `auto` flag (LLM-generated vs user-created).
