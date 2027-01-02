# ComfyRefinery — Developer Notes

## What this is

ComfyRefinery is a workflow orchestration layer on top of ComfyUI. A prompt (and 0–N
reference images) flows through a saved, reusable **Workflow** — a linear chain of
model-agnostic steps (generate → upscale → …) — each step AI-reviewed and optionally
human-reviewed. It uses an OpenAI-compatible LLM interface so any provider (Ollama,
OpenAI, LM Studio, etc.) can be pointed at via `llmBaseUrl` in settings.

## Running

```bash
npm start              # production (serve public/)
npm run dev            # API --watch + Vite hot-reload UI
npm test               # all tests
npm run ui:build       # compile Vue → public/
```

API on :3000, Vite dev on :5173. **Always stop the dev server on port 3000 after test runs.**

---

## Architecture

### Two entities

**Model** (`cfg.models[id]`) — thin asset grouping, loader fields only.
```jsonc
{
  "id": "sdxl-base", "label": "SDXL Base", "architecture": "sdxl",
  "checkpoint": "sdXL_v10.safetensors", "vae": "sdxl_vae.safetensors"
  // split-load archs (flux, flux2): unetName, clipL, t5xxl, clipName, vaeName
  // sdxl: useRefiner, refinerCheckpoint
  // krea2, mossimage with adapter: editLoraName (reference LoRA)
  // wanvideo: unetName2 (low-noise expert), distilledLoraName + distilledLoraName2 (turbo pair)
  // ltxvideo: distilledLoraName, upscaleModel (latent upscaler), samplingMode
  // ControlNets and adapters (IPAdapter, Redux) are not model fields: see Components below
  // optional per-component placement (needs ComfyUI-MultiGPU in ComfyUI): 'cpu' | 'cuda:N'; absent = auto
  "devices": { "clip": "cuda:1", "vae": "cuda:1", "audioVae": "cuda:1" }
}
```

**Components** (`cfg.controlNets`, `cfg.adapters`, `cfg.loras`) — files that go with a model instead of belonging to
it, keyed by filename and picked in workflow steps.
```jsonc
"controlNets": { "anima-lllite-any-test-like-v2.safetensors": {
  "filename": "…", "folder": "model_patches", "label": "anima-lllite-any-test-like-v2", "architecture": "anima",
  "madeFor": "base",            // anima only: base | 2.9b | any
  "kind": "mixed",              // KINDS in src/lib/controlNets.js
  "preprocessor": "lineart_anime", "blackOnWhite": false, "strength": 0.9, "endPercent": 1, "autoDetected": true } },
"adapters": { "flux1-redux-dev.safetensors": {
  "filename": "…", "folder": "style_models", "label": "…", "architecture": "flux",
  "clipVisionModel": "sigclip_vision_patch14_384.safetensors", "weight": null, "autoDetected": true } }
```
`src/services/components.js` scans ComfyUI's lists and describes new files with `describeControlNet` / `describeAdapter`
(name + metadata). Depth files get `depth_anything` (Depth Anything V2) or `depth` (MiDaS) after what they were trained on; keep that when adding files. Entries the user edited (`autoDetected: false`) are kept. Configs from before this (weights on the
model, `controlNet` / tile / structural modes on the step) are converted by `src/lib/legacyControls.js` when loaded; the
first save keeps the old file as `data/config.before-components.json`.

**Device placement (multi-GPU).** `src/workflows/lib/devicePlacement.js` runs as a post-pass in
`buildWorkflow`: for each role in `model.devices` (`unet`, `clip`, `vae`, `audioVae`, `clipVision`,
`controlNet`) it swaps the native loader (`UNETLoader`, `CheckpointLoaderSimple`, `CLIPLoader`/`Dual`/`Triple`/`Quadruple`,
`VAELoader`, `CLIPVisionLoader`, `ControlNetLoader`) for its `…MultiGPU` twin with a `device` input, so
arch builders never know about it. The audio VAE is told apart from the video VAE by `audioVaeName`.
`comfyui.getDevices()` reads `/system_stats` (only GPUs visible to ComfyUI's process appear — set
`HIP_VISIBLE_DEVICES` / `CUDA_VISIBLE_DEVICES` or `--cuda-device` accordingly) and `getAssets()` returns
`devices` + `multiGpu` (probe: `UNETLoaderMultiGPU`). ModelEditor shows a device dropdown beside each loader
field only when the pack is present; `config.saveModel` drops `auto` entries. Queuing a graph with MultiGPU
nodes when the pack is missing fails with a clear error. Intended use: keep the UNet on the compute GPU and
push text encoder / VAEs to a second card or CPU so the UNet and its activations get the whole card.

**Workflow** (`cfg.workflows[id]`) — the driver. Owns gen params,
reference strategy, ordered steps, per-step review. **Active-selected entity.**
```jsonc
{
  "id": "portrait-4x", "label": "Portrait → 4x",
  "steps": [
    {
      "type": "generate", "modelId": "sdxl-base",
      "params": { "width": 1024, "height": 1024, "steps": 30, "cfgScale": 7,
                  "sampler": "dpmpp_2m", "scheduler": "karras", "negativePrompt": "...",
                  "refinerSwitchAt": 0.8 },
      "referenceStrategy": {
        "diffusion": { "mode": "init-image", "denoise": 0.6 }
      },
      "loras":    [{ "name": "anima_turbo.safetensors", "weight": 1.0 }],
      "llmLoras": true,
      "controls": [{ "model": "OpenPoseXL2.safetensors", "picture": "draft", "when": "auto" }],
      // with mode "adapter": "adapter": { "model": "ip-adapter-plus_sdxl_vit-h.safetensors", "weight": 0.8 }
      "review": { "maxIterations": 4, "humanReview": false, "gracePeriod": 10 }
    },
    {
      "type": "upscale", "upscaleType": "model",
      "upscaleModel": "4x-UltraSharp.pth", "factor": 4,
      "review": { "maxIterations": 1, "humanReview": true, "gracePeriod": 0 }
    }
  ]
}
```

Cross-model style transfer example (Flux 2 Klein composition → Illustrious SDXL style):
```jsonc
{
  "id": "klein-to-sdxl", "label": "Klein → Illustrious",
  "steps": [
    {
      "type": "generate", "modelId": "flux-2-klein",
      "params": { "width": 1024, "height": 1024, "steps": 28 },
      "referenceStrategy": { "diffusion": { "mode": "txt2img" } },
      "review": { "maxIterations": 3, "humanReview": false }
    },
    {
      "type": "generate", "modelId": "illustrious-sdxl",
      // pure txt2img, held to the previous result's layout by a ControlNet
      "chainStrategy": { "mode": "txt2img" },
      "controls": [{ "model": "illustriousXLv0.1_depth_midas_fp16.safetensors", "picture": "previous", "strength": 0.9 }],
      // referenceStrategy still applies to user-uploaded refs independently
      "referenceStrategy": { "diffusion": { "mode": "txt2img" } },
      "params": { "width": 1024, "height": 1024, "steps": 30, "cfgScale": 7 },
      "review": { "maxIterations": 3, "humanReview": true }
    }
  ]
}
```

Generate step LoRA / ControlNet fields:
- `loras` — always-on LoRA list applied to every iteration: `[{ name, weight }]`.
- `llmLoras` — `true` enables LLM tool calling; LLM may call `add_lora` / `request_pose` via the agent loop (`src/services/agent.js`, bounded 3 rounds). Each tool carries its own system-prompt guidance, so the prompt adapts to whichever tools the step's settings enable — local models won't call tools from schemas alone. Selected LoRAs are recorded on the iteration.
- `controls` — ControlNets of the step: `[{ model, picture, when?, preprocessor?, image?, imageIsMap?, fit?, strength?, endPercent? }]`. `model` is a `cfg.controlNets` key; blank amounts come from that entry. `picture` is where the map comes from: `upload` (the reference assigned to its slot, else the first one without `uses`), `previous`, `start` (the img2img start image; tile needs this), `saved` (`image` on the control), `draft` or `off`. `planControls` (`src/lib/controlNets.js`) resolves them: a misfit, missing file or unsupported arch throws; no picture means skipped with a `warning`. `src/workflows/lib/controls.js` adds the nodes (ids from 700). `fit`: `pad` (default) keeps the whole picture and pads the finished map, `crop` fills the image (default for tile and unknown maps), `stretch` distorts it. Depth and tile maps are padded by carrying on their edges (`padWithEdges`): black means far away in a depth map, so black bars get drawn as walls. Sizes are worked out in `src/services/pictureSize.js`: width and height in `params` win; else the step's `sizeFrom` (`picture` | `previous` | `default`; absent = automatic: first ControlNet picture, then the previous step's result, then the model's default); an img2img upload is scaled to the step's pixel budget, the chain keeps its size. Each iteration records `sizeUsed` and `picturesUsed`, the pictures exactly as sent. Never pad a picture before a preprocessor: the edge becomes a line. It also previews each map, which the iteration records in `controlsUsed`.
- `picture: "draft"` (`when`: `"always"` or `"auto"` = LLM-triggered via `request_pose`) runs the pose pre-pass (`src/services/pose.js`): a draft is rendered with the step's own generation model **from a detection-friendly prompt** — the `request_pose` tool supplies a plain physical pose description (fallback: the raw user prompt) which is wrapped in a template adding plain background and photographic rendering with an anti-crop/anti-flat-style negative. Framing follows the description; the agent's guidance prefers head-to-toe stances since they extract most reliably. The styled image prompt is never used for the draft (style terms defeat the detector). DWPreprocessor extracts the skeleton in the same graph; it's re-uploaded as input for the main generation. **Failure is fatal**: when a pose is wanted but cannot be produced (missing nodes, or an all-black skeleton, checked via `src/lib/png.js`), the step errors out.
- `adapter` — `{ model, weight? }`, a `cfg.adapters` key. Used with mode `adapter` on archs whose `ARCH_META` has `adapterFile`; without it, the first registry entry for the arch.
- Per-arch support for LoRA / adapter / ControlNet is declared in `ARCH_META[arch].capabilities`
  (`src/workflows/index.js`) — the workflow editor hides unsupported sections, `generate.js` gates
  adapter routing + the `add_lora` tool on it, and a ControlNet on any other arch fails the step with an error.

  | Capability | sd15 | sdxl | flux | flux2 | anima | zimage | krea2 | mossimage | wanvideo |
  |---|---|---|---|---|---|---|---|---|---|
  | `lora` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — |
  | `adapter` | ✓ | ✓ | ✓ | ✓ | ✓ (first ref) | — | ✓ (style LoRA) | ✓ (edit LoRA) | — |
  | `controlNet` | ✓ | ✓ | — | — | ✓ | ✓ | — | — | — |

  Of the video archs, ltxvideo and minimaxh3 support `lora` (always-on only); the others support none of these.

`chainStrategy` — how to consume the previous step's output (only active on non-first steps):
- `{ mode: "txt2img" }` — drop the chained image; generate from noise only
- `{ mode: "init-image", denoise }` — chained image as VAEEncode init at `denoise` (default 0.5)
- `{ mode: "adapter" }` — chained image via IPAdapter/Redux/ReferenceLatent (same routing as refs)

`referenceStrategy.diffusion` — `{ mode, denoise? }` — how to use user-uploaded refs:
- `mode: "txt2img"` — ignore refs for diffusion (still used for LLM guidance)
- `mode: "init-image"` — refs[0] as init image at `denoise`
- `mode: "adapter"` — IPAdapter (sd15/sdxl), Redux (flux), native ReferenceLatent (flux2), or a reference LoRA (krea2, mossimage)

`pictureSource` (steps after the first) — `"previous"` (default: the chain feeds the step, refs are not drawn from), `"reference"` (refs[0] takes the chained image's place, so `chainStrategy` applies to it; no refs → previous + warning) or `"both"` (adapter only, its default; not on archs with `singleAdapterImage`). All rules live in `src/lib/picture.js`; `ui/src/picture.js` and `pictureOptions/pictureSource` in WorkflowEditor mirror them. A hand-written step whose references use another mode than the chain keeps both as separate inputs.

The WorkflowEditor exposes both strategies as one **Draw from a picture** dropdown plus **Picture to use**. References are filtered by `uses` first (`refsFor`); LLM guidance is set on the picture only, and `referenceStrategy.visionNotes: false` keeps references without `uses` and A1111 `init_images` from the LLM (API only, the editor does not write it); what a workflow can take is `workflowInputs` (`GET /workflows/:id/inputs`), mirrored in `ui/src/pictures.js`. In the run view the choice and its denoise/strength can be changed per session: `PUT /sessions/:id/steps/:index/picture` stores `session.steps[i].picture = { source?, amount?, size?, controls?: { [index]: { source?, strength?, fit? } } }`, `sessionPipeline` lays it over the workflow step, `step` events and `GET /sessions/:id` (`pictureView`) carry what the UI shows, and each iteration records `pictureUsed`.

Back-compat: old `{ none, one, many }` format is read transparently.

Skills live in `data/skills/<modelId>.json`, keyed by model ID; notes live on the model in `config.json`.

### Session data model
```jsonc
{
  "id": "...", "prompt": "...",
  "workflowId": "portrait-4x", "workflowLabel": "Portrait → 4x",
  // `filename` is a square copy (IPAdapter, Redux); `original` is the picture as uploaded (everything else).
  // `uses` says what it is for; without it a reference counts for every use. `weight`: adapter, `note`: LLM.
  "references": [{ "filename": "ref_sq.png", "subfolder": "", "type": "input",
                   "original": { "filename": "ref.png", "subfolder": "", "type": "input" },
                   "uses": { "llm": true, "start": false, "adapter": false, "video": false, "controls": { "pose": "photo" } },
                   "weight": 0.8, "note": "only the colours" }],
  "steps": [
    { "type": "generate", "label": "SDXL Base", "modelId": "sdxl-base",
      "iterations": [ { "prompt": "...", "imageUrl": "...", "verdict": "ACCEPT", "diagnosis": "...",
                        "seed": 1234567890,  // sampling seed, recorded for reproducibility
                        "loras": [{ "name": "anima_turbo.safetensors", "weight": 1.0, "source": "step" }],  // source: "step" | "llm"
                        "poseUsed": true, "poseImageUrl": "/api/image?...",
                        "controlsUsed": [{ "label": "…", "source": "upload", "strength": 0.9, "mapUrl": "/api/image?...", "picture": { "url": "…", "width": 600, "height": 1200 }, "fit": "crop", "cut": 50 }],
                        "picturesUsed": [{ "use": "llm", "url": "…", "width": 600, "height": 1200 }],
                        "sizeUsed": { "width": 1024, "height": 1024, "from": "fixed" },
                        "timings": { "prompt": 4200, "generate": 21000, "review": 3100, "switching": 900, "total": 29300 },  // ms, see timing.js
                        "warnings": ["Ignored unknown tool call: foo"] } ],  // optional, only when non-empty
      "selectedIteration": null,  // 1-based user pick of which variant feeds the next step; null = latest
      "outputImageUrl": "/api/image?..." },
    { "type": "upscale", "label": "4x-UltraSharp.pth ×4",
      "iterations": [ { "imageUrl": "...", "verdict": "ACCEPT", "diagnosis": "..." } ],
      "outputImageUrl": "/api/image?..." },
    // session video steps may carry `steering`: director's notes for the *next take* (framing, camera, pacing,
    // sound), set from the run view (PUT /sessions/:id/steps/:index/steering) — a reaction to what earlier
    // steps produced, so it lives on the session, never the workflow. video.js appends it to the prompt request.
    { "type": "video", "label": "LTX 2.3 ×97f @ 24fps", "modelId": "ltx-2-3", "steering": "slow push-in; sound: rain only",
      // each run of a video step appends a "take" (variant) — no review loop
      "iterations": [ { "prompt": "...", "videoUrl": "/api/video?...", "verdict": "ACCEPT", "diagnosis": "video step (no review)" } ],
      "outputVideoUrl": "/api/video?..." }
  ],
  // Ad-hoc steps appended in the UI (e.g. "Make video" on any image variant). They run after the
  // workflow's steps; `inputFrom` names the step whose output they build on.
  "extraSteps": [ { "type": "video", "modelId": "ltx-2-3", "params": {}, "inputFrom": 0 } ],
  "status": "complete" | "stopped" | "error", "createdAt": "..."
}
```

### Step replay & variants
Iterations double as **variants**: `POST /api/generate/rerun/:id` `{ fromStep, toStep? }` re-runs
only steps `fromStep..toStep` (SSE stream like `/continue`, full history replayed first). Earlier
steps keep their outputs — the run chains from `stepOutput(steps[fromStep-1])`, which honors
`selectedIteration`. `fromStep === toStep` redoes one step, appending a new iteration/take.
`POST /api/generate/sessions/:id/select` `{ stepIndex, iteration }` picks which variant feeds
downstream steps (recomputes `outputImageUrl`/`outputVideoUrl`); a fresh run of a step clears its
selection. `PUT /api/generate/sessions/:id/steps/:index/steering` `{ steering }` sets a video step's
director's notes for its next take (RunSection textarea; allowed while running). `POST /api/generate/sessions/:id/steps` `{ type: 'video', modelId, params?, inputFrom, iteration?, steering? }`
appends an ad-hoc video step (`session.extraSteps`) that animates `inputFrom`'s image and returns its
`stepIndex` — the UI then calls `/rerun { fromStep: stepIndex }`. A session's pipeline on re-run is
`sessionPipeline()`: the current workflow steps followed by `extraSteps`, so workflow edits still apply
while the extra steps persist. Only video steps can be added this way for now. `/continue` is `rerun` with `fromStep: 0`. Both take `prompt` / `references` to replace the session's own (the UI sends what the prompt bar shows when it belongs to that session); each iteration keeps the description it was made for as `request`, so the LLM knows which earlier verdicts judged an older one. A kill only discards iterations added by
the current run. UI: per-step **↻ Redo** / **▶ From here** buttons (RunSection), `Output` badge on
the effective variant (IterationCard), prev/next variant navigation + **Use for … step** / **Mark as step output only** +
**🎬 Make video** (video-model picker, any accepted image variant) in DetailPane.

### SSE events
All events carry `step` (0-indexed). Full event list:

| Event | Payload | Notes |
|---|---|---|
| `session` | `{ id, prompt, resume? }` | First event; client sets sessionId |
| `step` | `{ index, type, label, total, steering?, picture? }` | Start of each pipeline step; `steering` = the session step's current notes (video steps, also on replay) |
| `phase` | `{ step, phase, iteration }` | `prompt_building`, `posing`, `generating`, `reviewing` |
| `token` | `{ step, iteration, phase, token }` | LLM streaming token |
| `prompt` | `{ step, iteration, prompt }` | Final built prompt |
| `progress` | `{ step, iteration, pct }` | ComfyUI sampling progress 0–100 |
| `preview` | `{ step, iteration, url }` | Base64 data URL from ComfyUI WS binary frame |
| `image` | `{ step, iteration, url }` | Final image URL after generation |
| `review` | `{ step, iteration, verdict, diagnosis, timings, review?, seed?, loras?, poseUsed?, controlsUsed?, picturesUsed?, sizeUsed? }` | AI review result; `review` = the answer without reasoning or repeated instructions; `loras`/`poseUsed`/`controlsUsed` present when used |
| `human_review` | `{ step, iteration, aiVerdict, aiDiagnosis }` | Awaiting human decision |
| `human_verdict` | `{ step, iteration, accepted, feedback }` | Human decision received |
| `accepted_pending` | `{ step, iteration, gracePeriod, humanReview, maxIterations? }` | Grace period started |
| `acceptance_refused` | `{ step, iteration }` | User refused during grace period |
| `pose` | `{ step, iteration, url }` | Extracted pose skeleton image URL (DWPreprocessor output) |
| `warning` | `{ step, iteration, message }` | Non-fatal warning (e.g. unknown LoRA, failed unload, unreadable review) |
| `video` | `{ step, iteration, url, seed, timings }` | Final video URL for a video-step take |
| `step_complete` | `{ step, imageUrl?, videoUrl?, accepted, selectedIteration }` | Step finished; pipeline stops if `!accepted`. `selectedIteration` is `null` after a fresh run (the client mirrors it) |
| `done` | `{ accepted, imageUrl?, videoUrl?, sessionId, prompt, iterations, seed }` | Pipeline complete; `seed` = the first seeded step's output |
| `stopped` | `{ step, keptIterations, selectedIteration }` | User clicked Stop; the client truncates the step to `keptIterations` (everything the stopped run added is discarded server-side, verdicted or not) |
| `error` | `{ message }` | Unexpected pipeline error |
| `history` | `{ step, ...iteration, selected? }` | Replayed on `/continue` and `/rerun`; carries `videoUrl`/`seed`/`timings` when present, `selected: true` on the chosen variant |

`pendingReviews` / `pendingAcceptances` keyed by `"${sessionId}:${stepIndex}"`.

### LLM abstraction
All LLM calls through `src/services/llm.js`:
- `llm.chatStream(cfg, messages, onToken, options?)` — streaming; `options.signal` aborts the fetch; `options.tools` passes an OpenAI-format tool array. When `tools` are present the call returns `{ text, toolCalls }` (where `toolCalls` is an array of `{ id, name, args }` objects with `args` JSON-parsed) rather than a plain string.
- `llm.chat(cfg, messages)` — non-streaming (skill refresh)
- `llm.listModels(cfg)` → `string[]` — enumerate model IDs

Single provider `'openai'` in `src/services/providers/openai.js` — speaks the
OpenAI `/v1/chat/completions` API. Works with Ollama, real OpenAI, LM Studio, vLLM, etc.

Messages with `images: [base64, ...]` are converted to OpenAI content-array format.
Back-compat: existing configs with `ollamaUrl` are migrated automatically.

### Step registry
`src/steps/index.js` — `get(type)` → step module.
`src/steps/generate.js` — generate step: LLM prompt build, vision notes, adapter/img2img routing, review.
`src/steps/upscale.js` — upscale step: model upscaler (ESRGAN) or hires fix (re-diffusion).
`src/steps/video.js` — video step: T2V / I2V / R2V routing, uploads init image, delegates to wanvideo (or other video arch). **I2V aspect-ratio follow**: on archs with `ARCH_META[arch].followInputAspect: true` (all video archs except cogvideox, whose weights are trained at 1360×768), when the step doesn't pin both width and height the video dimensions are derived from the input image's aspect ratio — fitted to the arch's default pixel budget, rounded to `ARCH_META[arch].dimMultiple` (16 wan/hunyuan, 32 minimaxh3, 64 ltx), and with neither edge exceeding the default long edge (`fitToBudget`'s `maxDim`) via `src/lib/imageSize.js` (dependency-free PNG/JPEG/WebP dimension reader + `fitToBudget`). A single explicitly set dimension is kept and the other follows the image ratio (capped the same way). R2V (reference-to-video) activates when the arch declares `referenceToVideo: true` in ARCH_META **and** the model config has `refUnetName` set **and** the session has uploaded references with no chained input image — all references are passed as `referenceRefs` (capped at `ARCH_META[arch].maxReferences`, extras dropped with a `warning` event recorded on the take) and the prompt refiner cites them as `<Picture N>` with explicit roles. Only minimaxh3 supports it today. Video steps get `skillId` like generate steps; since they never record outcomes, `skills.getSummary(id, architecture)` falls back to the arch's default skill when no skill file exists.

Step interface:
```js
label(stepDef, cfg)
prepare(stepDef, ctx, previousIterations, onToken)     // → { prompt?, params?, ... }
buildComfyWorkflow(stepDef, prepareResult, ctx)        // → ComfyUI node graph
reviewMessages(stepDef, prepareResult, ctx, imageBase64, previousIterations)
prePass?(stepDef, prepResult, ctx, hooks)              // optional; throws on failure
skipReview?(stepDef)                                   // optional; true → no LLM review, auto-ACCEPT
```

`prePass` is an optional export. When present it is called before `buildComfyWorkflow`. `hooks` provides `{ onStart(), onProgress(pct) }`. Returns `null` (not wanted) or `{ poseImageUrl: string }` (skeleton uploaded to ComfyUI; passed into the main graph as ControlNet conditioning). When a pose is wanted but cannot be produced it **throws**, failing the step — a workflow that asked for pose control must not silently continue without it.

`skipReview` is an optional export: when it returns `true` for a step def, the LLM review is skipped and the iteration auto-ACCEPTs (used by deterministic model-type upscales, where re-running after a rejection could never change the result). Human review, if configured, still applies.

`ctx` shape: `{ userPrompt, modelConfig, skillId, inputImage, chainedInputRef, references, cfg, signal }`.
- `skillId` = the step's model id
- `inputImage` = previous step's output URL (step chaining)
- `chainedInputRef` = re-uploaded ComfyUI input ref of `inputImage`; used as init-image at denoise 0.5 (`stepDef.params.chainDenoise` to override)
- `references` = `[{ filename, subfolder, type }]` (user-uploaded refs)
- `signal` = `AbortSignal` from pipeline's `AbortController`; passed to all `chatStream` calls

### Reference adapter routing (`buildComfyWorkflow`)
When `refs.length > 0 && mode === 'adapter'`:

| Architecture | Approach | Params passed to builder |
|---|---|---|
| `sd15` / `sdxl` / `anima` | IPAdapter | `ipAdapterImages: refs` (+ `adapterModel`, `adapterWeight` from `adapterFields`) |
| `flux` | Redux (StyleModelApply) | `reduxImages: refs` (+ `adapterModel`, `clipVisionModel` from `adapterFields`) |
| `flux2` | Native ReferenceLatent | `referenceImages: refs` (no adapter model needed) |
| `krea2` | Style reference LoRA + TextEncodeQwenImageEditPlus | `referenceImages: refs` (first 3; + `editLoraName` from modelConfig; builder throws without it) |
| `mossimage` | Edit LoRA + TextEncodeMOSSImageEdit | `referenceImages: refs` (+ `editLoraName` from modelConfig; builder throws without it) |
| Others | Falls through to txt2img | — |

### Upscale step shapes
```jsonc
// Model upscaler (ESRGAN / RealESRGAN)
{ "type": "upscale", "upscaleType": "model",
  "upscaleModel": "4x-UltraSharp.pth", "factor": 4,
  "review": { "maxIterations": 1, "humanReview": true } }

// Hires fix (re-diffusion via any configured model)
{ "type": "upscale", "upscaleType": "hires",
  "modelId": "sdxl-base", "scale": 2, "denoise": 0.35,
  "steps": 20, "cfgScale": 7, "sampler": "dpmpp_2m",
  "review": { "maxIterations": 1, "humanReview": true } }
```
`model` type: `UpscaleModelLoader → ImageUpscaleWithModel → (ImageScaleBy if factor < native) → SaveImage`.
Model upscales are deterministic, so they run once with **no LLM review** (auto-ACCEPT; `skipReview`). Hires upscales re-diffuse with a fresh seed and keep their review loop.
`hires` type: calls arch workflow builder with `initImage`, injects `LatentUpscaleBy` between VAEEncode and the sampler (`KSampler` or `SamplerCustomAdvanced`).

### Flux 2 architecture (`flux2.js`)
Always split-load: `UNETLoader` + `CLIPLoader(type:"flux2")` + `VAELoader`.
- `clipName` field for text encoder (Mistral 3 for Dev, Qwen 3 for Klein)
- Sampler: `SamplerCustomAdvanced` + `Flux2Scheduler` (a step `scheduler` swaps in `BasicScheduler`); empty latent: `EmptyFlux2LatentImage`
- CFG 1 (Dev, distilled Klein): `BasicGuider`, no negative. CFG > 1 (Klein Base): `CFGGuider` with the encoded negative prompt and the same references
- `archMeta.loadingMode: 'split'` (forced, no checkpoint toggle)
- Reference chain: `LoadImage → ImageScaleToTotalPixels(1MP, 64step) → VAEEncode → ReferenceLatent`
- `ReferenceLatent` inputs: `{ conditioning, latent }` — no `vae` or `image` inputs

### ComfyUI asset discovery
`comfyui.fetchInputList(nodeType, inputName)` — handles both old and new `object_info` formats.
`comfyui.getAssets()` → `{ checkpoints, vaes, clips, unets, upscaleModels, ipAdapterModels, clipVisionModels, reduxModels, loras, controlNets, modelPatches, latentUpscaleModels, devices, multiGpu, errors }`.
`comfyui.getNodeInfo()` → `{ index: { nodeClass: python_module }, requiredInputs: { nodeClass: [names] } }` from the full `/object_info` (core = `nodes` / `comfy_extras.*`, custom packs = `custom_nodes.<pack>`); `getSystemStats()` → raw `/system_stats`.

### System page
`GET /api/system/info` (`src/routes/system.js`) feeds the **System** view: ComfyUI version / torch / RAM / launch args / package versions, GPUs (+ MultiGPU availability), LLM reachability, and `src/services/nodeRequirements.js`'s report — `PACKS` (custom node packs an optional feature needs, checked by node presence; no arch needs one for plain generation) and per-arch availability, which is derived by building each arch's base graph with a dummy config and checking every emitted node class **and its required inputs** against ComfyUI (`badInputs`, so a node that changed signature under the same name shows up; packs opt in with `probe`). `installedPacks` lists every `custom_nodes.*` module ComfyUI loaded (pack versions are not exposed by ComfyUI's API). The page also tags model files with architectures: `cfg.fileArchTags = { "<kind>:<filename>": [arch, …] }` via `PUT /api/system/file-tags { key, archs }` (`config.setFileArchTags`); ModelEditor then lists only the tagged files of a kind for that architecture (plus the current value, with a "show all" escape) once any file of that kind is tagged.

### Kill / stop mechanism
`runPipeline` creates an `AbortController` and puts `signal` on `ctx`. The kill function in `activeKills`:
1. Sets `killed = true`
2. Calls `abortController.abort()` — immediately cancels any in-flight LLM `fetch()`
3. Calls `comfyui.interrupt()` — cancels current ComfyUI generation
4. Resolves any pending reviews/acceptances

`isKilled()` is checked at: iteration start, after `prepare()` returns, after `comfyui.generate()` returns, and after the review `chatStream` returns. `ctx.signal` is also passed to `comfyui.generate` / `generateVideo` (and the pose pre-pass), so a kill rejects the ComfyUI wait with `Stopped` immediately instead of waiting for an `execution_interrupted` frame that an idle or restarted ComfyUI never sends. On kill, the pipeline emits `stopped` (not `error`), drops the iterations this run added to the in-progress step, and sets `session.status = 'stopped'`.

`comfyui.waitForCompletion` handles `execution_interrupted` — the `prompt_id` check is lenient (accepts messages without `prompt_id` for older ComfyUI compatibility). After a WebSocket drop it reconnects with backoff; once back online it checks `/queue` and `/history` for the prompt and fails with "ComfyUI lost the job" if neither knows it (a ComfyUI crash/restart mid-job used to hang the pipeline forever). On boot, `server.js` marks any session still `running` as `error` — its pipeline died with the previous process.

### Skill / notes system
`data/skills/<modelId>.json` — per-model skill versions + outcomes. A version with `skill: null` only counts results for the built-in default (`DEFAULT_SKILLS` in `skills.js`).

Always pass the architecture to `skills.getSummary()`: new models have no file yet. With `cfg.skillRefinement === false` ("Learn from results" in the UI) learned versions are ignored and the default is used.

Notes have `auto: bool` and `enabled: bool`:
- **User notes** (`auto: false`) — created manually; never touched by AI.
- **AI notes** (`auto: true, enabled: false`) — AI suggestions; disabled by default; user must enable.
- **Locked notes** (`auto: true, enabled: true`) — user-approved; AI cannot remove or overwrite.

`skillRefresher.js` runs after each session (acts once the active version has `MIN_ATTEMPTS` results) and on manual refresh (a note skips that minimum):
- Updates the SKILL text freely.
- Adds/replaces disabled auto notes from ENFORCE / BLACKLIST sections.
- Locked (enabled) notes are always preserved verbatim.
- New suggestions always start `enabled: false`.

### Orchestration
`runPipeline(session, pipelineDef, cfg, res, imageContext, opts)` — iterates steps, threads `ctx.inputImage`.
- `opts = { startStep, endStep, initialInputImage }` enables partial re-runs (`/rerun` route).
- Creates `AbortController`; kill fn aborts it + interrupts ComfyUI.
- Emits `step_complete` after each step.
- Stops early (skips remaining steps) if a step finishes without acceptance.
- On kill: emits `stopped`; discards only iterations added by the current run. A manual variant selection among the surviving iterations is kept.
- `/rerun` refuses a session whose workflow changed shape (step count **or** per-index step type) and refreshes step labels otherwise.
- On unexpected error: emits `error`.

`_runIterativeLoop(stepType, stepDef, stepIndex, session, ctx, cfg, res, isKilled)` — per-step loop
(wrapped by `runGenerateStep` / `runUpscaleStep`; video steps use `runVideoStep`, no review loop):
- Per-step review settings (`stepDef.review`) override global `cfg.*`.
- For generate steps with a previous step output: pre-uploads `ctx.inputImage` as `chainedInputRef`.
- Forwards ComfyUI binary WebSocket preview frames as `preview` SSE events.
- `isKilled()` checked at multiple points; all LLM calls receive `ctx.signal`.
- Reviews are read by `parseReview` (`lib/parsers.js`): the last real verdict counts, lines copied from the instructions are ignored. No verdict → asked once more, then REJECT with a warning. Both review prompts end with `REVIEW_FORMAT`.
- Times each iteration with `services/timing.js`: `timer.measure(bucket, fn)` around each phase, booked inside `modelHandoff`. Human review and the grace period are not counted.
- `pickSeed`: `overrides.seed` is used in every step as is; a retry with an unchanged prompt counts it up. No seed = random per iteration. The pose draft uses the same seed.
- Picks the sampling seed before building the graph and records it on the iteration (generate steps and hires upscales via `prepResult.params`; `runVideoStep` does the same for video takes; model upscales are deterministic and record none).

### Config shape
```jsonc
{
  "llmBaseUrl":            "http://127.0.0.1:11434/v1",
  "llmApiKey":             "",
  "llmUnloadEnabled":      true,  // unload models when work switches between LLM and ComfyUI (modelHandoff.js)
  "llmUnloadUrl":          "",    // blank = detect llama-swap / Ollama / LM Studio / Unsloth; otherwise a custom request
  "llmUnloadMethod":       "GET", // GET | POST
  "llmUnloadBody":         "",    // optional JSON for POST; {model} → llmModel
  "comfyuiUrl":            "http://127.0.0.1:8188",
  "llmProvider":           "openai",
  "llmModel":              "gemma4:31b",
  "activeWorkflow":        "portrait-4x",
  "maxIterations":         3,
  "humanReview":           false,
  "acceptanceGracePeriod": 10,
  "promptRefinement":      true,  // these two off = no LLM needed to generate (config.needsLlm)
  "reviewEnabled":         true,
  "skillRefinement":       true,  // "Learn from results" in the UI
  "llmExtras":             true,  // vision guidance + LoRA selection
  "models": {
    "sdxl-base": { "id": "sdxl-base", "label": "SDXL Base", "architecture": "sdxl",
                   "checkpoint": "sdXL_v10.safetensors", "vae": "sdxl_vae.safetensors" },
    "flux-dev":  { "id": "flux-dev", "label": "Flux Dev", "architecture": "flux",
                   "unetName": "flux1-dev.safetensors", "clipL": "clip_l.safetensors",
                   "t5xxl": "t5xxl_fp8.safetensors", "vaeName": "ae.safetensors" }
  },
  "workflows": {
    "portrait-4x": { "id": "portrait-4x", "label": "Portrait → 4x", "steps": [ ... ] }
  },
  "loras": {
    "anima_turbo": { "filename": "anima_turbo.safetensors", "label": "Anima Turbo",
                     "architecture": "anima", "triggerWords": ["anima turbo"],
                     "description": "Speed-up LoRA for Anima", "defaultWeight": 1.0,
                     "autoDetected": true }
  },
  "controlNets": { ... }, "adapters": { ... }  // see Components above
}
```

---

## Architecture guides

`docs/arch/` — **per-architecture setup guides** (one `.md` per arch key). These are a core part of the repo: each file covers the files needed in ComfyUI, download links, required custom nodes, and a setup section for each capability the arch supports (ControlNet, reference adapter, etc.). **When adding or changing an arch capability, update the corresponding `docs/arch/<arch>.md` alongside `src/workflows/index.js` and the workflow builder.**

| File | Architecture |
|---|---|
| `sd15.md` | SD 1.5 / SD 2.x |
| `sdxl.md` | SDXL (incl. Illustrious XL) |
| `flux.md` | Flux.1 |
| `flux2.md` | Flux 2 (Dev / Klein) |
| `anima.md` | Anima |
| `sd3.md` | SD 3 / SD 3.5 |
| `chroma.md` | Chroma1-HD |
| `zimage.md` | Z-Image |
| `krea2.md` | Krea 2 |
| `mossimage.md` | MOSS-Image |
| `wanvideo.md` | WanVideo |
| `minimaxh3.md` | MiniMax H3 (Hailuo 3) |
| `hunyuanvideo.md` | HunyuanVideo |
| `ltxvideo.md` | LTX-Video |
| `cogvideox.md` | CogVideoX 1.5 |

---

## Key file map

```
src/
  routes/
    generate.js       — runPipeline + _runIterativeLoop, SSE, session CRUD, rerun/select/kill routes
    references.js     — POST /api/references/upload (base64 JSON → ComfyUI)
    sessions.js       — config/models/workflows/components/skills/assets API
    queue.js          — queue state, SSE updates, cancel (sdapi requests run through services/queue.js)
    archHelp.js       — serves docs/arch guides to the in-app help
    sdapi.js          — A1111 compat shim (calls /api/generate/run internally)
    system.js         — GET /api/system/info (versions, devices, packs, arch availability, files) + file → arch tags
  services/
    config.js         — load/save, model + workflow CRUD, activeWorkflow()
    db.js             — session persistence (JSON files in data/sessions/)
    skills.js         — skill read/write (data/skills/<modelId>.json) + built-in defaults
    skillRefresher.js — LLM-driven skill synthesis; locked notes preserved
    llm.js            — provider router
    modelHandoff.js   — withLlm / withComfy: the two sides never run at once, and a switch unloads the side used last. llm.chat/chatStream and comfyui.generate/generateVideo already go through it; don't nest them. Failures are `warning` events, never errors
    timing.js         — per-iteration timer: LLM / ComfyUI / switching
    queue.js          — one-at-a-time job queue for sdapi requests
    nodeRequirements.js — PACKS registry + inspect(): per-arch node availability (built from each arch's base graph) and custom-pack status for the System page
    agent.js          — generic tool-calling agent loop (guidance injection, execute handlers, bounded rounds)
    comfyui.js        — ComfyUI HTTP + WebSocket client; preview frame handling
    loraRegistry.js   — cfg.loras CRUD; scan via /api/sessions/loras/scan (reads ComfyUI LoRA list + auto-detects arch via loraMeta.js)
    components.js     — ControlNet and adapter registries: get, scan, update
    referenceUpload.js — uploads a reference upright, plus a square copy with blurred sides
    pictureSize.js    — fits a generate step's size to its pictures: planSizes, fitEffect, scaleStartImage
    pose.js           — pose pre-pass: draft gen + DWPreprocessor extraction in one ComfyUI graph; returns skeleton image ref
    providers/
      openai.js       — OpenAI-compat LLM driver; supports AbortSignal via options.signal; tool_calls response handling
  steps/
    index.js          — step-type registry (generate, upscale, video)
    generate.js       — generate step: vision notes, adapter/img2img routing, chain input, review
    upscale.js        — upscale step: model (ESRGAN) + hires (re-diffusion) types
    video.js          — video step: T2V / I2V / R2V, uploads init image, routes to video arch builder
  workflows/
    index.js          — buildWorkflow(modelConfig, params) + getDefaults(arch, modelConfig?) + archMeta (incl. per-arch capabilities) + archVariants. A builder may export `variants: [{ match, defaults }]`: `match` is a case-insensitive regex on the UNet/checkpoint file name, first hit overrides `defaults` (turbo step counts, 5B sizes, …). Sent to the UI with the architectures, so keep it plain data
    lib/loraChain.js    — shared LoraLoader chain helper used by all image arch builders; applyModelOnlyLoraChain (LoraLoaderModelOnly) for DiT-only-trained LoRAs (krea2, mossimage, ltxvideo, minimaxh3)
    lib/preprocessors.js — PREPROCESSORS + buildPreprocessorNode(type, imageRef, resolution) → ComfyUI node; maps depth_anything/depth/softedge/lineart_realistic/lineart_anime/canny/scribble/pose to comfyui_controlnet_aux node classes
    lib/controls.js     — adds a step's ControlNets to a graph: applyConditioningControls (sd15, sdxl), applyModelPatchControls (anima, zimage)
    lib/devicePlacement.js — applyDevicePlacement(workflow, modelConfig): swaps loaders for ComfyUI-MultiGPU twins per model.devices; normalizeDevices, usesMultiGpuNodes
    sd15.js           — SD1.5; supports initImage, ipAdapterImages, controls
    sdxl.js           — SDXL + refiner; supports initImage, ipAdapterImages, controls
    flux.js           — Flux 1 (SamplerCustomAdvanced); supports initImage, reduxImages
    flux2.js          — Flux 2 (SamplerCustomAdvanced + Flux2Scheduler, split-load only); supports initImage, referenceImages, CFG + negative for Klein Base
    zimage.js         — Z-Image (KSampler + ModelSamplingAuraFlow, split-load only); supports initImage, LoRA, controls (QwenImageDiffsynthControlnet model patch)
    krea2.js          — Krea 2 (plain KSampler, no ModelSampling node, split-load only); LoraLoaderModelOnly LoRAs, CFG-gated negative (ConditioningZeroOut at cfg<=1), supports initImage; referenceImages → style reference LoRA + TextEncodeQwenImageEditPlus through SamplerCustomAdvanced
    mossimage.js      — MOSS-Image (KSampler on EmptyFlux2LatentImage, CLIPLoader type moss_image, split-load only, ComfyUI ≥ 0.42); SkipLayerGuidanceDiTSimple layer 22 (model `slg` toggle), LoraLoaderModelOnly LoRAs, supports initImage; referenceImages → edit LoRA (`editLoraName`) + TextEncodeMOSSImageEdit on both prompt branches
    wanvideo.js       — WanVideo I2V/T2V; native ComfyUI nodes only; MoE cascade for 14B with optional turbo LoRA pair; 5B TI2V through Wan22ImageToVideoLatent
    hunyuanvideo.js   — HunyuanVideo 1.0 (guidance-distilled) and 1.5 (real CFG, own encoders/latent), chosen by the UNet file name
    cogvideox.js      — CogVideoX 1.5 on native nodes (sampled with VOIDSampler; 1.0/2B weights are not supported); weights converted once with scripts/convert-cogvideox.js
    ltxvideo.js       — LTX-Video 2.3 T2V/I2V with audio; two-stage (half size → latent ×2 → refine) when upscaleModel is set
    minimaxh3.js      — MiniMax H3 T2V/I2V/R2V; guidance-free (BasicGuider, no negative/CFG); native audio via VAEDecodeAudio when audioVaeName set (plus a silent `_noaudio` SaveVideo fallback written before the audio path — insurance against a mux failure; `comfyui.generateVideo` returns any video written before an execution error with a `warning`, and `video.pickPrimaryVideo` prefers the muxed file. The NaN-audio failures that motivated it were a ComfyUI 0.31 / ROCm kernel bug fixed by updating ComfyUI to ≥ 0.34, not a duration limit — see docs/arch/minimaxh3.md); frames snap to 17k+5; Ref2VA checkpoint + MiniMaxH3ReferenceToVideo for reference images
    sd3.js / chroma.js / anima.js
  lib/
    parsers.js        — parsePromptResponse, parseReview, REVIEW_FORMAT, stripThinking (drops <think> blocks)
    loraMeta.js       — auto-detect LoRA architecture from ComfyUI /view_metadata response
    controlNets.js    — what a ControlNet/adapter file is and fits; planControls, run-view choices, workflowInputs, cleanReferences
    legacyControls.js — converts configs and workflows from before components
    picture.js        — which picture a generate step works from (previous / reference / both) and its strength
    png.js            — dependency-free PNG pixel inspector (blank-skeleton detection)
    imageSize.js      — dependency-free PNG/JPEG/WebP dimension reader + fitToBudget (video I2V aspect-ratio follow)
    loraTools.js      — lora catalog helpers + agent tool factories (add_lora, request_pose) with per-tool guidance
ui/src/
  stores/
    config.js         — configState, loadConfig, saveConfig, model/workflow CRUD
    generate.js       — genState, handleEvent (incl. stopped), SSE stream helpers, killGeneration, rerunFrom, selectIteration, addVideoStep
  picture.js            — wording for picture sources
  controls.js           — ControlNet wording and fit rules (mirrors src/lib/controlNets.js)
  pictures.js           — uploads and the uses of each picture
  timing.js             — adds up and formats iteration timings
  App.vue               — view switch + hash routing (#/<view>, #/generate/<sessionId>) so a refresh restores the page and loaded session
  components/
    Sidebar.vue         — nav, live status block, Stop button
    WorkflowSelect.vue  — custom dropdown for active workflow
    GenerateSection.vue — prompt input + reference drop zone; restores refs on session load; seed field; Continue button
    PictureStrip.vue    — prompt-bar pictures: what each is used for, its settings, ControlNet boxes
    RunSection.vue      — step group renderer; type-badged headers; per-step Redo / From-here buttons; step and total times; per-step picture choice
    IterationCard.vue   — iteration/take thumbnail (image or video); Output badge on the effective variant
    DetailPane.vue      — iteration detail + human review + refuse + variant nav/selection
    ModelsPanel.vue     — model building-blocks list
    ModelEditor.vue     — loader fields, data-driven from archMeta.fields
    WorkflowsPanel.vue  — workflow list + active selector
    WorkflowEditor.vue  — step builder: generate (with adapter picker, LoRA list, ControlNetCards) + upscale (model/hires)
    SettingsPanel.vue   — global settings (llmBaseUrl, llmApiKey, comfyuiUrl, llmModel, unload on switch)
    QueuePanel.vue      — running / pending / done API jobs
    ArchHelpModal.vue   — in-app view of a docs/arch guide
    HistoryPanel.vue    — past sessions list
    SystemPanel.vue     — System page: ComfyUI/LLM/GPU status, arch availability, node packs, model-file arch tags
    ControlNetCards.vue — ControlNets of one generate step
    ComponentsPanel.vue — Components page: ControlNets, adapters, LoRAs, upscalers
    ComponentFiles.vue  — ControlNet/adapter list + edit form
    LorasPanel.vue      — LoRA registry: scan, list, edit label/description/defaultWeight/triggerWords
data/
  config.json         — models, workflows, activeWorkflow, global settings
  sessions/*.json     — one file per session
  skills/*.json       — one file per model id
```

---

## Testing

```bash
npm test               # all tests
npm run test:unit      # unit tests only
npm run test:int       # integration tests only
```

Fake servers in `test/support/fakeServers.js`:
- `makeFakeOllama(getVerdict)` — speaks OpenAI `/v1/chat/completions` SSE format.
  `getVerdict` called per review so tests can change it mid-run.
- `makeFakeComfyUI()` — returns an http.Server with `.uploads[]` and `.prompts[]` arrays
  populated each time `POST /upload/image` or `POST /prompt` is called.

Integration tests write to a tmpDir; set `DATA_DIR` / `SESSIONS_DIR` / `SKILLS_DIR`.

---

## Known limitations

- **Preview images**: ComfyUI's `latent2rgb` preview method does not emit binary WS frames for Flux/Flux 2 (16-channel latent space). Use `--preview-method taesd` with a Flux-compatible TAESD model for previews on those architectures. SD1.5/SDXL previews work with `latent2rgb`.
- **Pose pre-pass**: requires the `comfyui_controlnet_aux` custom node pack
  (`DWPreprocessor`). Install on the ComfyUI host:
  `cd ComfyUI/custom_nodes && git clone https://github.com/Fannovel16/comfyui_controlnet_aux && ComfyUI/venv/bin/pip install -r comfyui_controlnet_aux/requirements.txt`
  (~43 packages; verified no conflicts with the existing torch stack via pip dry-run).
  The DWPose detector models (`yolox_l.onnx`, `dw-ll_ucoco_384.onnx`) auto-download
  from huggingface on first use.
- **Pose detection limits**: DWPose's person detector is trained on photographs, so
  the pose draft is prompted toward photographic rendering on a plain background
  (see `picture: "draft"` above). Head-to-toe stances extract most reliably;
  partial-body framings work but DWPose may add low-confidence keypoints for
  out-of-frame limbs. If detection finds no person, the skeleton comes back all
  black and the step fails with "no person detected in the draft" — by design,
  never silently.
  ControlNet strength below ~1.0 may be overridden by the prompt.
- **LLLite pose adherence**: `anima-lllite-pose-1.safetensors` (v1, "minimal
  reference implementation" weights, trained on Preview 3) reliably influences global composition —
  stance, framing, body orientation — but cannot enforce precise gestures (e.g.
  an arm extended toward the camera) at any strength/schedule, on base or
  finetuned anima models (verified by fixed-seed A/B sweeps). Watch the
  kohya-ss/Anima-LLLite HF repo for stronger pose weight releases.
- **Anima Control Pose** (`anima_pose_preview2.safetensors`, Claquasse): a control-LoRA in `models/loras/`, listed as a
  pose ControlNet and kept out of the LoRA registry (`isControlLora`, matched on the file name; registry `folder` is
  `loras`). Graph: `LoraLoaderModelOnly` → `AnimaControlApply` with the map VAE-encoded at exactly the latent's size
  (`encodeMap` in `src/workflows/lib/controls.js`), else the tokens don't line up and ComfyUI errors. No end percent.
  Base 1.0 only (28 blocks).
- **Pose from a picture is read before the image run** (`findPeople` in `src/steps/generate.js`): DWPose's person finder
  misses some drawn figures, so when it finds nobody the pose is read again with `bbox_detector: 'None'`. That always
  returns something, so it only counts with at least 9 of 18 body points.
- **Anima-LLLite**: uses ComfyUI core nodes (`ModelPatchLoader` + `AnimaLLLiteApply`, core >= 0.29);
  weights go in `ComfyUI/models/model_patches/`. The kohya-ss node pack once registered the same
  `AnimaLLLiteApply` name with different inputs; it is no longer used. Weights must match the UNet's
  block count (28 for Anima Base, 40 for 2.9B): a mismatch raises no error and has almost no effect.
- **ControlNet scope**: sd15, sdxl, anima and zimage. A ControlNet on any other architecture fails the step. Weights that need a mask (inpainting) are not supported.
- **Tile ControlNet needs a start image**: tile CN is trained to enhance existing content, not to guide random noise; on an empty latent it gives black or degraded output. Use img2img with `picture: "start"`.
- **Cross-model style transfer**: a depth or soft-edge ControlNet with `picture: "previous"` on a txt2img step. This is the recommended approach for Flux 2 Klein → Illustrious SDXL: Klein contributes layout fidelity; SDXL contributes all visual aesthetic. Pixel-transfer approaches (adapter, img2img, tile) all carry Klein's appearance to SDXL and suppress its anime style. Requires `comfyui_controlnet_aux`.
  - **ControlNet model must match checkpoint prediction type**: Illustrious v0.1 = **eps**; v3.0+ and some NoobAI variants = **v-pred**. Mismatched models produce washed-out or noisy images regardless of strength. The MIC-Lab fp16 models (`MIC-Lab/illustriousXLv0.1_controlnet` on HuggingFace) are eps-trained: `illustriousXLv0.1_depth_midas_fp16.safetensors`, `illustriousXLv0.1_Softedge_fp16.safetensors`. Downloaded to `ComfyUI/models/controlnet/`.
  - The `windsingai` tile model (`Illustrious-XL-Tile`) is **v-pred only** — do not use with eps Illustrious v0.1.
  - Preprocessor choice: `depth` preserves spatial layout and lighting; `softedge` preserves shape outlines loosely (more style freedom); `lineart_anime` traces anime contours precisely (strongest guidance, transfers art style too). For cross-model style transfer, `softedge` or `depth` are preferred — `lineart_anime` can over-constrain when the goal is aesthetic freedom.
  - Recommended starting strength: **0.85–0.9** for depth/softedge. Above 1.0 overwhelms prompt composition.
- **MiniMax H3**: needs ComfyUI ≥ 0.30.0 (native `MiniMaxH3ImageToVideo` / `MiniMaxH3ReferenceToVideo` nodes); on ROCm use ≥ 0.34.0 (older versions can produce NaN audio on long takes) and consider `--use-ck-attention` (see docs/arch/minimaxh3.md, AMD/ROCm). On ROCm the nvfp4 text encoder yields all-NaN conditioning (prompt ignored) — use the int8_convrot encoder (docs/arch/minimaxh3.md). Guidance-free — the video step's guidance/negative params are ignored by this arch. R2V requires the optional `refUnetName` (Ref2VA checkpoint) on the model config; without it, uploaded references fall back to I2V first-frame conditioning. The R2V builder passes reference images as dotted dynamic inputs (`ref_images.ref_image_0` …) as serialized in the official Comfy-Org templates — if a ComfyUI update rejects them, re-export a template via "Save (API format)" to confirm the current serialization. Open weights are 768p-capped and region-restricted (see docs/arch/minimaxh3.md).
- **Anima IP-Adapter**: needs `LuciferTC9527/ComfyUI-Anima_IP-Adapter`. Its apply node holds one set
  of image tokens per model, so the builder uses only the first reference. `use_lora` is kept off: the pack leaves
  its LoRA on the shared model, which changes later non-adapter renders until the model is unloaded.
