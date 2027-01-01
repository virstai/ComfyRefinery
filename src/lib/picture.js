'use strict';

// Which picture a generate step works from, and how strongly.
// A step after the first has the previous step's result; the user may also have uploaded
// references. `stepDef.pictureSource` picks: 'previous' (default), 'reference', or 'both'
// (adapter only). The first step has nothing before it and uses the references.

// How each image mode's strength is stored: [chainStrategy key, first-step default, later-step default]
const AMOUNTS = {
  'init-image': { key: 'denoise',      label: 'Denoise',  first: 0.6, later: 0.5, min: 0.01, max: 1 },
  tile:         { key: 'tileStrength', label: 'Strength', first: 0.5, later: 0.5, min: 0,    max: 2 },
  structural:   { key: 'strength',     label: 'Strength', first: 0.9, later: 0.9, min: 0,    max: 2 },
};
const CAPABILITY = { adapter: 'adapter', tile: 'tileControlNet', structural: 'structuralControlNet' };

// Image mode of the references alone (first step, or a hand-written second strategy).
function referenceMode(stepDef) {
  if (stepDef.controlNet?.structural?.enabled) return 'structural';
  if (stepDef.controlNet?.tile?.enabled)       return 'tile';
  return stepDef.referenceStrategy?.diffusion?.mode ?? 'txt2img';
}

function imageMode(stepDef, later, meta) {
  const mode = later ? (stepDef.chainStrategy?.mode ?? 'init-image') : referenceMode(stepDef);
  const cap  = CAPABILITY[mode];
  return cap && !meta?.capabilities?.[cap] ? 'txt2img' : mode;
}

function sourceOptions(mode, meta) {
  return ['previous', 'reference', ...(mode === 'adapter' && !meta?.singleAdapterImage ? ['both'] : [])];
}

// Source of a step after the first.
function pictureSource(stepDef, meta) {
  const mode    = imageMode(stepDef, true, meta);
  const options = sourceOptions(mode, meta);
  if (options.includes(stepDef.pictureSource)) return stepDef.pictureSource;
  // Nothing chosen: adapter steps have always taken both. A workflow written through the API
  // may also give references another mode than the chain; those are two separate inputs,
  // unless both would be the image to start drawing from: then the chain goes first.
  const refMode = referenceMode(stepDef);
  const starts  = m => m === 'init-image' || m === 'tile';
  if (refMode !== 'txt2img' && refMode !== mode && !(starts(mode) && starts(refMode))) return 'both';
  return options.includes('both') && refMode === 'adapter' ? 'both' : 'previous';
}

// Returns { chained, refs, source, fellBack }: the pictures to route for this step.
// 'reference' puts the upload in the previous result's place, so the step's own mode and
// strength apply to it.
function resolvePictures(stepDef, meta, chained, refs = []) {
  if (!chained) return { chained: null, refs, source: refs.length ? 'reference' : null, fellBack: false };
  const source = pictureSource(stepDef, meta);
  if (source === 'both') return { chained, refs, source: refs.length ? 'both' : 'previous', fellBack: false };
  if (source === 'reference') {
    if (!refs.length) return { chained, refs: [], source: 'previous', fellBack: true };
    const more = imageMode(stepDef, true, meta) === 'adapter' ? refs.slice(1) : [];
    return { chained: refs[0], refs: more, source, fellBack: false };
  }
  return { chained, refs: [], source, fellBack: false };
}

// What the run view shows for a step; null when it uses no picture.
function pictureView(stepDef, index, meta) {
  if (stepDef.type !== 'generate') return null;
  const later = index > 0;
  const mode  = imageMode(stepDef, later, meta);
  if (mode === 'txt2img') return null;
  const a     = AMOUNTS[mode];
  const view  = { mode, later };
  if (later) {
    view.source  = pictureSource(stepDef, meta);
    view.options = sourceOptions(mode, meta);
    if (!view.options.includes(view.source)) view.options.push(view.source);
  }
  if (a) {
    const set = later ? stepDef.chainStrategy?.[a.key]
      : mode === 'init-image' ? stepDef.referenceStrategy?.diffusion?.denoise : stepDef.controlNet?.[mode]?.strength;
    Object.assign(view, { amount: set ?? (later ? a.later : a.first), amountLabel: a.label, min: a.min, max: a.max });
  }
  return view;
}

// Checks a choice made in the run view. Returns { source?, amount? }, or throws.
function checkChoice({ source, amount } = {}, view) {
  const out = {};
  if (source != null) {
    if (!view?.options?.includes(source)) throw new Error(`This step cannot use "${source}" as its picture`);
    out.source = source;
  }
  if (amount != null) {
    const n = Number(amount);
    if (!view?.amountLabel) throw new Error('This step has no strength to set');
    if (amount === '' || !(n >= view.min && n <= view.max)) throw new Error(`${view.amountLabel} must be between ${view.min} and ${view.max}`);
    out.amount = n;
  }
  return out;
}

// A session's own choice for a step, laid over the workflow's step.
function applyChoice(stepDef, index, meta, choice) {
  if (!choice || stepDef.type !== 'generate') return stepDef;
  const later = index > 0;
  const mode  = imageMode(stepDef, later, meta);
  const a     = AMOUNTS[mode];
  const out   = { ...stepDef };
  if (later && choice.source) out.pictureSource = choice.source;
  if (a && choice.amount != null) {
    if (later) out.chainStrategy = { mode, ...stepDef.chainStrategy, [a.key]: choice.amount };
    else if (mode === 'init-image') {
      out.referenceStrategy = { ...stepDef.referenceStrategy, diffusion: { ...stepDef.referenceStrategy.diffusion, denoise: choice.amount } };
    } else {
      out.controlNet = { ...stepDef.controlNet, [mode]: { ...stepDef.controlNet[mode], strength: choice.amount } };
    }
  }
  return out;
}

module.exports = { resolvePictures, pictureView, applyChoice, checkChoice };
