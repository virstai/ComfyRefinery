// Wording for which picture a step works from; shared by the workflow editor and run view.
export const SOURCE_LABELS = {
  previous:  "Previous step's result",
  reference: 'Uploaded reference',
  both:      'Both',
};
// tile and structural: sessions from before ControlNets had their own pictures
const MODE_LABELS = { 'init-image': 'img2img', adapter: 'adapter', tile: 'Tile ControlNet', structural: 'Structural ControlNet' };

// "Previous step's result · img2img, denoise 0.5"
export function pictureUsedText({ source, mode, amountLabel, amount }) {
  const name = source === 'both' ? "Previous step's result and uploaded reference" : SOURCE_LABELS[source];
  return `${name} · ${MODE_LABELS[mode] ?? mode}${amountLabel ? `, ${amountLabel.toLowerCase()} ${amount}` : ''}`;
}
