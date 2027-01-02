'use strict';

const { buildPreprocessorNode } = require('./preprocessors');

const imagePath = ref => (ref.subfolder ? `${ref.subfolder}/${ref.filename}` : ref.filename);

// Node ids of the n-th ControlNet of a graph. `map` previews the extracted control map.
const ids = n => Object.fromEntries(['load', 'fit', 'map', 'invert', 'preview', 'loader', 'apply', 'trim'].map((k, i) => [k, String(700 + n * 10 + i)]));
const mapPreviewId = n => ids(n).preview;

// Line detectors also draw a faint line along the border of a picture, which would cross the image
// where the padding starts. Returns the size to cut a map to so that border is gone.
const TRIM = 6;
function withoutBorder({ width, height }, p) {
  const scale = Math.min(p.width / width, p.height / height);
  const w = Math.round(width * scale), h = Math.round(height * scale);
  if (p.width - w < 2 && p.height - h < 2) return null; // same shape, nothing is padded
  return p.height - h > p.width - w ? { width: w, height: Math.max(1, h - 2 * TRIM) } : { width: Math.max(1, w - 2 * TRIM), height: h };
}

// Adds every ControlNet in p.controls ({ image, model, preprocessor, invert, fit, padWhite, size,
// strength, endPercent }) in order. `apply(loaderId, imageRef, control)` returns the apply node and
// advances the caller's refs.
function addControls(nodes, p, loaderNode, apply) {
  (p.controls ?? []).forEach((c, n) => {
    if (!c.image || !c.model) return;
    const id = ids(n);
    nodes[id.load] = { class_type: 'LoadImage', inputs: { image: imagePath(c.image) } };
    // Fitted, never stretched: a squashed pose or outline would be followed as it is. Padding
    // goes on the finished map, where it is empty; on the picture its edge would become a line.
    // If the size of an img2img start image is not known, ComfyUI crops the map to it.
    let imageRef = [id.load, 0];
    const fits = !p.initImage || p.sizeKnown;
    const fit  = () => {
      nodes[id.fit] = { class_type: c.fit === 'pad' ? 'ResizeAndPadImage' : 'ImageScale', inputs: c.fit === 'pad'
        ? { image: imageRef, target_width: p.width, target_height: p.height, padding_color: c.padWhite ? 'white' : 'black', interpolation: 'lanczos' }
        : { image: imageRef, width: p.width, height: p.height, upscale_method: 'lanczos', crop: 'center' } };
      imageRef = [id.fit, 0];
    };
    if (fits && c.fit !== 'pad') fit();
    if (c.preprocessor) {
      nodes[id.map] = buildPreprocessorNode(c.preprocessor, imageRef, Math.max(p.width, p.height));
      imageRef = [id.map, 0];
      if (fits && c.fit === 'pad') {
        const cut = c.size && withoutBorder(c.size, p);
        if (cut) {
          nodes[id.trim] = { class_type: 'ImageScale', inputs: { image: imageRef, ...cut, upscale_method: 'lanczos', crop: 'center' } };
          imageRef = [id.trim, 0];
        }
        fit();
      }
      if (c.invert) {
        nodes[id.invert] = { class_type: 'ImageInvert', inputs: { image: imageRef } };
        imageRef = [id.invert, 0];
      }
      nodes[id.preview] = { class_type: 'PreviewImage', inputs: { images: imageRef } };
    } else if (fits && c.fit === 'pad') fit();
    nodes[id.loader] = loaderNode(c.model);
    nodes[id.apply]  = apply([id.loader, 0], imageRef, c, [id.apply, 0], [id.apply, 1]);
  });
}

// Standard ControlNets (SD 1.5, SDXL) steer the conditioning. Returns the new refs.
function applyConditioningControls(nodes, p, positive, negative) {
  addControls(nodes, p, name => ({ class_type: 'ControlNetLoader', inputs: { control_net_name: name } }), (loaderRef, image, c, out0, out1) => {
    const node = { class_type: 'ControlNetApplyAdvanced', inputs: {
      positive, negative, control_net: loaderRef, image,
      strength: c.strength ?? 0.9, start_percent: 0.0, end_percent: c.endPercent ?? 1.0,
    } };
    positive = out0; negative = out1;
    return node;
  });
  return { positive, negative };
}

// Model-patch ControlNets (Anima LLLite, Z-Image Fun) change the model. They stack.
function applyModelPatchControls(nodes, p, modelRef, applyClass, extraInputs = {}) {
  addControls(nodes, p, name => ({ class_type: 'ModelPatchLoader', inputs: { name } }), (loaderRef, image, c, out0) => {
    const node = { class_type: applyClass, inputs: {
      model: modelRef, model_patch: loaderRef, image, ...extraInputs,
      strength: c.strength ?? 0.9, start_percent: 0.0, end_percent: c.endPercent ?? 1.0,
    } };
    modelRef = out0;
    return node;
  });
  return modelRef;
}

module.exports = { applyConditioningControls, applyModelPatchControls, mapPreviewId };
