'use strict';

// Which picture a generate step draws from, and how strongly.
// A step after the first has the previous step's result; the user may also have uploaded
// references. `stepDef.pictureSource` picks: 'previous' (default), 'reference', or 'both'
// (adapter only). The first step has nothing before it and uses the references.
// ControlNets choose their own picture, see lib/controlNets.js.

const DENOISE = { label: 'Denoise', first: 0.6, later: 0.5, min: 0.01, max: 1 };

// References meant for a use ('llm' | 'start' | 'adapter' | 'video'). One without
// assignments (API clients, older sessions) counts for all of them.
const refsFor = (refs = [], use) => refs.filter(r => !r.uses || r.uses[use]);
// Uploads come with a square copy for IPAdapter and Redux; everything else wants the picture as it was.
const fullPicture = ref => ref?.original ?? ref;
const ROLE = { 'init-image': 'start', adapter: 'adapter' };
const forMode = (refs, mode) => (ROLE[mode] ? refsFor(refs, ROLE[mode]) : []);

// Image mode of the references alone (first step, or a hand-written second strategy).
const referenceMode = stepDef => stepDef.referenceStrategy?.diffusion?.mode ?? 'txt2img';

function imageMode(stepDef, later, meta) {
  const mode = later ? (stepDef.chainStrategy?.mode ?? 'init-image') : referenceMode(stepDef);
  return mode === 'adapter' && !meta?.capabilities?.adapter ? 'txt2img' : mode;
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
  // may also give references another mode than the chain; those are two separate inputs.
  const refMode = referenceMode(stepDef);
  if (refMode !== 'txt2img' && refMode !== mode) return 'both';
  return options.includes('both') && refMode === 'adapter' ? 'both' : 'previous';
}

// Returns { chained, refs, source, fellBack }: the pictures to draw from in this step.
// 'reference' puts the upload in the previous result's place, so the step's own mode and
// strength apply to it.
function resolvePictures(stepDef, meta, chained, allRefs = []) {
  const ownRefs = forMode(allRefs, referenceMode(stepDef));
  if (!chained) return { chained: null, refs: ownRefs, source: ownRefs.length ? 'reference' : null, fellBack: false };
  const source = pictureSource(stepDef, meta);
  if (source === 'both') return { chained, refs: ownRefs, source: ownRefs.length ? 'both' : 'previous', fellBack: false };
  if (source === 'reference') {
    const mode = imageMode(stepDef, true, meta);
    const refs = forMode(allRefs, mode);
    if (!refs.length) return { chained, refs: [], source: 'previous', fellBack: mode !== 'txt2img' };
    return { chained: refs[0], refs: mode === 'adapter' ? refs.slice(1) : [], source, fellBack: false };
  }
  return { chained, refs: [], source, fellBack: false };
}

// The image sampling starts from (img2img): { image, denoise }, or null.
function startImage(stepDef, meta, chainedRef, allRefs) {
  const { chained, refs } = resolvePictures(stepDef, meta, chainedRef, allRefs);
  if (chained && imageMode(stepDef, true, meta) === 'init-image') {
    return { image: fullPicture(chained), denoise: stepDef.chainStrategy?.denoise ?? stepDef.params?.chainDenoise ?? DENOISE.later }; // back-compat: chainDenoise in params
  }
  if (refs.length && referenceMode(stepDef) === 'init-image') {
    return { image: fullPicture(refs[0]), denoise: stepDef.referenceStrategy.diffusion.denoise ?? null };
  }
  return null;
}

// What the run view shows for a step; null when it draws from no picture.
function pictureView(stepDef, index, meta) {
  if (stepDef.type !== 'generate') return null;
  const later = index > 0;
  const mode  = imageMode(stepDef, later, meta);
  if (mode === 'txt2img') return null;
  const view  = { mode, later };
  if (later) {
    view.source  = pictureSource(stepDef, meta);
    view.options = sourceOptions(mode, meta);
    if (!view.options.includes(view.source)) view.options.push(view.source);
  }
  if (mode === 'init-image') {
    const set = later ? stepDef.chainStrategy?.denoise : stepDef.referenceStrategy?.diffusion?.denoise;
    Object.assign(view, { amount: set ?? (later ? DENOISE.later : DENOISE.first), amountLabel: DENOISE.label, min: DENOISE.min, max: DENOISE.max });
  }
  return view;
}

// What decides a step's size when it does not start from a picture: { value, options, width?, height? }.
// 'fixed' is the size set in the workflow; the others are the step's `sizeFrom`. Null when the
// picture it starts from decides.
function sizeView(stepDef, index, meta) {
  if (stepDef.type !== 'generate' || imageMode(stepDef, index > 0, meta) === 'init-image') return null;
  const { width, height } = stepDef.workflowSize ?? stepDef.params ?? {};
  const fixed = !!(width || height);
  return {
    value: fixed && !stepDef.workflowSize ? 'fixed' : stepDef.sizeFrom ?? 'auto',
    options: [...(fixed ? ['fixed'] : []), 'auto', 'picture', ...(index > 0 ? ['previous'] : []), 'default'],
    ...(fixed ? { width: width || null, height: height || null } : {}),
  };
}

// Checks a choice made in the run view. Returns { source?, amount?, size? }, or throws.
function checkChoice({ source, amount, size } = {}, view, sizes) {
  const out = {};
  if (size != null) {
    if (!sizes?.options.includes(size)) throw new Error(`This step cannot take its size from "${size}"`);
    out.size = size;
  }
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
  const out   = { ...stepDef };
  if (later && choice.source) out.pictureSource = choice.source;
  if (choice.size && choice.size !== 'fixed' && mode !== 'init-image') {
    const { width, height, ...params } = stepDef.params ?? {};
    Object.assign(out, { params, sizeFrom: choice.size, ...(width || height ? { workflowSize: { width, height } } : {}) });
  }
  if (mode === 'init-image' && choice.amount != null) {
    if (later) out.chainStrategy = { mode, ...stepDef.chainStrategy, denoise: choice.amount };
    else out.referenceStrategy = { ...stepDef.referenceStrategy, diffusion: { ...stepDef.referenceStrategy.diffusion, denoise: choice.amount } };
  }
  return out;
}

module.exports = { refsFor, fullPicture, referenceMode, imageMode, pictureSource, resolvePictures, startImage, pictureView, sizeView, applyChoice, checkChoice };
