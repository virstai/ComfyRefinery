# SDXL

Stable Diffusion XL — native 1024×1024 checkpoint format with an optional two-stage refiner. Wide model library on Civitai; most community SDXL models are single-file checkpoints.

## Files needed in ComfyUI

| Field | File | ComfyUI folder |
|---|---|---|
| Checkpoint | e.g. `sd_xl_base_1.0.safetensors` | `models/checkpoints/` |
| VAE *(optional)* | `sdxl-vae-fp16-fix.safetensors` | `models/vae/` |
| Refiner checkpoint *(optional)* | `sd_xl_refiner_1.0.safetensors` | `models/checkpoints/` |
| IPAdapter model *(optional, reference adapter only)* | e.g. `ip-adapter-plus_sdxl_vit-h.safetensors` | `models/ipadapter/` |
| CLIP Vision *(optional, required with IPAdapter)* | `CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors` | `models/clip_vision/` |
| ControlNet models *(optional)* | e.g. `illustriousXLv0.1_depth_midas_fp16.safetensors`, `OpenPoseXL2.safetensors` | `models/controlnet/` |

The fp16-fix VAE is strongly recommended over the base SDXL VAE — it prevents NaN colour artefacts when running in fp16.

## Where to download

- **SDXL base + refiner** — [Hugging Face stabilityai/stable-diffusion-xl-base-1.0](https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0)
- **Community SDXL checkpoints** — [Civitai](https://civitai.com) (filter by SDXL)
- **VAE (fp16-fix)** — [Hugging Face madebyollin/sdxl-vae-fp16-fix](https://huggingface.co/madebyollin/sdxl-vae-fp16-fix)
- **IPAdapter models + CLIP Vision** — [Hugging Face h94/IP-Adapter](https://huggingface.co/h94/IP-Adapter) (`sdxl_models/` folder; the encoder is `models/image_encoder/model.safetensors`, saved under the name above). Files trained for the ViT-G encoder need `vit-g` in their name
- **Pose ControlNet** — [Hugging Face thibaud/controlnet-openpose-sdxl-1.0](https://huggingface.co/thibaud/controlnet-openpose-sdxl-1.0) (`OpenPoseXL2.safetensors`). Alternative: [Hugging Face xinsir/controlnet-openpose-sdxl-1.0](https://huggingface.co/xinsir/controlnet-openpose-sdxl-1.0).
- **Tile ControlNet** — [Hugging Face xinsir/controlnet-tile-sdxl-1.0](https://huggingface.co/xinsir/controlnet-tile-sdxl-1.0) (the file in that repo is `diffusion_pytorch_model.safetensors` — rename it when downloading). Alternative: [Hugging Face TTPlanet/TTPLanet_SDXL_Controlnet_Tile_Realistic](https://huggingface.co/TTPlanet/TTPLanet_SDXL_Controlnet_Tile_Realistic) if you want a version tuned for high-detail upscale workflows.
- **Depth and soft edge ControlNets** — [MIC-Lab/illustriousXLv0.1_controlnet](https://huggingface.co/MIC-Lab/illustriousXLv0.1_controlnet) for Illustrious checkpoints, see [Which files](#which-files).

## Required custom nodes

- **IPAdapter** *(only for the reference adapter)* — [cubiq/ComfyUI_IPAdapter_plus](https://github.com/cubiq/ComfyUI_IPAdapter_plus)
- **comfyui_controlnet_aux** *(only for ControlNets that read a photo or drawing, and for the pose draft)* — [Fannovel16/comfyui_controlnet_aux](https://github.com/Fannovel16/comfyui_controlnet_aux)

The ControlNet nodes themselves are built into ComfyUI, so a tile ControlNet needs no custom nodes. To install
comfyui_controlnet_aux, clone it into `custom_nodes/`, then run `pip install -r requirements.txt` with ComfyUI's venv.
Its detector models download on first use.

## ControlNet

A ControlNet makes the image follow a picture: its depth, its outlines or a pose. The prompt still decides what is
drawn and in which style. That also makes it a good way to chain models: one with strong prompt adherence (e.g. Flux 2
Klein) makes the composition, and SDXL draws it in its own style.

### Set it up

1. Put the files in `models/controlnet/` and install the `comfyui_controlnet_aux` node pack (see above). Restart ComfyUI.
2. Open **Components → ControlNets** and press **Rescan**. Each file is listed with what it follows; set
   **What it follows** yourself if a file is not recognised.
3. In the workflow's generate step, press **+ Add ControlNet**, pick the file, and choose the **Picture it follows**.
4. With *Uploaded picture*, a box for the picture appears next to the prompt on the **Generate** page.

Photos and drawings are turned into the right map for you. If your picture already is a depth map or pose skeleton,
click it in the prompt bar and tick *This is already a pose skeleton* (or depth map, line art). A step can use several ControlNets at once.

### Which files

| To copy | File | Notes |
|---|---|---|
| depth: layout, near and far | `illustriousXLv0.1_depth_midas_fp16.safetensors` | a good first choice |
| soft outlines | `illustriousXLv0.1_Softedge_fp16.safetensors` | looser, more style freedom |
| a pose | `OpenPoseXL2.safetensors` | from a picture, or from the prompt alone |
| everything, in fresh detail | `controlnet-tile-sdxl-1.0.safetensors` | see [Tile](#tile) |

**Match the ControlNet to the checkpoint.** Illustrious v0.1 uses **eps** prediction; v3.0+ and some NoobAI variants
use **v-pred**. The wrong pair gives washed-out or noisy images at any strength. The MIC-Lab files are eps. The
windsingai tile model (`Illustrious-XL-Tile`) is v-pred only. A generic SDXL ControlNet on an Illustrious checkpoint
causes colour drift.

### Settings

Depth maps are made with Depth Anything V2, or with MiDaS for files that have `midas` in their name, because a ControlNet
works best with the kind of map it was trained on. Change it per file on the Components page.

Start with depth at **Strength** 0.9 and **End at** 0.65, the defaults. End at 0.65 stops the control after 65% of the
steps; lower values improve eyes and fine detail and follow the layout less. Lower the strength if the style is held
back.

For files that read several kinds of map, **Turn the picture into** chooses how the picture is read:

| Choice | Node | Best for |
|---|---|---|
| Depth (Depth Anything V2) | `DepthAnythingV2Preprocessor` | spatial layout, lighting feel |
| Depth (MiDaS, older) | `MiDaS-DepthMapPreprocessor` | files trained on MiDaS maps, such as `…depth_midas…` |
| Soft edges (HED) | `HEDPreprocessor` | shape outlines with more style freedom |
| Line art, anime | `AnimeLineArtPreprocessor` | exact anime contours; also carries over the art style |
| Line art, realistic | `LineArtPreprocessor` (coarse off) | photos |
| Canny edges | `CannyEdgePreprocessor` | hard edges, architecture |
| Scribble | `ScribblePreprocessor` | rough sketches |

### Pose without a picture

Add a pose file and set **Picture it follows** to *No picture: pose from the prompt*. A quick draft is rendered from your
prompt, its pose is read, and the real image follows that pose. **When** decides if this happens for every image or
only when the LLM asks for it. If no person is found in the draft, the step stops with an error.

### Tile

Tile redraws a picture in fresh detail while keeping its content, without the quality loss of a plain img2img pass. It
needs to start from that picture: set **Draw from a picture** to *Start from the picture (img2img)* with a denoise
around 0.65, add the tile file, and set **Picture it follows** to *This step's start image*. Strength defaults to
0.5; higher values hold the source more strictly.

With a refiner, ControlNets apply to the base pass only.

## Notes

The refiner takes over partway through one shared noise schedule (`KSamplerAdvanced`), at 0.8 by default: with 30 steps, the base runs 24 and the refiner 6. Its prompt is encoded with `CLIPTextEncodeSDXLRefiner` (aesthetic score 6 / 2.5). It only suits the original SDXL base; skip it with community checkpoints. Typical CFG: 7–9. Negative prompts work well.
