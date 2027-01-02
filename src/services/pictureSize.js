'use strict';

// Sizes of the pictures a generate step works from. References come in any size and shape, so:
// - img2img keeps the picture's shape; an upload is scaled to the step's size in pixels
// - otherwise, with width or height left blank, the image takes the shape of the first
//   ControlNet picture, so nothing has to be cropped or padded, else that of the step before.
//   `sizeFrom` on the step picks another: 'picture' | 'previous' | 'default' (the model's own)
// - with both set, each ControlNet map is fitted (lib/controlNets.js `fit`)

const sharp = require('sharp');
const { imageSize, fitToBudget, roundToMultiple } = require('../lib/imageSize');

const MULTIPLE  = 16;
const MAX_RATIO = 2.4; // models fall apart on longer shapes

async function fetchPicture(ref, cfg) {
  try {
    const r = await fetch(`${cfg.comfyuiUrl}/view?filename=${encodeURIComponent(ref.filename)}&subfolder=${encodeURIComponent(ref.subfolder ?? '')}&type=${encodeURIComponent(ref.type ?? 'input')}`);
    if (!r.ok) return null;
    const buffer = Buffer.from(await r.arrayBuffer());
    const size   = imageSize(buffer);
    return size?.width && size?.height ? { buffer, ...size } : null;
  } catch { return null; } // sizes then stay as the step has them
}

// Same number of pixels as the step, in the shape of the picture.
function shapeOf({ width, height }, budget) {
  const ratio = Math.min(MAX_RATIO, Math.max(1 / MAX_RATIO, width / height));
  return fitToBudget(ratio * 1000, 1000, budget.width, budget.height, MULTIPLE, 0);
}

// Line drawings are often black on white: padding has to match or its edge becomes a line.
async function edgeIsLight(buffer) {
  try {
    const { data, info } = await sharp(buffer).removeAlpha().greyscale().resize(64, 64, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
    let sum = 0, n = 0;
    for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
      if (x && y && x < info.width - 1 && y < info.height - 1) continue;
      sum += data[y * info.width + x]; n++;
    }
    return sum / n > 127;
  } catch { return false; }
}

// A picture that already has about the right number of pixels keeps its exact size.
function sizeLike(pic, budget) {
  const share = pic.width * pic.height / (budget.width * budget.height);
  const ratio = pic.width / pic.height;
  const asIs = pic.width % MULTIPLE === 0 && pic.height % MULTIPLE === 0 && Math.abs(share - 1) < 0.1 && ratio <= MAX_RATIO && ratio >= 1 / MAX_RATIO;
  return asIs ? { width: pic.width, height: pic.height } : shapeOf(pic, budget);
}

// A lookup that reads each picture once: (ref) → { buffer, width, height } | null.
function pictureReader(cfg) {
  const known = new Map();
  return ref => {
    const key = `${ref.type}/${ref.subfolder}/${ref.filename}`;
    if (!known.has(key)) known.set(key, fetchPicture(ref, cfg));
    return known.get(key);
  };
}

// Returns what to change in the params: { width, height, initSize?, sizeKnown?, sizeFrom }, where
// sizeFrom says what decided it: 'start' | 'fixed' | 'control' | 'picture' | 'previous' | 'default'.
// Also notes on each control the size of its picture and the colour its padding needs (`size`, `padWhite`).
// `own` holds the sizes set on the step itself, which win; `follow` is the step's sizeFrom.
async function planSizes({ params, own = {}, follow = 'auto', controls = [], start, startIsUpload, previous, upload, look }) {
  const used = controls.filter(c => c.image);
  for (const c of used) {
    const pic = await look(c.image);
    if (!pic) continue;
    c.size = { width: pic.width, height: pic.height };
    if (c.fit === 'pad' && c.slot === 'lines' && c.isMap) c.padWhite = await edgeIsLight(pic.buffer);
  }

  if (start) {
    const pic = await look(start.image);
    if (!pic) return { sizeFrom: 'start' };
    if (!startIsUpload) return { width: pic.width, height: pic.height, sizeKnown: true, sizeFrom: 'start' }; // the chain keeps its size
    const size = shapeOf(pic, params);
    return { ...size, initSize: size, sizeKnown: true, sizeFrom: 'start' };
  }

  if (own.width && own.height) return { sizeFrom: 'fixed' };
  const control = used[0] && { ref: used[0].image, from: used[0].source === 'previous' ? 'previous' : 'control' };
  const before  = previous && { ref: previous, from: 'previous' };
  const model = {
    auto:     control || before,
    picture:  control?.from === 'control' ? control : upload && { ref: upload, from: 'picture' },
    previous: before,
  }[follow];
  const pic = model && await look(model.ref);
  if (!pic) return { sizeFrom: own.width || own.height ? 'fixed' : 'default' };
  const size = sizeLike(pic, params);
  if (own.width)  return { height: roundToMultiple(own.width  * size.height / size.width, MULTIPLE), sizeFrom: model.from };
  if (own.height) return { width:  roundToMultiple(own.height * size.width / size.height, MULTIPLE), sizeFrom: model.from };
  return { ...size, sizeFrom: model.from };
}

// What fitting a picture to the image does to it, in percent: { cut } of the picture, { empty } of
// the image, or { stretched }. Empty when both have the same shape.
function fitEffect({ width, height }, fit, image) {
  const sx = image.width / width, sy = image.height / height;
  const off = Math.round((1 - Math.min(sx, sy) / Math.max(sx, sy)) * 100);
  return off < 2 ? {} : { [{ pad: 'empty', crop: 'cut', stretch: 'stretched' }[fit]]: off };
}

// Scales the start image of a finished graph to `size`.
function scaleStartImage(graph, { width, height }) {
  for (const [id, n] of Object.entries(graph)) {
    if (n.class_type !== 'VAEEncode') continue;
    const from = n.inputs.pixels;
    if (graph[from?.[0]]?.class_type !== 'LoadImage') continue;
    const scale = `${id}_size`;
    graph[scale] = { class_type: 'ImageScale', inputs: { image: from, width, height, upscale_method: 'lanczos', crop: 'center' } };
    n.inputs.pixels = [scale, 0];
  }
  return graph;
}

module.exports = { planSizes, pictureReader, fitEffect, scaleStartImage, shapeOf };
