// Wording for which picture a step works from; shared by the workflow editor and run view.
export const SOURCE_LABELS = {
  previous:  "Previous step's result",
  reference: 'Uploaded picture',
  both:      'Both',
};
// tile and structural: sessions from before ControlNets had their own pictures
const MODE_LABELS = { 'init-image': 'img2img', adapter: 'adapter', tile: 'Tile ControlNet', structural: 'Structural ControlNet' };

// What decides a step's size, and what decided it for an image.
export const SIZE_LABELS = {
  auto:     'Automatic',
  fixed:    'Fixed width and height',
  picture:  'Shape of the uploaded picture',
  previous: "Shape of the previous step's result",
  default:  "The model's own size",
};
const SIZE_FROM = {
  start: 'from the picture it starts from', fixed: 'set in the workflow', control: 'from the ControlNet picture', picture: 'from the uploaded picture',
  previous: "from the previous step's result", default: "the model's own size",
};
export const sizeUsedText = ({ width, height, from }) => `${width}×${height}, ${SIZE_FROM[from] ?? from}`;

const USE_LABELS = { llm: 'Shown to the LLM', start: 'Started from', adapter: 'Reference adapter' };
const sizeOf = p => (p?.width ? ` · ${p.width}×${p.height}` : '');
export const pictureLine = p => `${USE_LABELS[p.use] ?? p.use}${sizeOf(p)}${p.squared ? ' (square copy, sides filled in)' : ''}`;

// "600×1280, kept whole, 18% of the image is padding"
export function fitText({ picture, fit, cut, empty, stretched }) {
  if (!picture) return '';
  const what = cut ? `${cut}% cut off to fill the image` : empty ? `kept whole, ${empty}% of the image is padding` : stretched ? `stretched by ${stretched}%` : 'same shape as the image';
  return `${picture.width}×${picture.height}, ${what}`;
}

// "Previous step's result · img2img, denoise 0.5"
export function pictureUsedText({ source, mode, amountLabel, amount }) {
  const name = source === 'both' ? "Previous step's result and uploaded picture" : SOURCE_LABELS[source];
  return `${name} · ${MODE_LABELS[mode] ?? mode}${amountLabel ? `, ${amountLabel.toLowerCase()} ${amount}` : ''}`;
}
