# MiniMax H3 (Hailuo 3)

MiniMax H3 is an open-weights 33B omni-modal video model (released 2026-08-03) that
generates up to ~15 seconds of video **with native stereo audio in a single pass**. It
uses only native ComfyUI nodes — **ComfyUI ≥ 0.30.0 required**, no custom node packs.

Two checkpoints cover three modes:

| Mode | Checkpoint | ComfyRefinery behavior |
|---|---|---|
| Text-to-video | FL2VA | Video step with no image input |
| Image-to-video | FL2VA | Previous step's output (or a single uploaded reference) becomes the first frame |
| Reference-to-video | Ref2VA | Uploaded reference images are passed as `<Picture 1>…<Picture N>` — requires the **Ref2VA UNet file** and the **Audio VAE file** to be set on the model; routing is automatic when references are present |

## Files needed in ComfyUI

| Field | File | ComfyUI folder |
|---|---|---|
| UNet file | `minimax_h3_fl2va_pruned_int8_convrot.safetensors` (19.5 GB) | `models/diffusion_models/` |
| Ref2VA UNet file *(optional)* | `minimax_h3_ref2va_pruned_int8_convrot.safetensors` | `models/diffusion_models/` |
| Text encoder file | `qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors` (14.6 GB) on NVIDIA; `qwen3vl_32b_minimax_h3_int8_convrot.safetensors` (25.3 GB) on AMD/ROCm — see [ROCm](#amdrocm) | `models/text_encoders/` |
| VAE file | `minimax_h3_video_vae_fp16.safetensors` (5.2 GB), or `minimax_h3_video_vae_int8_convrot.safetensors` (2.8 GB) | `models/vae/` |
| Audio VAE file *(optional for T2V/I2V; required for R2V)* | `minimax_h3_audio_vae_fp32.safetensors` (0.6 GB) | `models/vae/` |
| Turbo LoRA (FL2VA) *(optional)* | `minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors`, or the 4-step `minimax_h3_fl2v_turbo_4step_v1.0_768p_comfyui_bf16.safetensors` | `models/loras/` |
| Turbo LoRA (Ref2VA) *(optional)* | `minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors` | `models/loras/` |

Larger/heavier variants exist in the same repo (`_int8_convrot` 31.7 GB, `_bf16`
61.7 GB for the UNet; `int8_convrot`/`bf16` for the text encoder) — the pruned int8 UNet +
nvfp4 encoder combination is the recommended NVIDIA setup (~40 GB total; runs on 12 GB
VRAM cards via dynamic offloading). On AMD/ROCm the nvfp4 encoder is emulated and produces
NaN conditioning, so use the int8 convrot encoder there (~51 GB total).

## Where to download

```bash
cd /path/to/ComfyUI/models
wget -P diffusion_models/ "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/diffusion_models/minimax_h3_fl2va_pruned_int8_convrot.safetensors"
wget -P diffusion_models/ "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/diffusion_models/minimax_h3_ref2va_pruned_int8_convrot.safetensors"
wget -P text_encoders/   "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors"
# AMD/ROCm: use this encoder instead of the nvfp4 one
# wget -P text_encoders/ "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/text_encoders/qwen3vl_32b_minimax_h3_int8_convrot.safetensors"
wget -P vae/             "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/vae/minimax_h3_video_vae_fp16.safetensors"
wget -P vae/             "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/vae/minimax_h3_audio_vae_fp32.safetensors"
wget -P loras/           "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/loras/minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors"
wget -P loras/           "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/loras/minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors"
```

- ComfyUI repackage (all files above): <https://huggingface.co/Comfy-Org/MiniMax-H3>
- Original weights (Diffusers format): <https://huggingface.co/MiniMaxAI/MiniMax-H3>

## Audio generation

| What | Detail |
|---|---|
| How | H3's sampled latent carries video **and** audio; ComfyRefinery decodes both (`VAEDecode` + `VAEDecodeAudio`) and muxes them into one MP4 via `CreateVideo` |
| Enable | Set the **Audio VAE file** on the model — leave it blank to skip audio decoding on T2V/I2V. Reference-to-video cannot skip it: `audio_vae` is a required input of `MiniMaxH3ReferenceToVideo`, so R2V refuses to run without the file |
| Output | 32 kHz stereo embedded in the video file; no extra SSE events or routes |
| Prompting | Describe the soundtrack in the prompt (the default skill adds an `Audio:` line) — music, ambience, effects, and spoken dialogue are all generated |
| Silent fallback | When audio is enabled the graph also saves an `iterator_video_noaudio_*` copy straight from the frame decoder, written before the audio path runs. If the muxed save then fails, the take is kept without sound and a warning is recorded on it instead of losing the render. On AMD/ROCm use ComfyUI ≥ 0.34: older versions can produce invalid audio on long takes, which makes the muxed save fail. |

## Reference-to-video (R2V)

When the workflow's video step receives uploaded references (and no chained image from
a previous step), ComfyRefinery switches to the Ref2VA checkpoint automatically and
wires every reference into `MiniMaxH3ReferenceToVideo`. References are cited in the
prompt by upload order as `<Picture 1>`, `<Picture 2>`, … with an explicit role
(identity / style / object) — the prompt refiner does this automatically. Model limits:
up to 9 reference images — extra uploads are dropped with a warning on the take
(`maxReferences: 9` in `ARCH_META`). If the Ref2VA UNet is not configured, the first
reference falls back to plain I2V first-frame conditioning instead. The Audio VAE must
be set: the reference node requires `audio_vae` (ComfyUI 0.34) and the step fails early
with a clear message when it is blank.

`MiniMaxH3ReferenceToVideo` accepts more than images (ComfyUI 0.34 schema). The builder
wires all three groups; video steps currently pass images only:

| Node input group | Max | Source | Prompt tag |
|---|---|---|---|
| `ref_images.ref_image_{i}` | 9 | `LoadImage` | `<Picture i>` |
| `ref_videos.ref_video_{k}` (frames, 2–15 s at 24 fps) + `ref_video_audios.ref_video_audio_{k}` (its soundtrack) | 3 | `LoadVideo → GetVideoComponents` ([0] frames, [1] audio) | `<Video k>` |
| `ref_audios.ref_audio_{j}` (standalone audio, e.g. a voice sample) | 3 | `LoadAudio` | `<Audio j>` |

Reference clips and audio files are uploaded to ComfyUI's `input/` through the same
`/upload/image` route the ComfyUI frontend uses for media. The FL2VA node also takes an
optional `last_frame` (builder param `lastFrameRef`, same scaling chain as `first_frame`),
which video steps do not set yet.

## AMD/ROCm

- **Text encoder:** use `qwen3vl_32b_minimax_h3_int8_convrot.safetensors`, not the nvfp4 file. nvfp4 is emulated on
  AMD and returns NaN conditioning, so the video ignores the prompt. To check, render two different prompts on the
  same seed: the clips must clearly differ.
- **Resolution:** if the end of a 1344×768 take breaks up into a block grid, use 1024×576.
- **Attention:** starting ComfyUI with `--use-ck-attention` can be much faster than the default on long takes.

## Speed and memory

- Time per step grows quickly with size and length: tokens = latent frames × (W/16 × H/16) / 4. Draft at a
  smaller size or with fewer frames.
- The attention backend matters more than keeping the whole UNet in VRAM; ComfyUI streams the part that does not
  fit from system RAM at little cost.
- With a second GPU, moving the VAEs there (model settings → device) leaves more room for the UNet.

## Required custom nodes

None — `MiniMaxH3ImageToVideo`, `MiniMaxH3ReferenceToVideo`, `VAEDecodeAudio`,
`SamplerCustomAdvanced`, `CreateVideo`, and `SaveVideo` are all core nodes in
ComfyUI ≥ 0.30.0.

## Notes

- **Guidance-free**: no negative prompt and no CFG — sampling uses `BasicGuider` with
  the `res_multistep` sampler and `simple` scheduler (20 steps default).
- **Frame grid**: valid lengths are `17k+5` frames (5, 22, 39, 56, 73, 90, 107, 124…).
  ComfyRefinery snaps the requested count **up** to the next valid value. Default 73
  frames ≈ 3 s at the fixed 24 fps.
- **Resolution**: native 1344×768 (0.9 MP budget, dimensions on a /32 grid). The open
  weights are capped at 768p on the short edge; input images are auto-scaled.
- **LoRAs**: H3 LoRAs patch the DiT only, so they load through `LoraLoaderModelOnly`,
  chained after the turbo LoRA. Video steps take an always-on LoRA list. Register
  and tag files as `minimaxh3` under **Components → LoRAs** so the pickers offer them.
- **Turbo LoRAs**: distilled for **8** or **4** steps (FL2VA, depending on the file) / **4** steps (Ref2VA) — ~2× faster
  with a small quality cost. When a turbo LoRA is active and the video step doesn't pin
  a step count, ComfyRefinery uses the LoRA's trained count, read from its file name (running a
  turbo LoRA at the full 20 steps over-walks the schedule and produces grainy output).
  For maximum quality, clear the turbo LoRA field and generate at 20 steps.
- **License**: released under the MiniMax H3 Community License; the open weights carry
  region restrictions (US, EU, UK, and South Korea are excluded territories) — check
  the license terms for your jurisdiction before downloading.
- **Prompting** (default skill, `src/services/skills.js`): the official brief format from
  the model repo's `docs/VIDEO_PROMPT_WRITING_GUIDE_base_en.md` — an alignment line when
  frames are given ("Picture 1 (from Shot 1) aligns with the 0.00-second mark…"; ComfyUI's
  tokenizer presents the first/last frame as `<Picture 1>`/`<Picture 2>` with no chat
  template), then `integrated_multimodal_description:` / `overall_soundscape:` /
  `non_diegetic_music:` sections, `[Shot 2] At 00:03.500, the camera cuts to…` for cuts,
  `(S1) says: <d>[English] …</d>` for dialogue, and the camera vocabulary (Static Shot,
  Push In, Pan Left, … with amplitude/speed). **A fixed camera must be written as
  "The camera holds a static shot"** with no other camera language — the model adds motion
  whenever a move is implied ("handheld", "reveal", "dynamic"). Adherence is better at
  lower resolutions (community reports on the HF discussions).
- **Not wired up:** the latent upscaler (`minimax_h3_latent_upscaler_3d_v1`), the Fun ControlNet union patches
  and the `embeddings/` effects in the same repo work in ComfyUI but have no field here.
