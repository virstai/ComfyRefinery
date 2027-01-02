'use strict';

const sharp   = require('sharp');
const comfyui = require('./comfyui');

// Pad an image buffer to a square by extending the shorter dimension with a black background.
async function padToSquare(buffer) {
  const { width, height } = await sharp(buffer).metadata();
  if (width === height) return buffer;
  const size  = Math.max(width, height);
  const left  = Math.floor((size - width)  / 2);
  const top   = Math.floor((size - height) / 2);
  return sharp(buffer)
    .extend({
      top,
      bottom: size - height - top,
      left,
      right:  size - width - left,
      background: { r: 0, g: 0, b: 0, alpha: 1 },
    })
    .toBuffer();
}

// Uploads a reference picture to ComfyUI. Adapters crop to a square, so they get a padded copy;
// `original` is the picture as it was, for everything else.
async function uploadReference(buffer, name) {
  const padded = await padToSquare(buffer);
  const ref    = await comfyui.uploadImage(padded, name);
  return padded === buffer ? ref : { ...ref, original: await comfyui.uploadImage(buffer, `full_${name}`) };
}

module.exports = { uploadReference };
