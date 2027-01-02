'use strict';

const express = require('express');
const router  = express.Router();
const config    = require('../services/config');
const comfyui   = require('../services/comfyui');
const llm       = require('../services/llm');
const skills    = require('../services/skills');
const { refreshSkill, MIN_ATTEMPTS } = require('../services/skillRefresher');
const { architectures, archMeta, archVariants, getDefaults } = require('../workflows');
const loraRegistry = require('../services/loraRegistry');
const components   = require('../services/components');
const { KINDS, SLOT_LABELS, workflowInputs } = require('../lib/controlNets');
const { PREPROCESSORS } = require('../workflows/lib/preprocessors');

// GET /api/sessions/config
router.get('/config', (req, res) => res.json(config.load()));

// PATCH /api/sessions/config — update global settings
router.patch('/config', (req, res) => {
  try {
    const { models: _m, workflows: _w, ...updates } = req.body;
    res.json(config.save(updates));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Workflow registry ──────────────────────────────────────────────────────────

// GET /api/sessions/workflows
router.get('/workflows', (req, res) => {
  const { workflows, activeWorkflow } = config.load();
  res.json({ workflows, activeWorkflow });
});

// PUT /api/sessions/workflows/:id — create or replace a workflow config
router.put('/workflows/:id', (req, res) => {
  try {
    const saved = config.saveWorkflow(req.params.id, req.body);
    res.json(saved);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// POST /api/sessions/workflows — create a new workflow (id derived from label)
router.post('/workflows', (req, res) => {
  try {
    const saved = config.saveWorkflow(null, req.body);
    res.status(201).json(saved);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// GET /api/sessions/workflows/:id/inputs — what uploaded pictures can be used for in this workflow
router.get('/workflows/:id/inputs', (req, res) => {
  const cfg = config.load();
  const workflow = cfg.workflows?.[req.params.id];
  if (!workflow) return res.status(404).json({ error: 'Workflow not found' });
  res.json({ inputs: workflowInputs(workflow, cfg, archMeta) });
});

// DELETE /api/sessions/workflows/:id
router.delete('/workflows/:id', (req, res) => {
  config.deleteWorkflow(req.params.id);
  res.status(204).end();
});

// ── Model registry ─────────────────────────────────────────────────────────────

// GET /api/sessions/models/list — all configured models
router.get('/models/list', (req, res) => {
  const { models } = config.load();
  res.json({ models });
});

// PUT /api/sessions/models/:id — create or replace a model config
router.put('/models/:id', (req, res) => {
  try {
    const saved = config.saveModel(req.params.id, req.body);
    res.json(saved);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// POST /api/sessions/models — create a new model (id derived from label)
router.post('/models', (req, res) => {
  try {
    const saved = config.saveModel(null, req.body);
    res.status(201).json(saved);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// DELETE /api/sessions/models/:id
router.delete('/models/:id', (req, res) => {
  config.deleteModel(req.params.id);
  res.status(204).end();
});

// ── Skill registry ─────────────────────────────────────────────────────────────

// What the UI shows for a model's skill. Every skill route answers with this, so
// the built-in default is always part of the response, skill file or not.
function skillView(modelId) {
  const model = config.load().models?.[modelId];
  const arch  = model?.architecture ?? null;
  return {
    ...(skills.get(modelId, arch) ?? { defaultSkill: skills.getDefaultSkill(arch) }),
    notes:        model?.notes ?? [],
    minAttempts:  MIN_ATTEMPTS,
    autoLearns:   !archMeta[arch]?.videoArch, // video steps record no outcomes
  };
}

// GET /api/sessions/skills/:modelId
router.get('/skills/:modelId', (req, res) => res.json(skillView(req.params.modelId)));

// POST /api/sessions/skills/:modelId/refresh
// `refresh` in the answer says whether the skill changed, and if not, why.
router.post('/skills/:modelId/refresh', async (req, res) => {
  const { note = '' } = req.body;
  const cfg = config.load();
  const modelConfig = cfg.models?.[req.params.modelId];
  if (!modelConfig) return res.status(404).json({ error: 'Model not found' });
  if (!cfg.llmModel) return res.status(400).json({ error: 'No LLM model configured' });

  const skillData = skills.get(req.params.modelId);
  if (skillData?.skillLocked) return res.status(400).json({ error: 'Skill is locked. Unlock it before refreshing.' });

  try {
    const refresh = await refreshSkill(req.params.modelId, modelConfig.label, modelConfig.architecture ?? 'unknown', note.trim());
    res.json({ ...skillView(req.params.modelId), refresh });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/sessions/skills/:modelId/notes
router.patch('/skills/:modelId/notes', (req, res) => {
  try {
    const model = config.saveModelNotes(req.params.modelId, req.body.notes ?? []);
    if (!model) return res.status(404).json({ error: 'Model not found' });
    res.json(model);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/sessions/skills/:modelId/versions/:versionId/activate
router.post('/skills/:modelId/versions/:versionId/activate', (req, res) => {
  const data = skills.activateVersion(req.params.modelId, req.params.versionId);
  if (!data) return res.status(404).json({ error: 'Version not found' });
  res.json(skillView(req.params.modelId));
});

// DELETE /api/sessions/skills/:modelId/versions/:versionId
router.delete('/skills/:modelId/versions/:versionId', (req, res) => {
  try {
    const data = skills.deleteVersion(req.params.modelId, req.params.versionId);
    if (!data) return res.status(404).json({ error: 'Version not found' });
    res.json(skillView(req.params.modelId));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// PATCH /api/sessions/skills/:modelId/lock
router.patch('/skills/:modelId/lock', (req, res) => {
  const model = config.load().models?.[req.params.modelId];
  if (model) skills.ensure(model.id, model.label, model.architecture);
  const data = skills.setLocked(req.params.modelId, req.body.locked);
  if (!data) return res.status(404).json({ error: 'Skill not found' });
  res.json(skillView(req.params.modelId));
});

// POST /api/sessions/skills/:modelId/reset — revert to default skill
router.post('/skills/:modelId/reset', (req, res) => {
  const data = skills.activateVersion(req.params.modelId, null);
  if (!data) return res.status(404).json({ error: 'Skill not found' });
  res.json(skillView(req.params.modelId));
});

// ── LoRA registry ──────────────────────────────────────────────────────────────

// GET /api/sessions/loras — current registry
router.get('/loras', (req, res) => {
  res.json({ loras: config.load().loras ?? {} });
});

// POST /api/sessions/loras/scan — sync registry against ComfyUI's lora list
router.post('/loras/scan', async (req, res) => {
  try { res.json({ loras: await loraRegistry.scan() }); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

// PUT /api/sessions/loras — update one entry (filename in body: may contain "/")
router.put('/loras', (req, res) => {
  try {
    const { filename, ...data } = req.body;
    if (!filename) return res.status(400).json({ error: 'filename is required' });
    res.json(loraRegistry.saveLora(filename, data));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ── ControlNets and adapters ───────────────────────────────────────────────────

const componentLists = async () => ({
  controlNets: components.get('controlNets'), adapters: components.get('adapters'),
  kinds: KINDS, slots: SLOT_LABELS, preprocessors: PREPROCESSORS, missingNodes: await components.missingNodes(),
});

// GET /api/sessions/components — known files, and the kinds and preprocessors to choose from
router.get('/components', async (req, res) => res.json(await componentLists()));

// POST /api/sessions/components/scan — add new files from ComfyUI, drop the ones that are gone
router.post('/components/scan', async (req, res) => {
  try { await components.scan(); res.json(await componentLists()); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

// PUT /api/sessions/components — { type: 'controlNets' | 'adapters', filename, ...fields }
router.put('/components', (req, res) => {
  const { type, filename, ...data } = req.body ?? {};
  try { res.json(components.update(type, filename, data)); }
  catch (err) { res.status(400).json({ error: err.message }); }
});

// ── Architecture metadata ──────────────────────────────────────────────────────

// GET /api/sessions/architectures
router.get('/architectures', (req, res) => {
  const result = {};
  for (const arch of architectures) {
    result[arch] = { ...archMeta[arch], defaults: getDefaults(arch), variants: archVariants[arch] };
  }
  res.json(result);
});

// ── Available assets from ComfyUI + Ollama ────────────────────────────────────

// GET /api/sessions/assets — checkpoints, vaes, clips, unets + ollama models
router.get('/assets', async (req, res) => {
  const cfg = config.load();
  const [comfyAssets, llmModels] = await Promise.allSettled([
    comfyui.getAssets(),
    llm.listModels(cfg),
  ]);

  const comfy  = comfyAssets.status === 'fulfilled' ? comfyAssets.value : { checkpoints: [], vaes: [], clips: [], unets: [], upscaleModels: [], ipAdapterModels: [], clipVisionModels: [], reduxModels: [], loras: [], controlNets: [], modelPatches: [], devices: [], multiGpu: false, errors: [comfyAssets.reason.message] };
  const models = llmModels.status === 'fulfilled' ? llmModels.value : [];

  res.json({
    llm:     models,
    comfyui: comfy,
    errors:  [...(comfy.errors || []), ...(llmModels.status === 'rejected' ? [llmModels.reason.message] : [])],
  });
});

module.exports = router;
