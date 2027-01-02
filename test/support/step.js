'use strict';

const { convertConfig } = require('../../src/lib/legacyControls');
const { archMeta }      = require('../../src/workflows');
const generate          = require('../../src/steps/generate');

// Runs a generate step up to its ComfyUI graph, as the app does: config conversion, prepare
// (without the LLM), build. Returns { graph, prep, step, cfg }.
async function runStep(stepDef, { model, references = [], chained = null, ...cfgExtra }) {
  const filler = { type: 'upscale' };
  const own    = { type: 'generate', modelId: 'm', ...stepDef };
  const cfg    = convertConfig({
    promptRefinement: false, models: { m: { id: 'm', label: 'M', ...model } },
    workflows: { w: { id: 'w', steps: chained ? [filler, own] : [own] } }, ...cfgExtra,
  }, archMeta);
  const step = cfg.workflows.w.steps.at(-1);
  const ctx  = { cfg, modelConfig: cfg.models.m, skillId: 'm', userPrompt: 'a knight', references, chainedInputRef: chained };
  const prep = await generate.prepare(step, ctx, []);
  return { graph: generate.buildComfyWorkflow(step, prep, ctx), prep, step, cfg, ctx };
}

const nodes = (graph, type) => Object.values(graph).filter(n => n.class_type === type);

module.exports = { runStep, nodes };
