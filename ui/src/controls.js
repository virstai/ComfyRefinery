// ControlNet and adapter choices in a workflow step; same rules as src/lib/controlNets.js.
export const CONTROL_SOURCES = {
  upload:   'Uploaded picture',
  previous: "Previous step's result",
  start:    "This step's start image",
  saved:    'Picture saved in the workflow',
  draft:    'No picture: pose from the prompt',
  off:      'Off for this session',
};

const PREPROCESSOR_LABELS = {
  depth_anything: 'Depth (Depth Anything V2)', depth: 'Depth (MiDaS, older)', softedge: 'Soft edges (HED)', lineart_realistic: 'Line art, realistic', lineart_anime: 'Line art, anime',
  canny: 'Canny edges', scribble: 'Scribble', pose: 'Pose (DWPose)', none: 'Nothing (used as it is)',
};
export const preprocessorLabel = p => PREPROCESSOR_LABELS[p] ?? p;

const PATCH_ARCHS  = ['anima', 'zimage'];
const animaSize    = model => (/2\.?9b/i.test(model?.unetName ?? '') ? '2.9b' : 'base');
const SIZE_LABELS  = { base: 'Anima Base', '2.9b': 'Anima 2.9B' };

// Anima Control Pose: a LoRA that reads a map. Its node has no end point.
export const isControlLora = entry => entry?.folder === 'loras';

// Name in a list, with what tells it apart from files of the same kind.
export const nameWithTag = entry => (entry.tag ? `${entry.label} — ${entry.tag}` : entry.label);
export const byTag = (a, b) => /^recommended/.test(b.tag ?? '') - /^recommended/.test(a.tag ?? '') || /^older/.test(a.tag ?? '') - /^older/.test(b.tag ?? '');

export const fitsArch = (entry, arch, kinds) => (!entry.architecture || entry.architecture === arch)
  && !kinds?.[entry.kind]?.unsupported && (arch === 'anima' && isControlLora(entry) || (entry.folder === 'model_patches') === PATCH_ARCHS.includes(arch));

export function sizeProblem(entry, model) {
  if (entry?.architecture !== 'anima' || !entry.madeFor || entry.madeFor === 'any' || entry.madeFor === animaSize(model)) return null;
  return `Made for ${SIZE_LABELS[entry.madeFor]}: ${isControlLora(entry) ? 'does not work' : 'almost no effect'} on ${SIZE_LABELS[animaSize(model)]}, which this model looks like.`;
}

// The same kind of ControlNet for another model, so changing a step's model keeps its setup.
export function sameKindFor(entry, model, comps) {
  return Object.values(comps.controlNets ?? {}).sort(byTag).find(e => e.filename !== entry?.filename && e.kind && e.kind === entry?.kind
    && fitsArch(e, model?.architecture, comps.kinds) && !sizeProblem(e, model)) ?? null;
}

export const readsPose = entry => entry?.kind === 'pose' || entry?.kind === 'mixed';

const KEEP_NUMBER = v => v !== '' && v != null;

export const controlFromDef = c => ({
  model: c.model ?? '', picture: c.picture ?? 'upload', when: c.when ?? 'always', preprocessor: c.preprocessor ?? '',
  image: c.image ?? null, imageIsMap: !!c.imageIsMap, strength: c.strength ?? '', endPercent: c.endPercent ?? '', fit: c.fit ?? '',
});

export const controlToDef = c => ({
  model: c.model, picture: c.picture,
  ...(c.picture === 'draft' && { when: c.when }),
  ...(c.preprocessor && { preprocessor: c.preprocessor }),
  ...(c.image && { image: c.image, imageIsMap: c.imageIsMap }),
  ...(c.fit && { fit: c.fit }),
  ...(KEEP_NUMBER(c.strength)   && { strength:   Number(c.strength) }),
  ...(KEEP_NUMBER(c.endPercent) && { endPercent: Number(c.endPercent) }),
});

// The box in the prompt bar a ControlNet takes its upload from; same as slotOf in src/lib/controlNets.js.
const PREPROCESSOR_SLOT = { pose: 'pose', depth: 'depth', depth_anything: 'depth' };
export const slotOf = (c, entry, kinds) => kinds[entry?.kind]?.slot ?? PREPROCESSOR_SLOT[c.preprocessor || entry?.preprocessor]
  ?? ((c.preprocessor || entry?.preprocessor || 'none') === 'none' ? 'map' : 'lines');
export const isLineKind = (kind, preprocessor) => !['pose', 'depth', 'tile', 'pose3d', 'regions', 'inpaint'].includes(kind) && !PREPROCESSOR_SLOT[preprocessor];

// What happens to a picture of another shape than the image; same as defaultFit in src/lib/controlNets.js.
export const defaultFit = slot => (['tile', 'map'].includes(slot) ? 'crop' : 'pad');
export const FIT_LABELS = { pad: 'Keep the whole picture', crop: 'Fill the image, cut off the edges', stretch: 'Stretch it to fit' };
