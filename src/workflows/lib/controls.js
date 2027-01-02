'use strict';

const { buildPreprocessorNode } = require('./preprocessors');

const imagePath = ref => (ref.subfolder ? `${ref.subfolder}/${ref.filename}` : ref.filename);

// Node ids of the n-th ControlNet of a graph. `map` previews the extracted control map.
const ids = n => Object.fromEntries(['load', 'fit', 'map', 'invert', 'preview', 'loader', 'apply', 'trim', 'size', 'latent'].map((k, i) => [k, String(700 + n * 10 + i)]));
const mapPreviewId = n => ids(n).preview;
const mapNodeId    = n => ids(n).map;

// Line detectors also draw a faint line along the border of a picture, which would cross the image
// where the padding starts. Returns the size to cut a map to so that border is gone.
const TRIM = 6;
function withoutBorder({ width, height }, p) {
  const scale = Math.min(p.width / width, p.height / height);
  const w = Math.round(width * scale), h = Math.round(height * scale);
  if (p.width - w < 2 && p.height - h < 2) return null; // same shape, nothing is padded
  return p.height - h > p.width - w ? { width: w, height: Math.max(1, h - 2 * TRIM) } : { width: Math.max(1, w - 2 * TRIM), height: h };
}

// Places a map whole in the middle of the image and carries its edges on to the sides. In a depth map
// black means far away, so black bars next to a nearer background would be drawn as walls or posts.
function padWithEdges(nodes, id, image, size, p) {
  const add = (name, class_type, inputs) => { nodes[`${id}_${name}`] = { class_type, inputs }; return [`${id}_${name}`, 0]; };
  const scale = Math.min(p.width / size.width, p.height / size.height);
  const w = Math.min(p.width, Math.round(size.width * scale)), h = Math.min(p.height, Math.round(size.height * scale));
  const whole = p.width - w < 2 && p.height - h < 2;
  nodes[id] = { class_type: 'ImageScale', inputs: { image, width: whole ? p.width : w, height: whole ? p.height : h, upscale_method: 'lanczos', crop: 'disabled' } };
  if (whole) return [id, 0];
  const x = Math.floor((p.width - w) / 2), y = Math.floor((p.height - h) / 2);
  const sides = p.width - w >= p.height - h;
  // One line of pixels from just inside each edge, drawn out over its half of the image.
  const IN = 2;
  const edge = (name, from) => add(name, 'ImageScale', {
    image: add(`${name}_line`, 'ImageCropV2', { image: [id, 0], crop_region: sides ? { x: from, y: 0, width: 1, height: h } : { x: 0, y: from, width: w, height: 1 } }),
    width: p.width, height: p.height, upscale_method: 'bilinear', crop: 'disabled',
  });
  const put = (name, destination, source, at) => add(name, 'ImageCompositeMasked', { destination, source, x: at[0], y: at[1], resize_source: false });
  const back = put('back', edge('first', IN), edge('last', (sides ? w : h) - 1 - IN), sides ? [Math.floor(p.width / 2), 0] : [0, Math.floor(p.height / 2)]);
  return put('full', back, [id, 0], [x, y]);
}

// Adds every ControlNet in p.controls ({ image, model, preprocessor, invert, fit, padWhite, extend, trim,
// size, strength, endPercent }) in order. `apply(loaderId, imageRef, control)` returns the apply node and
// advances the caller's refs.
function addControls(nodes, p, loaderNode, apply) { // loaderNode(control) → the node that loads the weights
  (p.controls ?? []).forEach((c, n) => {
    if (!c.image || !c.model) return;
    const id = ids(n);
    nodes[id.load] = { class_type: 'LoadImage', inputs: { image: imagePath(c.image) } };
    // 'crop' cuts the picture before it is read; 'pad' and 'stretch' work on the finished map, as
    // the edge of padding on the picture would become a line. Stretched only when asked for: a
    // squashed pose or outline is followed as it is.
    // If the size of an img2img start image is not known, ComfyUI crops the map to it.
    let imageRef = [id.load, 0];
    const fits = !p.initImage || p.sizeKnown;
    // Carrying on edges needs the picture's size; without it, cropping beats black bars.
    if (c.fit === 'pad' && c.extend && !c.size) c = { ...c, fit: 'crop' };
    const late = c.fit === 'pad' || c.fit === 'stretch';
    const fit  = () => {
      if (c.fit === 'pad' && c.extend) { imageRef = padWithEdges(nodes, id.fit, imageRef, c.size, p); return; }
      nodes[id.fit] = { class_type: c.fit === 'pad' ? 'ResizeAndPadImage' : 'ImageScale', inputs: c.fit === 'pad'
        ? { image: imageRef, target_width: p.width, target_height: p.height, padding_color: c.padWhite ? 'white' : 'black', interpolation: 'lanczos' }
        : { image: imageRef, width: p.width, height: p.height, upscale_method: 'lanczos', crop: c.fit === 'stretch' ? 'disabled' : 'center' } };
      imageRef = [id.fit, 0];
    };
    if (fits && !late) fit();
    if (c.preprocessor) {
      nodes[id.map] = buildPreprocessorNode(c.preprocessor, imageRef, Math.max(p.width, p.height), c);
      imageRef = [id.map, 0];
      if (fits && late) {
        const cut = c.fit === 'pad' && c.trim && c.size && withoutBorder(c.size, p);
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
    } else if (fits && late) fit();
    nodes[id.loader] = loaderNode(c);
    nodes[id.apply]  = apply([id.loader, 0], imageRef, c, [id.apply, 0], [id.apply, 1]);
  });
}

// Standard ControlNets (SD 1.5, SDXL) steer the conditioning. Returns the new refs.
function applyConditioningControls(nodes, p, positive, negative) {
  addControls(nodes, p, c => ({ class_type: 'ControlNetLoader', inputs: { control_net_name: c.model } }), (loaderRef, image, c, out0, out1) => {
    const node = { class_type: 'ControlNetApplyAdvanced', inputs: {
      positive, negative, control_net: loaderRef, image,
      strength: c.strength ?? 0.9, start_percent: 0.0, end_percent: c.endPercent ?? 1.0,
    } };
    positive = out0; negative = out1;
    return node;
  });
  return { positive, negative };
}

// A map that is added to the image's latent has to have exactly its size: pictures are cut to 8
// pixels, and the model rounds that up to 16.
function encodeMap(nodes, p, image, vaeRef, id) {
  const snap = v => Math.ceil(Math.floor(v / 8) / 2) * 16;
  nodes[id.size]   = { class_type: 'ImageScale', inputs: { image, width: snap(p.width), height: snap(p.height), upscale_method: 'lanczos', crop: 'center' } };
  nodes[id.latent] = { class_type: 'VAEEncode', inputs: { pixels: [id.size, 0], vae: vaeRef } };
  return [id.latent, 0];
}

// Model-patch ControlNets (Anima LLLite, Z-Image Fun) change the model. They stack. Anima Control Pose
// (controlLora) is a LoRA plus an apply node from its author, and needs the VAE.
function applyModelPatchControls(nodes, p, modelRef, applyClass, extraInputs = {}, vaeRef = null) {
  const loader = c => (c.controlLora
    ? { class_type: 'LoraLoaderModelOnly', inputs: { model: modelRef, lora_name: c.model, strength_model: 1.0 } }
    : { class_type: 'ModelPatchLoader', inputs: { name: c.model } });
  addControls(nodes, p, loader, (loaderRef, image, c, out0) => {
    if (c.controlLora) {
      const ref = encodeMap(nodes, p, image, vaeRef, ids((p.controls ?? []).indexOf(c)));
      modelRef = out0;
      // The same file holds the LoRA and the network that reads the map. It has no end point.
      return { class_type: 'AnimaControlApply', inputs: { model: loaderRef, control_latent: ref, control_embedder_path: c.model, strength: c.strength ?? 1.0 } };
    }
    const node = { class_type: applyClass, inputs: {
      model: modelRef, model_patch: loaderRef, image, ...extraInputs,
      strength: c.strength ?? 0.9, start_percent: 0.0, end_percent: c.endPercent ?? 1.0,
    } };
    modelRef = out0;
    return node;
  });
  return modelRef;
}

module.exports = { applyConditioningControls, applyModelPatchControls, mapPreviewId, mapNodeId };
