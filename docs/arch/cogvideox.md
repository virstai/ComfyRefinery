# CogVideoX 1.5

Zhipu AI's 5B video model from late 2024. ComfyRefinery runs it on **native ComfyUI nodes**; the
`ComfyUI-CogVideoXWrapper` pack is no longer used. For new setups, [Wan 2.2 5B](wanvideo.md) is the better
model.

**Only version 1.5 works.** ComfyUI also loads the older CogVideoX 1.0 and 2B weights, but in our tests on
0.50.0 they gave noise instead of video, so the converter below refuses them.

## Files needed in ComfyUI

| Field | File | ComfyUI folder |
|---|---|---|
| UNet | a **converted** transformer (see below) | `models/diffusion_models/` |
| Text encoder | `t5xxl_fp8_e4m3fn_scaled.safetensors` (the T5-XXL that Flux.1 uses) | `models/text_encoders/` |
| VAE | `cogvideox_vae_bf16.safetensors` | `models/vae/` |

| Model | Download (single file) | Modes |
|---|---|---|
| Text-to-video | `CogVideoX_1_5_5b_T2V_bf16.safetensors` in [Kijai/CogVideoX-comfy](https://huggingface.co/Kijai/CogVideoX-comfy) (11.1 GB) | T2V |
| Image-to-video | `CogVideoX_1_5_5b_I2V_bf16.safetensors` in the same repo (11.1 GB) | I2V |
| VAE | `cogvideox_vae_bf16.safetensors` in the same repo | |

### Convert the transformer

ComfyUI detects CogVideoX by its own layer names, and every published file uses the diffusers ones; loaded as
is, it fails with "Could not detect model type". The converter renames the layers and copies the weights
unchanged. It needs neither Python nor torch:

```bash
# from the ComfyRefinery checkout
node scripts/convert-cogvideox.js CogVideoX_1_5_5b_I2V_bf16.safetensors \
  /path/to/ComfyUI/models/diffusion_models/cogvideox1.5_5b_i2v_bf16.safetensors
```

The VAE file needs no conversion.

## Recommended settings

| Parameter | Value |
|---|---|
| Resolution | 1360×768 |
| Frames / rate | 81 at 16 fps |
| Steps | 50 |
| CFG | 4 (3–4; the published value of 6 came out overexposed in our tests) |
| Scheduler | `simple` |
| Sampler | fixed: `VOIDSampler`, ComfyUI's port of the model's own DDIM sampler |

## Notes

- **The sampler cannot be changed.** The regular samplers (`euler` and the rest) return pure noise with this
  model. `VOIDSampler` is part of ComfyUI; its name comes from VOID, an inpainting model built on CogVideoX.
- **Fixed resolution.** The weights are trained at 1360×768, so an image-to-video step does not follow the
  input image's aspect ratio (`followInputAspect: false`); the image is centre-cropped to the video size.
- **Slow.** 49 frames at full size and 50 steps took about 17 minutes on a 16 GB RTX 4070 Ti SUPER.
- **Image-to-video can come out almost still.** Our test clip kept the picture intact but barely moved. Describe
  one clear, large motion, or use Wan or LTX-Video when movement matters.
- **Upgrading:** model entries made for the wrapper used the checkpoint loader. Set the UNet, text encoder and
  VAE fields; until then the step fails with a message saying so.
