# MOSS-Image

**Architecture key:** `mossimage`
**Loading mode:** Split (UNETLoader + CLIPLoader + VAELoader) — no checkpoint file exists
**Custom nodes required:** None — native ComfyUI core nodes. Needs ComfyUI **≥ 0.42.0**
(MOSS-Image support, PR #17095); the reference-image edit encoder (`TextEncodeMOSSImageEdit`)
ships from **0.43.0**.

MOSS-Image is a 5B-parameter single-stream diffusion transformer from OpenMOSS (Fudan
University), trained from scratch, released October 2026 under Apache 2.0. It pairs a stock
**Qwen3.5-9B** text encoder (vision tower included) with the **FLUX.2 small VAE**. Its strengths
are long prompts (~4K tokens), bilingual English/Chinese **text rendering**, and JSON layout
control (bounding boxes). Two checkpoints: **SFT** (instruction-tuned, clearer text grouping and
layouts — the default here) and **Base** (no post-training or CFG distillation — better for
community LoRA training).

- HuggingFace (ComfyUI-repackaged): [Comfy-Org/MOSS-Image](https://huggingface.co/Comfy-Org/MOSS-Image)
- Upstream weights: [OpenMOSS-Team/MOSS-Image-SFT](https://huggingface.co/OpenMOSS-Team/MOSS-Image-SFT)
- GitHub + user guide: [OpenMOSS/MOSS-Image](https://github.com/OpenMOSS/MOSS-Image)
- Technical report: [openmoss.ai/MOSS-Image/paper](https://openmoss.ai/MOSS-Image/paper/MOSS_Image_Technical_Report.pdf)
- ComfyUI tutorial: [docs.comfy.org/tutorials/image/moss-image/moss-image](https://docs.comfy.org/tutorials/image/moss-image/moss-image)

---

## Model Files

Download and place in the directories below. Pick one diffusion-model precision: `int8_convrot`
(5.4 GB, what the official ComfyUI templates use) or `bf16` (10.2 GB, if you have the VRAM).

| File | Directory | Download |
|------|-----------|----------|
| `moss_image_sft_int8_convrot.safetensors` (or `moss_image_sft_bf16`, or the `moss_image_base_*` twins) | `ComfyUI/models/diffusion_models/` | [Comfy-Org/MOSS-Image](https://huggingface.co/Comfy-Org/MOSS-Image/tree/main/diffusion_models) |
| `qwen3.5_9b_w4a8_gptq.safetensors` (7.3 GB; or `qwen3.5_9b_int8_convrot`, 9.8 GB, slightly higher precision) | `ComfyUI/models/text_encoders/` | [Comfy-Org/MOSS-Image](https://huggingface.co/Comfy-Org/MOSS-Image/tree/main/text_encoders) |
| `flux2-vae_small.safetensors` (0.25 GB) | `ComfyUI/models/vae/` | [Comfy-Org/MOSS-Image](https://huggingface.co/Comfy-Org/MOSS-Image/tree/main/vae) |
| `moss_image_edit_lora_rank_64_bf16.safetensors` (0.3 GB, optional — reference images) | `ComfyUI/models/loras/` | [Comfy-Org/MOSS-Image](https://huggingface.co/Comfy-Org/MOSS-Image/tree/main/loras) |

> The text encoder must be one of the Comfy-Org `qwen3.5_9b_*` files: they carry the Qwen3.5
> vision weights, which the edit encoder needs to see reference images. A text-only Qwen3.5
> export loads for txt2img but cannot encode references.

---

## ComfyRefinery Model Config

In the Models panel, create a new model with:

- **Architecture:** MOSS-Image
- **Diffusion model (UNet):** `moss_image_sft_int8_convrot.safetensors`
- **Text encoder file:** `qwen3.5_9b_w4a8_gptq.safetensors`
- **VAE:** `flux2-vae_small.safetensors`
- **Edit LoRA (reference images):** `moss_image_edit_lora_rank_64_bf16.safetensors` — only
  needed for the **adapter** image-input mode (see Capabilities).
- **Skip-layer guidance:** on (default). The negative branch skips DiT layer 22 for the first
  half of sampling — the official setting. Off looks more "realistic" but can collapse detail,
  and SLG can over-saturate anime styles; toggle per model.
- **CFG scale / negative prompt:** fully supported. Default CFG 2.5 and the recommended negative
  `nsfw, worst quality, bad anatomy, watermark, jpeg artifact`.

Device placement (ComfyUI-MultiGPU) works as for any split arch: the 9B text encoder is the
natural candidate for a second card or CPU.

---

## Capabilities

### LoRA

Supported. MOSS-Image LoRAs are trained with the text encoder frozen, so the builder uses
`LoraLoaderModelOnly` — the text encoder path is never patched. Kijai's experimental
`moss_image_sft_lora_blocks_21_to_49_rank_512_bf16.safetensors` at about **−0.5** strength
reduces SFT banding ([Kijai/MOSS-image_experimental](https://huggingface.co/Kijai/MOSS-image_experimental)).

### img2img (init-image)

Supported. `referenceStrategy.diffusion.mode: "init-image"` (or chain mode `init-image`)
VAE-encodes the image with the FLUX.2 VAE and samples at `denoise` (default 0.6). This is also
how the official multi-pass upscaling works: render at 1–2 MP, upscale the pixels, re-encode and
sample again at denoise ≈ 0.6 per 1.5× step (a **hires** upscale step does exactly this).

### Adapter (reference images) — edit LoRA

Supported, via the official **edit LoRA**. With image-input mode `adapter` (user references or
the chained image), the builder:

1. chains `moss_image_edit_lora_rank_64_bf16.safetensors` after the step's own LoRAs
   (`LoraLoaderModelOnly`, strength 1.0);
2. fits each reference to the step's pixel budget on the /16 grid
   (`ImageScaleToTotalPixels`, lanczos) — references enter the DiT at exactly the size they
   arrive with, so the output size and the reference size should match;
3. encodes **both** the positive and the negative prompt with `TextEncodeMOSSImageEdit`
   (`edit_format: Moss-Image-Edit`, references as latents through the VAE) — the negative sees
   the same references and describes what to avoid, not what to remove from the scene;
4. samples from an empty latent at the step size — the LoRA redraws the frame with only the
   described change.

ComfyUI's edit template samples with 30 steps, CFG 4, `euler` / `normal` and skip-layer guidance over the
whole schedule. Set the first four on the step when an edit comes out too weak at the txt2img defaults.

The base model itself has **no image input**: without the edit LoRA set on the model, the adapter
mode fails the step with a clear error (switch the step to txt2img / init-image instead).
Up to four references work; say in the prompt what each one is for. The LoRA responds best to
the phrasing it was trained on: *"Change only the X to Y. Keep the character, face, hair, pose,
background and composition unchanged."* — the arch's default prompt skill tells the LLM so.

`editFormat` can be set in a step's params to `ai-toolkit` or `ai-toolkit (kv_cache off)` for
LoRAs trained with ai-toolkit's MOSS-Image Edit Training; the shipped LoRA uses `Moss-Image-Edit`
(default). Picking the wrong layout still returns an image, but identity and framing drift.

### ControlNet

Not wired up. ComfyUI core has `MOSSImageControl` (color-region and depth maps for a
color/depth control adapter loaded as a LoRA) — a candidate for the structural chain mode once
the adapter weights are generally available. Pose, tile and structural ControlNet are not
available on this arch.

### Layout prompts (bounding boxes)

Not exposed in the UI. MOSS-Image accepts a JSON layout prompt (`MOSSImageLayoutPrompt` builds it
from drawn boxes) — the model reads it as plain text, so a layout JSON pasted as the prompt with
prompt refinement disabled goes straight through. Turning the LLM prompt writer on would rewrite
it, so keep refinement off for layout prompts.

---

## Recommended Settings

| Parameter | SFT (default) | Base |
|-----------|---------------|------|
| Resolution | 1024×1024 (1 MP) — 1 to 2 MP recommended, 0.25 to 4 MP works | same |
| Grid | multiples of 16 | same |
| Steps | 25 (ComfyUI template) — 50 official | 50 |
| CFG scale | 2.5 (template) — 3 official | 3.0–6.0 |
| Sampler / scheduler | `er_sde` / `simple` (template; both in ComfyUI core) — `euler` official | `euler` / `simple` |
| Skip-layer guidance | layer 22, 0–50 % of the schedule | same |
| Shift | 5.0, baked into ComfyUI's model detection; `shift` in step params inserts `ModelSamplingAuraFlow` | same |
| Negative prompt | `nsfw, worst quality, bad anatomy, watermark, jpeg artifact` | same |

The 25-step / CFG 2.5 / `er_sde` defaults follow kijai's ComfyUI MOSS-Image PR and the official
template — a speed trade-off. For results closer to OpenMOSS's own, use 50 steps, CFG 3, `euler`.

A `moss_image_base_*` file gets the Base values as its defaults.

Above 2 MP use multi-pass upscaling (hires step at denoise ≈ 0.6) rather than a single large
canvas; ≥ 8K canvases need tiled VAE decode, which the builder does not emit.

---

## Prompting

The model was trained on long captions — the arch's default prompt skill mirrors the official
[MOSS-Image Prompt Enhancer skill](https://github.com/OpenMOSS/MOSS-Image/blob/main/skills/moss-image-prompt-enhancer/SKILL.md):
open with medium + subject, 200–320 words (more for posters and text-heavy scenes), every piece of
visible text verbatim in double quotes with its carrier, position, typeface and legibility, no tag
soup or quality boosters, and never sizes or ratios in the caption. English prompts work best;
Chinese is supported natively. Use `\n` or real line breaks when a specific line break matters —
the model's automatic line breaks may not match intent.

The official ComfyUI template runs a **prompt upsampler** on the Qwen3.5 encoder inside the
graph; ComfyRefinery uses its own LLM prompt writer instead (same system-prompt lineage), so the
`TextGenerate` node is not emitted.

---

## Known Limitations

- **Reference images need the edit LoRA** — the base model cannot copy a reference. Without the
  LoRA, adapter mode errors out by design instead of silently ignoring the references.
- **Vision guidance notes still work** without the LoRA (the LLM sees the references), just like
  on other archs.
- **Text encoder VRAM:** the w4a8 Qwen3.5-9B is ~7 GB on top of the 5.4 GB int8 DiT. Place the
  encoder on a second GPU or CPU via device placement if the card is tight.
- **Edit mode needs more sampling memory than txt2img.** The references are extra image tokens in
  every DiT step (a 1 MP reference roughly doubles the sequence), so the KSampler can run out of
  VRAM where plain txt2img at the same size does not. Verified on a 32 GB card shared with another GPU
  tenant (about 5 GB free beyond the models): txt2img and init-image at 1024×1024 run in ~27 s,
  the edit at 768×768 in ~42 s, while the edit at 1024×1024 hits `hipErrorOutOfMemory` even with
  the text encoder placed on the second GPU. Free the card (stop other GPU tenants, or
  enable the LLM unload setting if the tenant is the LLM server) or lower the step size for edits; the official template notes 0.26 MP
  (a 512 px long edge) still edits but starts re-framing the subject.
- **Requires ComfyUI ≥ 0.42** (System page flags the arch as unavailable on older cores).
