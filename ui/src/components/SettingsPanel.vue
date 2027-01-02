<template>
  <div style="flex:1;overflow-y:auto;padding:20px 24px">
    <div class="panel-header">
      <h2>Global Settings</h2>
    </div>

    <h3>ComfyUI</h3>
    <label>URL
      <input type="url" v-model="form.comfyuiUrl" placeholder="http://host:8188">
    </label>

    <hr>

    <h3>LLM</h3>
    <div class="row">
      <label>Base URL <span class="hint">(e.g. http://host:11434/v1 for Ollama)</span>
        <input type="url" v-model="form.llmBaseUrl" placeholder="http://host:11434/v1">
      </label>
      <label>API key <span class="hint">(leave blank for local providers)</span>
        <input type="password" v-model="form.llmApiKey" placeholder="sk-…  or leave blank">
      </label>
    </div>
    <label>Model <span class="hint">(used for prompt building &amp; review)</span>
      <select v-model="form.llmModel">
        <option value="">— select —</option>
        <option v-for="m in assets.llm" :key="m" :value="m">{{ m }}</option>
      </select>
    </label>
    <label class="checkbox-label">
      <input type="checkbox" v-model="form.llmUnloadEnabled"> Unload models when switching between the LLM and ComfyUI
      <span class="hint"> — frees VRAM and RAM for whichever runs next. Turn off if they run on separate GPUs or machines: models then stay loaded, which is faster.</span>
    </label>
    <p v-if="form.llmUnloadEnabled" class="hint" style="margin:4px 0 0">Unsloth: turn on <strong>Switch model by request</strong> in its API settings and use a full-access API key.</p>
    <details v-if="form.llmUnloadEnabled" :open="!!form.llmUnloadUrl" style="margin:8px 0 0">
      <summary class="hint" style="cursor:pointer">Custom unload call</summary>
      <p class="hint" style="margin:6px 0 10px">llama-swap, Ollama, LM Studio and Unsloth work without this. For another server, enter the request that unloads its model. <code>{model}</code> is replaced with the model name. The API key above is sent along when the URL is on the LLM server.</p>
      <div class="row">
        <label style="flex:3">URL
          <input type="url" v-model="form.llmUnloadUrl" placeholder="blank = automatic">
        </label>
        <label>Method
          <select v-model="form.llmUnloadMethod"><option>GET</option><option>POST</option></select>
        </label>
      </div>
      <label v-if="form.llmUnloadMethod === 'POST'">JSON body <span class="hint">(optional)</span>
        <input v-model="form.llmUnloadBody" placeholder='{"model":"{model}"}'>
      </label>
    </details>

    <hr>

    <h3>LLM features</h3>
    <p class="hint" style="margin:-4px 0 12px">Disable all four to run ComfyUI-only with no LLM required.</p>
    <div style="display:flex;flex-direction:column;gap:10px;margin-bottom:4px">
      <label class="checkbox-label">
        <input type="checkbox" v-model="form.promptRefinement"> Prompt refinement
        <span class="hint"> — LLM rewrites the user prompt using the skill before generating</span>
      </label>
      <label class="checkbox-label">
        <input type="checkbox" v-model="form.reviewEnabled"> Image review
        <span class="hint"> — LLM reviews each generated image and retries on rejection</span>
      </label>
      <label class="checkbox-label">
        <input type="checkbox" v-model="form.skillRefinement"> Learn from results
        <span class="hint"> — LLM improves each model's skill from accepted and rejected images. Off: the built-in default is always used</span>
      </label>
      <label class="checkbox-label">
        <input type="checkbox" v-model="form.llmExtras" :disabled="!form.promptRefinement"> LLM guidance &amp; LoRA selection
        <span class="hint"> — while writing the prompt, the LLM looks at your pictures and can pick LoRAs. Needs Prompt refinement</span>
      </label>
    </div>

    <template v-if="form.reviewEnabled">
      <hr>
      <h3>Review</h3>
      <div class="row">
        <label>Max iterations
          <input type="number" v-model.number="form.maxIterations" min="1" max="20" placeholder="3">
        </label>
        <label>Grace period <span class="hint">(seconds, 0 = disabled)</span>
          <input type="number" v-model.number="form.acceptanceGracePeriod" min="0" max="300" placeholder="10">
        </label>
      </div>
      <div style="display:flex;gap:24px;flex-wrap:wrap">
        <label class="checkbox-label">
          <input type="checkbox" v-model="form.humanReview"> Human review after each iteration
        </label>
        <label class="checkbox-label">
          <input type="checkbox" v-model="form.bypassGracePeriod"> Bypass grace period
        </label>
      </div>
    </template>

    <div class="panel-actions">
      <button class="primary"   @click="save">Save</button>
      <button class="secondary" @click="reloadAssets">Reload asset lists</button>
    </div>
  </div>
</template>

<script setup>
import { reactive, watch } from 'vue';
import { saveConfig, loadAssets } from '../stores/config.js';

const props = defineProps({
  config: { type: Object, default: () => ({}) },
  assets: { type: Object, default: () => ({ llm: [] }) },
});
const emit = defineEmits(['saved']);

const form = reactive({
  llmBaseUrl:            '',
  llmApiKey:             '',
  comfyuiUrl:            '',
  llmModel:              '',
  maxIterations:         '',
  acceptanceGracePeriod: '',
  humanReview:           false,
  bypassGracePeriod:     false,
  promptRefinement:      true,
  reviewEnabled:         true,
  skillRefinement:       true,
  llmExtras:             true,
  llmUnloadEnabled:      true,
  llmUnloadUrl:          '',
  llmUnloadMethod:       'GET',
  llmUnloadBody:         '',
});

watch(() => props.config, cfg => {
  form.llmBaseUrl            = cfg.llmBaseUrl            ?? '';
  form.llmApiKey             = cfg.llmApiKey             ?? '';
  form.comfyuiUrl            = cfg.comfyuiUrl            ?? '';
  form.llmModel              = cfg.llmModel              ?? '';
  form.maxIterations         = cfg.maxIterations         ?? '';
  form.acceptanceGracePeriod = cfg.acceptanceGracePeriod ?? '';
  form.humanReview           = !!cfg.humanReview;
  form.bypassGracePeriod     = !!cfg.bypassGracePeriod;
  form.promptRefinement      = cfg.promptRefinement      !== false;
  form.reviewEnabled         = cfg.reviewEnabled         !== false;
  form.skillRefinement       = cfg.skillRefinement       !== false;
  form.llmExtras             = cfg.llmExtras             !== false;
  form.llmUnloadEnabled      = cfg.llmUnloadEnabled      !== false;
  form.llmUnloadUrl          = cfg.llmUnloadUrl          ?? '';
  form.llmUnloadMethod       = cfg.llmUnloadMethod       ?? 'GET';
  form.llmUnloadBody         = cfg.llmUnloadBody         ?? '';
}, { immediate: true });

async function save() {
  await saveConfig({
    llmBaseUrl:            form.llmBaseUrl            || null,
    llmApiKey:             form.llmApiKey             || '',
    comfyuiUrl:            form.comfyuiUrl            || null,
    llmModel:              form.llmModel              || null,
    maxIterations:         form.maxIterations         || null,
    acceptanceGracePeriod: form.acceptanceGracePeriod !== '' ? Number(form.acceptanceGracePeriod) : null,
    humanReview:           form.humanReview,
    bypassGracePeriod:     form.bypassGracePeriod,
    promptRefinement:      form.promptRefinement,
    reviewEnabled:         form.reviewEnabled,
    skillRefinement:       form.skillRefinement,
    llmExtras:             form.llmExtras,
    llmUnloadEnabled:      form.llmUnloadEnabled,
    llmUnloadUrl:          form.llmUnloadUrl.trim(),
    llmUnloadMethod:       form.llmUnloadMethod,
    llmUnloadBody:         form.llmUnloadBody.trim(),
  });
  emit('saved');
}

async function reloadAssets() {
  await loadAssets();
}
</script>
