'use strict';

// ControlNets and reference adapters as components of their own: what a file is, where it
// fits, and which picture a workflow step gives it. Entries live in config.controlNets and
// config.adapters; a generate step lists the ones it uses in `controls` and `adapter`.

const { detectArchitecture } = require('./loraMeta');
const { imageMode, pictureSource, startImage, fullPicture } = require('./picture');

// What a ControlNet follows. `preprocessor` turns an ordinary picture into the map it reads
// ('none': it only reads maps made elsewhere). `slot` is the picture box it takes its upload
// from: files of the same slot share one picture, so switching between them keeps it.
const KINDS = {
  pose:     { label: 'Pose',               slot: 'pose',    preprocessor: 'pose',          strength: 1.0, end: 1 },
  depth:    { label: 'Depth',              slot: 'depth',   preprocessor: 'depth_anything' },
  lineart:  { label: 'Line art',           slot: 'lines',   preprocessor: 'lineart_anime' },
  scribble: { label: 'Scribble / sketch',  slot: 'lines',   preprocessor: 'scribble' },
  softedge: { label: 'Soft edges',         slot: 'lines',   preprocessor: 'softedge' },
  canny:    { label: 'Canny edges',        slot: 'lines',   preprocessor: 'canny' },
  mixed:    { label: 'Several kinds',      slot: null,      preprocessor: 'lineart_anime' },
  tile:     { label: 'Tile (keep detail)', slot: 'tile',    preprocessor: 'none', strength: 0.5, end: 0.85 },
  pose3d:   { label: '3D pose map',        slot: 'pose3d',  preprocessor: 'none', mapOnly: true, strength: 1.0, end: 1 },
  regions:  { label: 'Region colour map',  slot: 'regions', preprocessor: 'none', mapOnly: true, strength: 1.0, end: 1 },
  inpaint:  { label: 'Inpainting',         slot: 'map',     preprocessor: 'none', unsupported: 'needs a mask, which ComfyRefinery does not provide' },
};
const PREPROCESSOR_SLOT = {
  pose: 'pose', depth: 'depth', depth_anything: 'depth', softedge: 'lines', lineart_realistic: 'lines', lineart_anime: 'lines', canny: 'lines', scribble: 'lines',
};
const LINE_PREPROCESSORS = ['softedge', 'lineart_realistic', 'lineart_anime', 'canny', 'scribble'];
const SLOT_LABELS = { pose: 'Pose', depth: 'Depth', lines: 'Lines', tile: 'Tile', pose3d: '3D pose map', regions: 'Region map', map: 'Control map' };

// ── Files ──────────────────────────────────────────────────────────────────

const KIND_PATTERNS = [
  ['inpaint',  /inpaint/],
  ['tile',     /tile/],
  ['mixed',    /any[-_]?test|union|promax/],
  ['regions',  /region/],
  ['pose3d',   /3d[-_ ]?pose/],
  ['pose',     /pose/],
  ['depth',    /depth/],
  ['lineart',  /line[-_ ]?art/],
  ['scribble', /scribble|sketch/],
  ['softedge', /soft[-_ ]?edge|hed\b/],
  ['canny',    /canny/],
];
const ARCH_PATTERNS = [
  ['anima',  /anima(?!gine)/],
  ['zimage', /z[-_ ]?image/],
  ['sdxl',   /xl|illustrious|noob|pony/],
  ['sd15',   /sd[-_]?v?1\.?5?|control_v11/],
];
const first = (patterns, name) => patterns.find(([, re]) => re.test(name))?.[0] ?? null;
const baseName = f => f.replace(/\.(safetensors|pth|pt|ckpt|bin)$/i, '').split('/').pop();

// Anima 2.9B has 40 blocks, Base has 28: control weights for one do almost nothing on the other.
function animaSize(name, metadata) {
  if (metadata?.anima_blocks) return Number(metadata.anima_blocks) > 28 ? '2.9b' : 'base';
  return /2\.?9b/i.test(name ?? '') ? '2.9b' : 'base';
}

// Anima Control Pose is a LoRA with a small network for the map in the same file, so it lives in
// models/loras/. Told apart from ordinary pose LoRAs by its published names.
const isControlLora = f => /anima[-_ ]?pose[-_ ]?preview|anima[-_ ]?control[-_ ]?pose/i.test(baseName(f));

// A new registry entry from the file name and its metadata.
function describeControlNet(filename, { folder, metadata, architecture } = {}) {
  const name = baseName(filename).toLowerCase();
  const arch = architecture ?? detectArchitecture(metadata) ?? first(ARCH_PATTERNS, name);
  const kind = metadata?.['lllite.cond_in_channels'] === '4' ? 'inpaint' : first(KIND_PATTERNS, name);
  return {
    filename, folder: folder ?? (isControlLora(filename) ? 'loras' : folderFor(arch)),
    label:        isControlLora(filename) ? 'Anima Control Pose' : baseName(filename),
    architecture: arch,
    ...(arch === 'anima' ? { madeFor: animaSize(name, metadata) } : {}),
    kind,
    preprocessor: kind === 'depth' || (kind === 'mixed' && arch === 'zimage') ? depthPreprocessor(name, arch) : KINDS[kind]?.preprocessor ?? null,
    ...(/anima-lllite-lineart-1/.test(name) ? { blackOnWhite: true } : {}),
    ...defaultAmounts(kind, arch),
    autoDetected: true,
  };
}

// A depth ControlNet follows best the kind of map it was trained on. The SD 1.5 set and files
// that say so used MiDaS; newer ones, like Anima's, Depth Anything V2.
const depthPreprocessor = (name, arch) => (/midas/.test(name) || arch === 'sd15' ? 'depth' : 'depth_anything');

const folderFor = arch => (['anima', 'zimage'].includes(arch) ? 'model_patches' : 'controlnet');

function defaultAmounts(kind, arch) {
  const k = KINDS[kind] ?? {};
  return { strength: k.strength ?? 0.9, endPercent: k.end ?? (folderFor(arch) === 'controlnet' ? 0.65 : 1) };
}

// Two or three words that tell files of the same kind apart in the lists.
function controlNetTag({ filename, folder }) {
  if (folder === 'loras')                                    return 'recommended for poses';
  if (/anima-lllite-any-test-like-v2(?!-beta)/i.test(filename)) return 'recommended for outlines';
  if (/anima-lllite-pose-1/i.test(filename))                 return 'older, weak';
  if (/anima-lllite-(depth|lineart|scribble|any-test-like)-1/i.test(filename)) return 'older';
  return null;
}

// Worth knowing about a file, shown next to it.
function controlNetNote(entry) {
  if (entry.folder === 'loras') return 'Copies only the pose, from a photo or a pose skeleton. Still an early version: running, jumping and sitting poses can fail.';
  if (/anima-lllite-(depth|lineart|scribble|pose|any-test-like)-1|anima-lllite-inpainting-v1/i.test(entry.filename)) {
    return (animaSize(entry.filename) === '2.9b' ? 'Based on weights for the older Anima Preview 3, so expect somewhat reduced quality.'
      : 'Made for the older Anima Preview 3. It also works on Anima Base 1.0, with somewhat reduced quality.')
      + (/pose-1/i.test(entry.filename) ? ' The pose version is weak: it nudges the stance rather than fixing it.' : '');
  }
  return null;
}

// Why an entry cannot be used with a model; null when it can.
function misfit(entry, arch, meta) {
  const label = entry.label ?? entry.filename;
  if (!meta?.capabilities?.controlNet) return `ControlNet is not supported on ${meta?.label ?? `"${arch}"`}`;
  if (KINDS[entry.kind]?.unsupported) return `"${label}" ${KINDS[entry.kind].unsupported}`;
  if (entry.architecture && entry.architecture !== arch) return `"${label}" is for another architecture (${entry.architecture}) than this step's model (${arch})`;
  if (entry.folder && entry.folder !== folderFor(arch) && !(arch === 'anima' && isControlLora(entry.filename))) return `"${label}" must be in ComfyUI's models/${folderFor(arch)}/ folder to work with ${meta.label}`;
  return null;
}

function sizeMismatch(entry, model) {
  if (entry.architecture !== 'anima' || !entry.madeFor || entry.madeFor === 'any') return null;
  const size = animaSize(model?.unetName);
  if (size === entry.madeFor) return null;
  const name = s => (s === '2.9b' ? 'Anima 2.9B' : 'Anima Base');
  return `"${entry.label}" is made for ${name(entry.madeFor)} and ${entry.folder === 'loras' ? 'does not work' : 'has almost no effect'} on ${name(size)}, which this model looks like.`;
}

// ── A step's ControlNets ───────────────────────────────────────────────────

// A file that is not in the registry yet is judged by its name, else taken to fit the step's model.
function entryFor(cfg, filename, arch) {
  const known = cfg?.controlNets?.[filename];
  if (known) return known;
  const entry = describeControlNet(filename);
  return entry.architecture ? entry : describeControlNet(filename, { architecture: arch });
}
const preprocessorOf = (control, entry) => control.preprocessor || entry.preprocessor || 'none';
function slotOf(control, entry) {
  return KINDS[entry.kind]?.slot ?? PREPROCESSOR_SLOT[preprocessorOf(control, entry)] ?? 'map';
}
// When the picture has another shape than the image: 'pad' keeps all of it, 'crop' fills the image
// and cuts off the edges, 'stretch' distorts it. Padding is empty, or carries on the edges where
// empty would mean something (black in a depth map is far away).
const FITS       = ['pad', 'crop', 'stretch'];
const defaultFit = slot => (['tile', 'map'].includes(slot) ? 'crop' : 'pad');
const EXTENDED   = ['depth', 'tile'];

// A draft is a pose skeleton, so only weights that read one can use it.
const readsPose = entry => entry.kind === 'pose' || entry.kind === 'mixed';

// The picture for a slot: the one assigned to it, else the first without assignments
// (API clients and older sessions just send a list).
function slotPicture(slot, refs = []) {
  const own = refs.find(r => r.uses?.controls?.[slot]);
  if (own) return { ref: own, isMap: own.uses.controls[slot] === 'map' };
  const open = refs.find(r => !r.uses);
  return open ? { ref: open, isMap: false } : null;
}

// Resolves every ControlNet of a step. `skipped` says why one has no picture; a draft is
// resolved later, once it is rendered. Throws when a ControlNet cannot work on this model.
function planControls(stepDef, { cfg, modelConfig, meta, chained, references }) {
  const arch = modelConfig?.architecture;
  const active = (stepDef.controls ?? []).filter(c => c.picture !== 'off');
  if (active.length && !meta?.capabilities?.controlNet) throw new Error(`ControlNet is not supported on ${meta?.label ?? `"${arch}"`}. Remove it from the workflow step, or use another model.`);
  return active.map(control => {
    if (!control.model) throw new Error('A ControlNet in this step has no file selected. Pick one in the workflow step.');
    const entry   = entryFor(cfg, control.model, arch);
    const problem = misfit(entry, arch, meta);
    if (problem) throw new Error(`${problem}. Change it in the workflow step.`);

    const slot = slotOf(control, entry);
    const plan = {
      entry, slot, source: control.picture ?? 'upload', when: control.when ?? 'always', image: null, isMap: false, skipped: null,
      warning:    sizeMismatch(entry, modelConfig),
      strength:   control.strength   ?? entry.strength   ?? defaultAmounts(entry.kind, arch).strength,
      endPercent: control.endPercent ?? entry.endPercent ?? defaultAmounts(entry.kind, arch).endPercent,
    };
    if (plan.source === 'draft') {
      if (!readsPose(entry)) throw new Error(`"${entry.label}" cannot use a pose draft. Choose another picture for it in the workflow step.`);
      plan.isMap = true;
      if (plan.when === 'auto' && cfg?.promptRefinement === false) plan.skipped = 'the LLM decides about this pose, but Prompt refinement is off in Settings';
    } else if (plan.source === 'previous') {
      plan.image = fullPicture(chained) ?? null;
      if (!plan.image) plan.skipped = 'there is no earlier step to take a picture from';
    } else if (plan.source === 'start') {
      plan.image = startImage(stepDef, meta, chained, references)?.image ?? null;
      if (!plan.image) plan.skipped = 'this step has no start image';
    } else if (plan.source === 'saved') {
      plan.image = control.image ?? null;
      plan.isMap = !!control.imageIsMap;
      if (!plan.image) plan.skipped = 'no picture is saved for it in the workflow';
    } else {
      const found = slotPicture(slot, references);
      plan.image = found ? fullPicture(found.ref) : null;
      plan.isMap = !!found?.isMap;
      if (!found) plan.skipped = `no ${SLOT_LABELS[slot].toLowerCase()} picture was added`;
    }
    const preprocessor = plan.isMap ? 'none' : preprocessorOf(control, entry);
    plan.preprocessor = preprocessor === 'none' ? null : preprocessor;
    plan.fit          = FITS.includes(control.fit) ? control.fit : defaultFit(slot);
    plan.extend       = EXTENDED.includes(slot);
    plan.invert       = !!entry.blackOnWhite && LINE_PREPROCESSORS.includes(plan.preprocessor);
    return plan;
  });
}

// What the run view offers per ControlNet of a step.
function controlsView(stepDef, index, cfg) {
  if (stepDef.type !== 'generate') return [];
  const arch = cfg.models?.[stepDef.modelId]?.architecture;
  return (stepDef.controls ?? []).map((c, i) => {
    if (!c.model) return null;
    const entry   = entryFor(cfg, c.model, arch);
    const source  = c.picture ?? 'upload';
    const options = [
      'upload', ...(index > 0 ? ['previous'] : []), ...(c.image ? ['saved'] : []),
      ...(readsPose(entry) ? ['draft'] : []), ...(source === 'start' ? ['start'] : []), 'off',
    ];
    if (!options.includes(source)) options.unshift(source);
    return { index: i, label: entry.label, slot: slotOf(c, entry), slotLabel: SLOT_LABELS[slotOf(c, entry)], source, options,
      fit: c.fit ?? defaultFit(slotOf(c, entry)), fits: FITS,
      strength: c.strength ?? entry.strength ?? 0.9 };
  }).filter(Boolean);
}

// Checks a change made in the run view to one ControlNet. Returns { source?, strength?, fit? }, or throws.
function checkControlChoice({ source, strength, fit } = {}, view) {
  if (!view) throw new Error('This step has no such ControlNet');
  const out = {};
  if (source != null) {
    if (!view.options.includes(source)) throw new Error(`This ControlNet cannot use "${source}" as its picture`);
    out.source = source;
  }
  if (strength != null) {
    if (strength === '' || !(Number(strength) >= 0 && Number(strength) <= 2)) throw new Error('Strength must be between 0 and 2');
    out.strength = Number(strength);
  }
  if (fit != null) {
    if (!FITS.includes(fit)) throw new Error(`"fit" must be one of ${FITS.join(', ')}`);
    out.fit = fit;
  }
  return out;
}

function applyControlChoices(stepDef, choices) {
  if (!choices || !stepDef.controls) return stepDef;
  return { ...stepDef, controls: stepDef.controls.map((c, i) => {
    const o = choices[i];
    return o ? { ...c, ...(o.source ? { picture: o.source, when: 'always' } : {}), ...(o.strength != null ? { strength: o.strength } : {}), ...(o.fit ? { fit: o.fit } : {}) } : c;
  }) };
}

// ── What uploaded pictures can be used for ─────────────────────────────────

const USES = ['llm', 'start', 'adapter', 'video'];

// Every use a picture can have in a workflow: { use, label, available, steps, ... }.
// `steps` are the (1-based) steps that take uploads for it as the workflow is set up.
function workflowInputs(workflow, cfg, archMeta) {
  const steps = (workflow?.steps ?? []).map((def, i) => {
    const model = cfg.models?.[def.modelId];
    return { def, i, n: i + 1, model, meta: archMeta[model?.architecture] };
  });
  const gen = steps.filter(s => s.def.type === 'generate');
  const withMode = mode => gen.filter(s => imageMode(s.def, s.i > 0, s.meta) === mode);
  const takesUploads = s => s.i === 0 || pictureSource(s.def, s.meta) !== 'previous';
  const nums = list => list.map(s => s.n);

  const llmOn    = cfg.llmExtras !== false && cfg.promptRefinement !== false;
  const adapters = withMode('adapter');
  const starts   = withMode('init-image');
  const out = [
    { use: 'llm', label: 'LLM guidance', available: llmOn && gen.length > 0, on: gen.some(s => s.def.referenceStrategy?.visionNotes !== false), steps: nums(gen),
      why: llmOn ? null : 'Prompt refinement or LLM extras are off in Settings' },
    { use: 'adapter', label: 'Reference adapter', available: adapters.length > 0, steps: nums(adapters.filter(takesUploads)),
      weight: adapters.some(s => s.meta?.adapterFile?.weight), why: 'No step of this workflow uses an adapter' },
    { use: 'start', label: 'Start image (img2img)', available: starts.length > 0, steps: nums(starts.filter(takesUploads)),
      why: 'No step of this workflow starts from an image' },
  ];
  // A video step takes uploads only when no step before it makes the image.
  if (steps[0]?.def.type === 'video') out.push({ use: 'video', label: 'Video input', available: true, steps: [1] });

  const slots = new Map();
  for (const s of gen) {
    for (const c of s.def.controls ?? []) {
      if (!c.model) continue;
      const entry = entryFor(cfg, c.model, s.model?.architecture);
      const slot  = slotOf(c, entry);
      const row   = slots.get(slot) ?? { use: 'control', slot, label: SLOT_LABELS[slot], available: true, needed: false, mapOnly: true, steps: [], names: [] };
      const mapOnly = preprocessorOf(c, entry) === 'none' && entry.kind !== 'tile';
      row.mapOnly &&= mapOnly;
      row.needed  ||= (c.picture ?? 'upload') === 'upload';
      if (!row.steps.includes(s.n)) row.steps.push(s.n);
      if (!row.names.includes(entry.label)) row.names.push(entry.label);
      slots.set(slot, row);
    }
  }
  return [...out, ...slots.values()];
}

// Keeps the known fields of uploaded references; throws on anything malformed.
function cleanReferences(list) {
  if (!Array.isArray(list) || !list.every(r => typeof r?.filename === 'string')) {
    throw new Error('references must be a list of { filename, subfolder, type }');
  }
  const file = r => ({ filename: r.filename, subfolder: r.subfolder ?? '', type: r.type ?? 'input' });
  return list.map(r => {
    const out = file(r);
    if (typeof r.original?.filename === 'string') out.original = file(r.original);
    if (r.uses && typeof r.uses === 'object') {
      const controls = Object.entries(r.uses.controls ?? {}).filter(([slot, as]) => SLOT_LABELS[slot] && ['photo', 'map'].includes(as));
      out.uses = { ...Object.fromEntries(USES.map(u => [u, !!r.uses[u]])), controls: Object.fromEntries(controls) };
    }
    if (r.weight != null && r.weight !== '') {
      if (!(Number(r.weight) >= 0 && Number(r.weight) <= 2)) throw new Error('A reference weight must be between 0 and 2');
      out.weight = Number(r.weight);
    }
    if (typeof r.note === 'string' && r.note.trim()) out.note = r.note.trim().slice(0, 500);
    return out;
  });
}

// ── Adapters ───────────────────────────────────────────────────────────────

function describeAdapter(filename, { folder, metadata, architecture, clipVisionModels = [] } = {}) {
  const name = baseName(filename).toLowerCase();
  const arch = architecture ?? (folder === 'style_models' || /redux/.test(name) ? 'flux'
    : detectArchitecture(metadata) ?? first(ARCH_PATTERNS, name) ?? (/character_reference/.test(name) ? 'anima' : null));
  return {
    filename, folder: folder ?? (arch === 'flux' ? 'style_models' : 'ipadapter'), label: baseName(filename), architecture: arch,
    ...(arch === 'flux' ? { clipVisionModel: clipVisionModels.find(f => /sigclip/i.test(f)) ?? null } : {}),
    weight: null, autoDetected: true,
  };
}

// Model fields for the adapter a step uses: the picked file, else the first one for this
// architecture, else {}.
function adapterFields(stepDef, cfg, arch) {
  const file = stepDef.adapter?.model || Object.values(cfg?.adapters ?? {}).find(a => a.architecture === arch)?.filename;
  if (!file) return {};
  const entry  = cfg?.adapters?.[file];
  const weight = stepDef.adapter?.weight ?? entry?.weight;
  return { adapterModel: file, ...(entry?.clipVisionModel ? { clipVisionModel: entry.clipVisionModel } : {}), ...(weight != null ? { adapterWeight: weight } : {}) };
}

module.exports = {
  KINDS, SLOT_LABELS, folderFor, isControlLora, describeControlNet, describeAdapter, controlNetNote, controlNetTag, entryFor, slotOf, preprocessorOf, defaultAmounts,
  planControls, controlsView, checkControlChoice, applyControlChoices, workflowInputs, cleanReferences, adapterFields,
};
