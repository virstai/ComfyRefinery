'use strict';

// Map preprocessor type → ComfyUI node for comfyui_controlnet_aux.
// All preprocessors auto-download their model weights on first use.
//
// Rankings for photo-to-anime style transfer (Klein → SDXL Illustrious):
//   depth_anything — best: 3D spatial layout only, no texture or color (Depth Anything V2)
//   depth      — the older MiDaS, for ControlNets trained on its maps
//   softedge   — good: loose edge contours, versatile, handles diverse sources
//   lineart_realistic — precise lines from photographic/realistic sources
//   lineart_anime     — smoother anime-style contours from already-stylized sources
//   scribble   — loose hand-drawn lines; pairs with scribble / any-test LLLite weights
//   pose       — DWPose skeleton
//   none       — image is already a control map; no node is added (lib/controls.js)
//   canny      — avoid for style transfer: too rigid, over-constrains anatomy
const PREPROCESSORS = ['depth_anything', 'depth', 'softedge', 'lineart_realistic', 'lineart_anime', 'canny', 'scribble', 'pose', 'none'];

// wholePicture: read the pose from the whole picture instead of looking for people first.
function buildPreprocessorNode(type, imageRef, resolution, { wholePicture } = {}) {
  switch (type) {
    case 'depth_anything':
      return { class_type: 'DepthAnythingV2Preprocessor', inputs: { image: imageRef, ckpt_name: 'depth_anything_v2_vitl.pth', resolution } };
    case 'depth':
      return { class_type: 'MiDaS-DepthMapPreprocessor', inputs: { image: imageRef, a: Math.PI * 2, bg_threshold: 0.1, resolution } };
    case 'softedge':
      return { class_type: 'HEDPreprocessor', inputs: { image: imageRef, safe: 'enable', resolution } };
    case 'lineart_realistic':
      // comfyui_controlnet_aux's realistic lineart node is LineArtPreprocessor (coarse=disable)
      return { class_type: 'LineArtPreprocessor', inputs: { image: imageRef, resolution, coarse: 'disable' } };
    case 'lineart_anime':
      return { class_type: 'AnimeLineArtPreprocessor', inputs: { image: imageRef, resolution } };
    case 'canny':
      return { class_type: 'CannyEdgePreprocessor', inputs: { image: imageRef, low_threshold: 100, high_threshold: 200, resolution } };
    case 'scribble':
      return { class_type: 'ScribblePreprocessor', inputs: { image: imageRef, resolution } };
    case 'pose':
      return { class_type: 'DWPreprocessor', inputs: {
        image: imageRef, detect_hand: 'enable', detect_body: 'enable', detect_face: 'enable', resolution,
        bbox_detector: wholePicture ? 'None' : 'yolox_l.onnx', pose_estimator: 'dw-ll_ucoco_384.onnx',
      } };
    default:
      return { class_type: 'MiDaS-DepthMapPreprocessor', inputs: { image: imageRef, a: Math.PI * 2, bg_threshold: 0.1, resolution } };
  }
}

module.exports = { buildPreprocessorNode, PREPROCESSORS };
