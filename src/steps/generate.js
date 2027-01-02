'use strict';

const skills = require('../services/skills');
const agent  = require('../services/agent');
const { buildWorkflow: buildArchWorkflow, getDefaults, archMeta } = require('../workflows');
const { parsePromptResponse, REVIEW_FORMAT } = require('../lib/parsers');
const { fullPicture, resolvePictures, startImage, pictureView, imageMode } = require('../lib/picture');
const { planControls, adapterFields } = require('../lib/controlNets');
const { mapPreviewId, mapNodeId } = require('../workflows/lib/controls');
const { LOCAL_PREAMBLE } = require('../services/skillRefresher');
const png = require('../lib/png');
const { planSizes, pictureReader, fitEffect, scaleStartImage } = require('../services/pictureSize');
const pose = require('../services/pose');
const comfyui = require('../services/comfyui');
const { catalogForArch, alwaysOnSection, addLoraTool, requestPoseTool, mergeLoras } = require('../lib/loraTools');

function label(stepDef, cfg) {
  return cfg?.models?.[stepDef.modelId]?.label ?? stepDef.modelId ?? 'Generate';
}

function buildNotesSummary(notes) {
  const enabled = (notes ?? []).filter(n => n.enabled);
  const parts   = [];
  const enforced = enabled.filter(n => n.type === 'enforce');
  if (enforced.length) {
    parts.push(`Active style enforcements (MUST apply to every prompt):\n${enforced.map(n => `- ${n.text}`).join('\n')}`);
  }
  const blacklistWords = enabled.filter(n => n.type === 'blacklist').flatMap(n => n.words ?? []);
  if (blacklistWords.length) {
    parts.push(`Words to avoid in all prompts (blacklisted): ${blacklistWords.join(', ')}`);
  }
  return parts.length ? parts.join('\n\n') : null;
}

function combineContext(skillSummary, notesSummary) {
  return [skillSummary, notesSummary].filter(Boolean).join('\n\n') || null;
}

function buildInitialMessages(userPrompt, architecture, archDefaults, context) {
  return [
    {
      role: 'system',
      content:
        `${LOCAL_PREAMBLE}\n\n` +
        `You are an expert at writing image generation prompts for ${architecture.toUpperCase()} models in ComfyUI. ` +
        `Convert the user description into the most effective prompt for this model. ` +
        `Output only the prompt text — no preamble, no explanation, no labels.` +
        (context ? `\n\n${context}` : ''),
    },
    { role: 'user', content: `Description: ${userPrompt}\n\nDefault resolution: ${archDefaults.width}x${archDefaults.height}` },
  ];
}

function buildRefinementMessages(userPrompt, iterations, architecture, context) {
  const history = iterations.map((it, i) => {
    // The user may have edited the description since; old verdicts judged the old one.
    const then = it.request && it.request !== userPrompt ? `  Description at the time: ${it.request}\n` : '';
    let entry = `Iteration ${i + 1}:\n${then}  Prompt: ${it.prompt}\n  Verdict: ${it.verdict}\n  Diagnosis: ${it.diagnosis}`;
    if (it.loras?.length) entry += `\n  LoRAs used: ${it.loras.map(l => `${l.name}@${l.weight}`).join(', ')}`;
    if (it.poseUsed)      entry += `\n  Pose guide: used`;
    if (it.humanFeedback) entry += `\n  Human feedback: ${it.humanFeedback}`;
    return entry;
  }).join('\n\n');

  const last = iterations[iterations.length - 1];

  return [
    {
      role: 'system',
      content:
        `${LOCAL_PREAMBLE}\n\n` +
        `You are an expert at writing image generation prompts for ${architecture.toUpperCase()} models in ComfyUI. ` +
        `Previous attempts have not fully satisfied the description. Analyse what went wrong and produce an improved prompt. ` +
        `Output only the prompt text — no preamble, no explanation, no labels.` +
        (context ? `\n\n${context}` : ''),
    },
    {
      role: 'user',
      content:
        `${iterations.some(it => it.request && it.request !== userPrompt) ? 'New description (the user changed it; follow this one)' : 'Original description'}: ${userPrompt}\n\n` +
        `Attempt history:\n${history}\n\n` +
        `Last diagnosis: ${last.diagnosis}\n\n` +
        `Write an improved prompt:`,
    },
  ];
}

function buildReviewMessages(userPrompt, prompt, architecture, previousIterations, imageBase64, modelContext) {
  const iterContext = previousIterations.length > 0
    ? `\n\nPrevious attempts failed. This is attempt ${previousIterations.length + 1}.`
    : '';

  const skillNote = modelContext
    ? `\n\nActive prompt constraints applied during generation (judge the image with these in mind — do not penalise for intentional style adaptations):\n${modelContext}`
    : '';

  return [
    {
      role: 'system',
      content:
        `${LOCAL_PREAMBLE}\n\n` +
        `You are reviewing a generated image for a ${architecture.toUpperCase()} model in ComfyUI. ` +
        `Look at the attached image and assess whether it satisfies the original description. ` +
        `If rejecting, diagnose specifically what is wrong: content issues, missing elements, or wrong style.${iterContext}${skillNote}\n\n` +
        REVIEW_FORMAT,
    },
    {
      role: 'user',
      content: `Description: ${userPrompt}\nPrompt: ${prompt}\n\nReview the generated image:`,
      images: [imageBase64],
    },
  ];
}

// Uploaded pictures the LLM should see: the picture itself says so. One without assignments
// (API clients) is shown unless the step has `visionNotes: false`.
const showsUnassigned = stepDef => stepDef.referenceStrategy?.visionNotes !== false;
const guidanceRefs = (stepDef, ctx) => (ctx.references ?? []).filter(r => (r.uses ? r.uses.llm : showsUnassigned(stepDef)));

const llmSeesPictures = cfg => cfg.llmExtras !== false && cfg.promptRefinement !== false;

// What the user wants taken from each picture, as text next to the images.
function guidanceText(refs, offset) {
  const notes = refs.map((r, i) => r.note && `- Image ${offset + i + 1}: ${r.note}`).filter(Boolean);
  return 'Reference images for composition guidance:' + (notes.length ? `\nWhat to take from them:\n${notes.join('\n')}` : '');
}

// Fits the step's size to the pictures it works from, and the other way round.
async function applySizes(params, stepDef, controls, ctx) {
  const start = startImage(stepDef, archMeta[ctx.modelConfig.architecture], ctx.chainedInputRef, ctx.references);
  Object.assign(params, await planSizes({
    params, own: stepDef.params, follow: stepDef.sizeFrom, controls, start, look: reader(ctx),
    startIsUpload: !!start && start.image !== fullPicture(ctx.chainedInputRef),
    previous: fullPicture(ctx.chainedInputRef), upload: fullPicture(ctx.references?.[0]),
  }));
  const warnings = [];
  for (const c of controls) {
    if (!c.size) continue;
    c.effect = fitEffect(c.size, c.fit, params);
    if (c.effect.cut >= NOTABLE_CUT) {
      warnings.push(`${c.effect.cut}% of the picture for ControlNet "${c.entry.label}" was cut off to fill ${params.width}×${params.height}. Choose "Keep the whole picture", or let the image take the shape of the picture.`);
    } else if (c.extend && c.effect.empty >= NOTABLE_PADDING) {
      warnings.push(`The picture for ControlNet "${c.entry.label}" covers only ${100 - c.effect.empty}% of ${params.width}×${params.height}. The rest carries on its edges, which can show up as pillars or stripes. Set the image size to "Automatic" to avoid it.`);
    }
  }
  return warnings;
}
const NOTABLE_CUT = 15, NOTABLE_PADDING = 35; // percent
const reader = ctx => (ctx.readPicture ??= pictureReader(ctx.cfg));

// Run the LLM to build/refine the prompt; return resolved generation params.
async function prepare(stepDef, ctx, previousIterations, onToken) {
  const { userPrompt, modelConfig, skillId, cfg } = ctx;
  const { architecture } = modelConfig;
  const archDefaults = getDefaults(architecture, modelConfig);
  const skillSummary = skills.getSummary(skillId, modelConfig.architecture, { learned: cfg?.skillRefinement !== false });
  const notesSummary = buildNotesSummary(modelConfig.notes);
  const modelContext = combineContext(skillSummary, notesSummary);

  const messages = previousIterations.length === 0
    ? buildInitialMessages(userPrompt, architecture, archDefaults, modelContext)
    : buildRefinementMessages(userPrompt, previousIterations, architecture, modelContext);

  // Vision notes: inject reference images as base64 so the LLM can use them as
  // compositional guidance when building the prompt.
  // ctx.imageContext — already-decoded base64 strings (e.g. from A1111 init_images), used directly.
  // ctx.references  — ComfyUI input refs that must be fetched from ComfyUI first.
  // Both sources are combined; either can be empty.
  const refs   = llmSeesPictures(cfg) ? guidanceRefs(stepDef, ctx) : [];
  const direct = (showsUnassigned(stepDef) && ctx.imageContext) || [];
  if (llmSeesPictures(cfg) && (refs.length > 0 || direct.length > 0)) {
    const fetched = await Promise.all(refs.map(fullPicture).map(async ref => {
      const url = `${cfg.comfyuiUrl}/view?filename=${encodeURIComponent(ref.filename)}&subfolder=${encodeURIComponent(ref.subfolder ?? '')}&type=${encodeURIComponent(ref.type ?? 'input')}`;
      const r = await fetch(url);
      if (!r.ok) throw new Error(`Failed to fetch reference image: ${r.status}`);
      return Buffer.from(await r.arrayBuffer()).toString('base64');
    }));
    messages.splice(1, 0, { role: 'user', content: guidanceText(refs, direct.length), images: [...direct, ...fetched] });
  }

  // ── Agent tools, assembled from the step's settings ─────────────────
  // Each tool carries its own system-prompt guidance, so the prompt only
  // mentions capabilities this step actually enables.
  const registry = cfg.loras ?? {};
  const alwaysOn = stepDef.loras ?? [];
  const caps     = archMeta[architecture]?.capabilities ?? {};
  const catalog  = (cfg.llmExtras !== false && stepDef.llmLoras && caps.lora)
    ? catalogForArch(registry, architecture, alwaysOn.map(l => l.name))
    : [];

  const llmChosen = [];
  const poseState = { wantsPose: false, description: null };
  const warnings  = [];
  if (resolvePictures(stepDef, archMeta[architecture], ctx.chainedInputRef, ctx.references).fellBack) {
    warnings.push('This step is set to use an uploaded picture, but there is none for it. It used the previous step\'s result.');
  }
  const meta      = archMeta[architecture];
  const extraArgs = adapterFields(stepDef, cfg, architecture);
  if (meta?.adapterFile && !extraArgs.adapterModel && imageMode(stepDef, !!ctx.chainedInputRef, meta) === 'adapter') {
    warnings.push('This step uses a reference adapter, but no adapter file is picked, so the picture was not used. Pick one in the workflow step.');
  }
  // Fails here, before any LLM or GPU work, when a ControlNet does not fit the model.
  const controls = planControls(stepDef, { cfg, modelConfig, meta, chained: ctx.chainedInputRef, references: ctx.references });
  for (const c of controls) {
    if (c.skipped) warnings.push(`ControlNet "${c.entry.label}" was skipped: ${c.skipped}.`);
    else if (c.warning) warnings.push(c.warning);
  }
  const tools     = [];
  const drafts    = controls.filter(c => c.source === 'draft');
  const poseMode  = !drafts.length ? 'off' : drafts.some(c => c.when === 'always') ? 'always' : 'auto';
  if (catalog.length) tools.push(addLoraTool(catalog, llmChosen, warnings));
  // Offered in 'always' mode too: the agent supplies the pose description
  // even though the pose itself runs unconditionally.
  if (poseMode !== 'off') tools.push(requestPoseTool(poseState));

  // Prompt refinement disabled: pass the user prompt as-is, no LLM call.
  if (cfg.promptRefinement === false) {
    const params = { ...archDefaults, ...modelConfig, ...extraArgs, ...(stepDef.params ?? {}), positivePrompt: userPrompt };
    warnings.push(...await applySizes(params, stepDef, controls, ctx));
    return {
      prompt: userPrompt,
      params,
      controls,
      loras:           mergeLoras(alwaysOn, []),
      wantsPose:       poseMode === 'always',
      poseDescription: userPrompt,
      warnings,
    };
  }

  const alwaysOnText = alwaysOnSection(alwaysOn, registry);
  if (alwaysOnText) messages[0].content += `\n\n${alwaysOnText}`;

  const result = await agent.run(cfg, messages, tools, { onToken, signal: ctx.signal });
  warnings.push(...result.warnings);

  let prompt = parsePromptResponse(result.text);
  if (!prompt) {
    prompt = userPrompt;
    warnings.push('The LLM returned no prompt, so your own text was used.');
  }
  const loras  = mergeLoras(alwaysOn, llmChosen);
  const wantsPose = poseMode === 'always' || poseState.wantsPose;
  // Fall back to the raw user description (never the styled prompt — style
  // and crop terms are what break pose detection in the draft).
  const poseDescription = poseState.description ?? ctx.userPrompt;

  const params = {
    ...archDefaults,
    ...modelConfig,
    ...extraArgs,
    ...(stepDef.params ?? {}),
    positivePrompt: prompt,
  };
  warnings.push(...await applySizes(params, stepDef, controls, ctx));

  return { prompt, params, controls, loras, wantsPose, poseDescription, warnings };
}

// Optional pre-pass between prepare() and the main generation: the pose draft.
// When a pose is wanted (a ControlNet whose draft runs always, or the LLM asked for one) and
// cannot be produced, this THROWS — a workflow that asked for pose control must
// not silently generate without it.
// hooks.onStart fires once the pose run actually begins (drives the 'posing'
// phase event); hooks.onProgress forwards ComfyUI sampling progress.
async function prePass(stepDef, prepResult, ctx, hooks = {}) {
  const drafts = (prepResult.controls ?? []).filter(c => c.source === 'draft' && (c.when === 'always' || prepResult.wantsPose));
  if (!drafts.length) { await findPeople(stepDef, prepResult, ctx); return null; }

  hooks.onStart?.();
  // The draft is rendered with the step's own generation model — it's already
  // loaded, and any model works since the output is only ever skeletonized.
  const { ref, imageUrl } = await pose.generatePose({
    cfg:    ctx.cfg,
    poseModelConfig: ctx.modelConfig,
    poseDescription: prepResult.poseDescription,
    width:  prepResult.params.width,
    height: prepResult.params.height,
    seed:   prepResult.params.seed,
    onProgress: hooks.onProgress,
    signal: ctx.signal,
  });
  for (const c of drafts) c.image = ref;
  prepResult.poseImageUrl = imageUrl;
  await findPeople(stepDef, prepResult, ctx);
  return { poseImageUrl: imageUrl };
}

// A picture without a person still gives a few stray points, so a pose needs about half a body.
const MIN_BODY_POINTS = 9; // of 18
const bodyPoints = people => Math.max(0, ...(people ?? []).map(p => (p.pose_keypoints_2d ?? []).filter((v, i) => i % 3 === 2 && v > 0).length));

// The person finder, made for photos, can miss a drawn figure that is plain to see. Poses are
// therefore read before the image is made, and read again from the whole picture when nobody was
// found. ComfyUI keeps the result, so the image run does not read them twice.
async function findPeople(stepDef, prepResult, ctx) {
  const tried = (ctx.poseReads ??= new Map()); // picture → read from the whole picture?
  const photos = activeControls(prepResult).map((c, n) => ({ c, n })).filter(({ c }) => c.preprocessor === 'pose');
  const read = async list => {
    const graph = buildComfyWorkflow(stepDef, prepResult, ctx);
    const part  = {};
    const take  = id => {
      if (part[id] || !graph[id]) return;
      part[id] = graph[id];
      for (const v of Object.values(graph[id].inputs)) if (Array.isArray(v)) take(v[0]);
    };
    list.forEach(({ n }) => take(mapPreviewId(n)));
    return (await comfyui.generate(part, () => {}, null, { signal: ctx.signal })).poses ?? {};
  };
  const open = photos.filter(({ c }) => !tried.has(c.image.filename));
  try {
    if (open.length) {
      const first = await read(open);
      // No answer about people (another version of the node) counts as found.
      const missed = open.filter(({ n }) => first[mapNodeId(n)] && !bodyPoints(first[mapNodeId(n)]));
      open.forEach(({ c }) => tried.set(c.image.filename, false));
      if (missed.length) {
        missed.forEach(({ c }) => { c.wholePicture = true; });
        const second = await read(missed);
        for (const { c, n } of missed) tried.set(c.image.filename, bodyPoints(second[mapNodeId(n)]) >= MIN_BODY_POINTS);
      }
    }
  } catch (err) {
    if (err.message === 'Stopped') throw err; // other problems show up in the image run
  }
  for (const { c } of photos) {
    c.wholePicture = tried.get(c.image.filename) === true;
    if (c.wholePicture) (prepResult.mapNotes ??= []).push(`The pose for ControlNet "${c.entry.label}" was hard to find in the picture, so it was read a second way. Check the skeleton under ControlNets.`);
  }
}

// Parameter each architecture takes its reference pictures in (adapter mode).
const ADAPTER_PARAM = {
  sd15: 'ipAdapterImages', sdxl: 'ipAdapterImages', anima: 'ipAdapterImages', flux: 'reduxImages',
  flux2: 'referenceImages', mossimage: 'referenceImages', krea2: 'referenceImages',
};

const activeControls = prepareResult => (prepareResult.controls ?? []).filter(c => c.image);

// The pictures a reference adapter gets.
function adapterPictures(stepDef, ctx) {
  const arch = ctx.modelConfig?.architecture;
  const meta = archMeta[arch];
  if (!meta?.capabilities?.adapter || !ADAPTER_PARAM[arch]) return [];
  const { chained, refs } = resolvePictures(stepDef, meta, ctx.chainedInputRef, ctx.references);
  // IPAdapter and Redux look at a square; the others take the picture in its own shape.
  const squareOnly = ['sd15', 'sdxl', 'flux'].includes(arch);
  return [
    ...(chained && imageMode(stepDef, true, meta) === 'adapter' ? [chained] : []),
    ...(stepDef.referenceStrategy?.diffusion?.mode === 'adapter' ? refs : []),
  ].map(r => (squareOnly ? r : { ...fullPicture(r), ...(r.weight != null ? { weight: r.weight } : {}) }));
}

// Build the ComfyUI workflow graph for this iteration.
function buildComfyWorkflow(stepDef, prepareResult, ctx) {
  const arch  = ctx.modelConfig?.architecture;
  const meta  = archMeta[arch];
  const start = startImage(stepDef, meta, ctx.chainedInputRef, ctx.references);

  const adapterParam  = ADAPTER_PARAM[arch];
  const adapterImages = adapterPictures(stepDef, ctx);
  const controls     = activeControls(prepareResult)
    .map(({ image, entry, slot, isMap, preprocessor, wholePicture, invert, fit, extend, padWhite, size, strength, endPercent }) => ({ image, model: entry.filename, controlLora: entry.folder === 'loras', preprocessor, wholePicture, invert, fit, extend, padWhite, trim: slot === 'lines' && !isMap, size, strength, endPercent }));

  const { workflow } = buildArchWorkflow(ctx.modelConfig, {
    ...prepareResult.params,
    ...(start ? { initImage: start.image, denoise: start.denoise ?? prepareResult.params.denoise ?? 0.6 } : {}),
    ...(adapterParam && adapterImages.length ? { [adapterParam]: adapterImages } : {}),
    ...(prepareResult.loras?.length ? { loras: prepareResult.loras } : {}),
    ...(controls.length ? { controls } : {}),
  });
  return start && prepareResult.params.initSize ? scaleStartImage(workflow, prepareResult.params.initSize) : workflow;
}

// What this iteration works from, for the record: { mode, source, amountLabel?, amount? } or null.
function pictureUsed(stepDef, ctx) {
  const meta  = archMeta[ctx.modelConfig?.architecture];
  const view  = pictureView(stepDef, ctx.chainedInputRef ? 1 : 0, meta);
  const { source } = resolvePictures(stepDef, meta, ctx.chainedInputRef, ctx.references);
  if (!view || !source) return null;
  return { mode: view.mode, source, ...(view.amountLabel ? { amountLabel: view.amountLabel, amount: view.amount } : {}) };
}

const imageUrl = r => `/api/image?filename=${encodeURIComponent(r.filename)}&subfolder=${encodeURIComponent(r.subfolder ?? '')}&type=${encodeURIComponent(r.type ?? 'input')}`;

// The pictures of this iteration besides those of its ControlNets, exactly as they were sent:
// [{ use: 'llm' | 'start' | 'adapter', url, width, height, squared? }].
async function picturesUsed(stepDef, prepareResult, ctx) {
  const meta  = archMeta[ctx.modelConfig?.architecture];
  const start = startImage(stepDef, meta, ctx.chainedInputRef, ctx.references);
  const list  = [
    ...(llmSeesPictures(ctx.cfg) ? guidanceRefs(stepDef, ctx) : []).map(r => ({ use: 'llm', ref: fullPicture(r) })),
    ...(start ? [{ use: 'start', ref: start.image }] : []),
    ...adapterPictures(stepDef, ctx).map(r => ({ use: 'adapter', ref: r, squared: !!r.original })),
  ];
  return Promise.all(list.map(async ({ use, ref, squared }) => {
    const pic = await reader(ctx)(ref);
    return { use, url: imageUrl(ref), ...(pic ? { width: pic.width, height: pic.height } : {}), ...(squared ? { squared } : {}) };
  }));
}

// The ControlNets of this iteration, for the record. `maps`: previews from the run, by node id.
function controlsUsed(prepareResult, maps = {}) {
  return activeControls(prepareResult).map((c, n) => {
    const map = maps[mapPreviewId(n)];
    return { label: c.entry.label, source: c.source, strength: c.strength,
      ...(c.size ? { picture: { url: imageUrl(c.image), ...c.size }, fit: c.fit, ...c.effect } : {}),
      ...(map ? { mapUrl: `/api/image?filename=${encodeURIComponent(map.filename)}&subfolder=${encodeURIComponent(map.subfolder ?? '')}&type=temp` } : {}) };
  });
}

// Pose maps with nobody in them: the ControlNet had nothing to follow.
async function mapWarnings(prepareResult, maps, cfg) {
  const out = [...(prepareResult.mapNotes ?? [])];
  for (const [n, c] of activeControls(prepareResult).entries()) {
    const map = maps[mapPreviewId(n)];
    if (c.preprocessor !== 'pose' || !map) continue;
    try {
      const r = await fetch(`${cfg.comfyuiUrl}/view?filename=${encodeURIComponent(map.filename)}&subfolder=${encodeURIComponent(map.subfolder ?? '')}&type=temp`);
      if (r.ok && png.isBlank(Buffer.from(await r.arrayBuffer()))) {
        out.push(`No person was found in the picture for ControlNet "${c.entry.label}", so it had no pose to follow. If the picture already is a pose skeleton, mark it as one.`);
      }
    } catch { /* only a check */ }
  }
  return out;
}

// Return the LLM review messages for this iteration.
function reviewMessages(stepDef, prepareResult, ctx, imageBase64, previousIterations) {
  const { userPrompt, modelConfig, skillId, cfg } = ctx;
  const skillSummary = skills.getSummary(skillId, modelConfig.architecture, { learned: cfg?.skillRefinement !== false });
  const notesSummary = buildNotesSummary(modelConfig.notes);
  const modelContext = combineContext(skillSummary, notesSummary);
  return buildReviewMessages(
    userPrompt, prepareResult.prompt, modelConfig.architecture,
    previousIterations, imageBase64, modelContext,
  );
}

module.exports = { pictureUsed, picturesUsed, controlsUsed, mapWarnings, guidanceRefs, label, prepare, prePass, buildComfyWorkflow, reviewMessages };
