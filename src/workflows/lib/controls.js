'use strict';

const { buildPreprocessorNode } = require('./preprocessors');

const imagePath = ref => (ref.subfolder ? `${ref.subfolder}/${ref.filename}` : ref.filename);

// Node ids of the n-th ControlNet of a graph. `map` previews the extracted control map.
const ids = n => Object.fromEntries(['load', 'fit', 'map', 'invert', 'preview', 'loader', 'apply'].map((k, i) => [k, String(700 + n * 10 + i)]));
const mapPreviewId = n => ids(n).preview;

// Adds every ControlNet in p.controls ({ image, model, preprocessor, invert, strength,
// endPercent }) in order. `apply(loaderId, imageRef, control)` returns the apply node and
// advances the caller's refs.
function addControls(nodes, p, loaderNode, apply) {
  (p.controls ?? []).forEach((c, n) => {
    if (!c.image || !c.model) return;
    const id = ids(n);
    nodes[id.load] = { class_type: 'LoadImage', inputs: { image: imagePath(c.image) } };
    // Cropped, never stretched: a squashed pose or outline would be followed as it is.
    // In img2img the start image sets the size, and ComfyUI fits the map to it the same way.
    let imageRef = [id.load, 0];
    if (!p.initImage) {
      nodes[id.fit] = { class_type: 'ImageScale', inputs: { image: imageRef, width: p.width, height: p.height, upscale_method: 'lanczos', crop: 'center' } };
      imageRef = [id.fit, 0];
    }
    if (c.preprocessor) {
      nodes[id.map] = buildPreprocessorNode(c.preprocessor, imageRef, Math.max(p.width, p.height));
      imageRef = [id.map, 0];
      if (c.invert) {
        nodes[id.invert] = { class_type: 'ImageInvert', inputs: { image: imageRef } };
        imageRef = [id.invert, 0];
      }
      nodes[id.preview] = { class_type: 'PreviewImage', inputs: { images: imageRef } };
    }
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
