'use strict';

const sharp   = require('sharp');
const comfyui = require('./comfyui');

// Square copy with the whole picture in it. The sides are filled with a blurred version of the
// picture: an adapter would take plain bars for part of the image.
async function padToSquare(buffer) {
  const { width, height } = await sharp(buffer).metadata();
  if (width === height) return buffer;
  const size = Math.max(width, height);
  const back = await sharp(buffer).resize(64, 64, { fit: 'cover' }).blur(6).toBuffer();
  return sharp(back).resize(size, size, { fit: 'fill' }).composite([{ input: await sharp(buffer).png().toBuffer() }]).png().toBuffer();
}

// Phone photos store their rotation as a note that not every reader follows; apply it for good.
async function upright(buffer) {
  const { orientation } = await sharp(buffer).metadata();
  return orientation > 1 ? sharp(buffer).rotate().toBuffer() : buffer;
}

// Uploads a reference picture to ComfyUI. IPAdapter and Redux crop to a square, so they get a
// square copy; `original` is the picture as it was, for everything else.
async function uploadReference(input, name) {
  const buffer = await upright(input);
  const square = await padToSquare(buffer);
  const ref    = await comfyui.uploadImage(square, name);
  return square === buffer ? ref : { ...ref, original: await comfyui.uploadImage(buffer, `full_${name}`) };
}

module.exports = { uploadReference };
