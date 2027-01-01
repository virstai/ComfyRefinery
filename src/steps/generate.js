'use strict';

const skills = require('../services/skills');
const agent  = require('../services/agent');
const { buildWorkflow: buildArchWorkflow, getDefaults, archMeta } = require('../workflows');
const { parsePromptResponse, REVIEW_FORMAT } = require('../lib/parsers');
const { resolvePictures, pictureView } = require('../lib/picture');
const { LOCAL_PREAMBLE } = require('../services/skillRefresher');
const pose = require('../services/pose');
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
  const refs = ctx.references ?? [];
  if (cfg.llmExtras !== false && stepDef.referenceStrategy?.visionNotes && (refs.length > 0 || ctx.imageContext?.length > 0)) {
    const direct  = ctx.imageContext ?? [];
    const fetched = await Promise.all(refs.map(async ref => {
      const url = `${cfg.comfyuiUrl}/view?filename=${encodeURIComponent(ref.filename)}&subfolder=${encodeURIComponent(ref.subfolder ?? '')}&type=${encodeURIComponent(ref.type ?? 'input')}`;
      const r = await fetch(url);
      if (!r.ok) throw new Error(`Failed to fetch reference image: ${r.status}`);
      return Buffer.from(await r.arrayBuffer()).toString('base64');
    }));
    const refImages = [...direct, ...fetched];
    if (refImages.length) {
      messages.splice(1, 0, { role: 'user', content: 'Reference images for composition guidance:', images: refImages });
    }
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
    warnings.push('This step is set to use an uploaded reference, but there is none. It used the previous step\'s result.');
  }
  const tools     = [];
  const poseMode  = stepDef.controlNet?.poseMode;
  if (catalog.length) tools.push(addLoraTool(catalog, llmChosen, warnings));
  // Offered in 'always' mode too: the agent supplies the pose description
  // even though the pose itself runs unconditionally.
  if (poseMode === 'auto' || poseMode === 'always') tools.push(requestPoseTool(poseState));

  // Prompt refinement disabled: pass the user prompt as-is, no LLM call.
  if (cfg.promptRefinement === false) {
    const params = { ...archDefaults, ...modelConfig, ...(stepDef.params ?? {}), positivePrompt: userPrompt };
    return {
      prompt: userPrompt,
      params,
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
    ...(stepDef.params ?? {}),
    positivePrompt: prompt,
  };

  return { prompt, params, loras, wantsPose, poseDescription, warnings };
}

// Optional pre-pass between prepare() and the main generation: pose ControlNet.
// When a pose is wanted (mode 'always', or 'auto' + the LLM requested one) and
// cannot be produced, this THROWS — a workflow that asked for pose control must
// not silently generate without it.
// hooks.onStart fires once the pose run actually begins (drives the 'posing'
// phase event); hooks.onProgress forwards ComfyUI sampling progress.
async function prePass(stepDef, prepResult, ctx, hooks = {}) {
  const cn = stepDef.controlNet;
  if (!cn || !cn.poseMode || cn.poseMode === 'off') return null;
  const arch = ctx.modelConfig?.architecture;
  if (!archMeta[arch]?.capabilities?.controlNet) {
    throw new Error(`Pose ControlNet is not supported on the "${arch}" architecture — set this step's pose mode to Off or use a model that supports it`);
  }
  const wanted = cn.poseMode === 'always' || (cn.poseMode === 'auto' && prepResult.wantsPose);
  if (!wanted) return null;

  // ControlNet weights live on the generation model's settings (legacy configs
  // may still carry them on the workflow step).
  const controlNetModel = ctx.modelConfig?.controlNetModel ?? cn.controlNetModel;
  if (!controlNetModel) {
    throw new Error(`Pose generation failed: no ControlNet model set on model "${ctx.modelConfig?.label ?? ctx.modelConfig?.id}" — select one in its model settings`);
  }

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
  prepResult.poseRef      = ref;
  prepResult.poseImageUrl = imageUrl;
  return { poseImageUrl: imageUrl };
}

// Build the ComfyUI workflow graph for this iteration.
function buildComfyWorkflow(stepDef, prepareResult, ctx) {
  const rs   = stepDef.referenceStrategy?.diffusion;
  const mode = rs?.mode;
  const arch = ctx.modelConfig?.architecture;
  const { chained, refs } = resolvePictures(stepDef, archMeta[arch], ctx.chainedInputRef, ctx.references);

  let initImage                  = null;
  let denoise                    = 0.6;
  let adapterParams              = {};
  let tileControlNetParams       = {};
  let structuralControlNetParams = {};

  // Reference-based routing
  if (refs.length > 0 && mode === 'init-image') {
    initImage = refs[0];
    denoise   = rs.denoise ?? prepareResult.params.denoise ?? 0.6;
  } else if (refs.length > 0 && mode === 'adapter' && archMeta[arch]?.capabilities?.adapter) {
    // adapterModel/clipVisionModel come from ctx.modelConfig via buildArchWorkflow
    if (arch === 'sd15' || arch === 'sdxl' || arch === 'anima') {
      adapterParams = { ipAdapterImages: refs };
    } else if (arch === 'flux') {
      adapterParams = { reduxImages: refs };
    } else if (arch === 'flux2' || arch === 'mossimage' || arch === 'krea2') {
      adapterParams = { referenceImages: refs };
    }
    // Unknown arch: falls through to txt2img
  }

  // Chain input routing — how to use the previous step's output.
  if (chained) {
    const cs     = stepDef.chainStrategy;
    const csMode = cs?.mode ?? 'init-image';

    if (csMode === 'init-image') {
      initImage = chained;
      denoise   = cs?.denoise ?? stepDef.params?.chainDenoise ?? 0.5; // back-compat: chainDenoise in params
    } else if (csMode === 'adapter' && archMeta[arch]?.capabilities?.adapter) {
      if (arch === 'sd15' || arch === 'sdxl' || arch === 'anima') {
        adapterParams = { ipAdapterImages: [chained, ...(adapterParams.ipAdapterImages ?? [])] };
      } else if (arch === 'flux') {
        adapterParams = { reduxImages: [chained, ...(adapterParams.reduxImages ?? [])] };
      } else if (arch === 'flux2' || arch === 'mossimage' || arch === 'krea2') {
        adapterParams = { referenceImages: [chained, ...(adapterParams.referenceImages ?? [])] };
      }
    } else if (csMode === 'tile' && archMeta[arch]?.capabilities?.tileControlNet) {
      const tileModel = cs?.tileModel || ctx.modelConfig?.tileControlNetModel;
      if (tileModel) {
        // Tile CN is designed for img2img — use the chained image as init so SDXL
        // has a real content anchor instead of fighting random noise. Without this,
        // the CN conditioning vs empty latent tension causes black images.
        initImage = chained;
        denoise   = cs?.denoise ?? 0.65;
        tileControlNetParams = {
          tileControlNet: { image: chained, model: tileModel, strength: cs?.tileStrength ?? 0.5 },
        };
      }
    } else if (csMode === 'structural' && archMeta[arch]?.capabilities?.structuralControlNet) {
      const structuralModel = cs?.structuralModel || ctx.modelConfig?.structuralControlNetModel;
      if (structuralModel) {
        // No initImage — pure txt2img so the target model has full style freedom.
        // The preprocessed hint (depth/softedge/lineart) carries composition only.
        structuralControlNetParams = {
          structuralControlNet: {
            image:        chained,
            model:        structuralModel,
            preprocessor: ctx.modelConfig?.structuralControlNetPreprocessor ?? cs?.preprocessor ?? 'depth',
            strength:     cs?.strength ?? 0.9,
            endPercent:   cs?.endPercent,
          },
        };
      }
    }
    // csMode === 'txt2img': chained image is dropped
  }

  // Step-level tile ControlNet from references (independent of chaining)
  const cnTile = stepDef.controlNet?.tile;
  if (!tileControlNetParams.tileControlNet && cnTile?.enabled && refs.length > 0 && archMeta[arch]?.capabilities?.tileControlNet) {
    const tileModel = cnTile.model || ctx.modelConfig?.tileControlNetModel;
    if (tileModel) {
      // Same reasoning as chain tile mode: tile CN is designed for img2img, not empty latent.
      if (!initImage) {
        initImage = refs[0];
        denoise   = cnTile.denoise ?? 0.65;
      }
      tileControlNetParams = {
        tileControlNet: { image: refs[0], model: tileModel, strength: cnTile.strength ?? 0.5 },
      };
    }
  }

  // Step-level structural ControlNet from references (independent of chaining)
  const cnStruct = stepDef.controlNet?.structural;
  if (!structuralControlNetParams.structuralControlNet && cnStruct?.enabled && refs.length > 0 && archMeta[arch]?.capabilities?.structuralControlNet) {
    const structuralModel = ctx.modelConfig?.structuralControlNetModel;
    if (structuralModel) {
      structuralControlNetParams = {
        structuralControlNet: {
          image:        refs[0],
          model:        structuralModel,
          preprocessor: ctx.modelConfig?.structuralControlNetPreprocessor ?? 'depth',
          strength:     cnStruct.strength ?? 0.9,
          endPercent:   cnStruct.endPercent,
        },
      };
    }
  }

  const cn = stepDef.controlNet;
  // Pose ControlNet weights come from the generation model's settings; legacy configs may
  // still carry them on the step.
  const cnModel = ctx.modelConfig?.controlNetModel ?? cn?.controlNetModel;
  const controlNetParams = (prepareResult.poseRef && cnModel)
    ? { controlNet: { image: prepareResult.poseRef, model: cnModel, strength: cn?.strength ?? 1.0 } }
    : {};

  const { workflow } = buildArchWorkflow(ctx.modelConfig, {
    ...prepareResult.params,
    ...(initImage ? { initImage, denoise } : {}),
    ...adapterParams,
    ...(prepareResult.loras?.length ? { loras: prepareResult.loras } : {}),
    ...controlNetParams,
    ...tileControlNetParams,
    ...structuralControlNetParams,
  });
  return workflow;
}

// What this iteration works from, for the record: { mode, source, amountLabel?, amount? } or null.
function pictureUsed(stepDef, ctx) {
  const meta  = archMeta[ctx.modelConfig?.architecture];
  const view  = pictureView(stepDef, ctx.chainedInputRef ? 1 : 0, meta);
  const { source } = resolvePictures(stepDef, meta, ctx.chainedInputRef, ctx.references);
  if (!view || !source) return null;
  // ControlNet modes drop the picture when the model has no weights for them.
  const weights = { tile: 'tileControlNetModel', structural: 'structuralControlNetModel' }[view.mode];
  if (weights && !ctx.modelConfig?.[weights] && !stepDef.chainStrategy?.[`${view.mode}Model`]) return null;
  return { mode: view.mode, source, ...(view.amountLabel ? { amountLabel: view.amountLabel, amount: view.amount } : {}) };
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

module.exports = { pictureUsed, label, prepare, prePass, buildComfyWorkflow, reviewMessages };
