'use strict';

// Sizes of the pictures a generate step works from. References come in any size and shape, so:
// - img2img keeps the picture's shape; an upload is scaled to the step's size in pixels
// - otherwise, with width or height left blank, the image takes the shape of the first
//   ControlNet picture, so nothing has to be cropped or padded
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

// Returns what to change in the params: { width, height, initSize?, sizeKnown? }. Also
// sets on line controls what their padding needs (`padWhite`, `size`). `own` holds the sizes set on the step itself.
async function planSizes({ params, own = {}, controls = [], start, startIsUpload, cfg }) {
  const used = controls.filter(c => c.image);
  const info = new Map();
  const look = async ref => {
    const key = `${ref.type}/${ref.subfolder}/${ref.filename}`;
    if (!info.has(key)) info.set(key, await fetchPicture(ref, cfg));
    return info.get(key);
  };

  for (const c of used) {
    if (c.fit !== 'pad' || c.slot !== 'lines') continue;
    const pic = await look(c.image);
    if (!pic) continue;
    if (c.isMap) c.padWhite = await edgeIsLight(pic.buffer);
    else c.size = { width: pic.width, height: pic.height };
  }

  if (start) {
    const pic = await look(start.image);
    if (!pic) return {};
    if (!startIsUpload) return { width: pic.width, height: pic.height, sizeKnown: true }; // the chain keeps its size
    const size = shapeOf(pic, params);
    return { ...size, initSize: size, sizeKnown: true };
  }

  if (!used.length || (own.width && own.height)) return {};
  const pic = await look(used[0].image);
  if (!pic) return {};
  const size = shapeOf(pic, params);
  if (own.width)  return { height: roundToMultiple(own.width  * size.height / size.width, MULTIPLE) };
  if (own.height) return { width:  roundToMultiple(own.height * size.width / size.height, MULTIPLE) };
  return size;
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

module.exports = { planSizes, scaleStartImage, shapeOf };
