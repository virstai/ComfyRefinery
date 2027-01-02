<template>
  <div id="workflow-editor">
    <hr>
    <h3>{{ workflowId ? `Edit: ${workflow?.label || workflowId}` : 'New workflow' }}</h3>

    <label>Name / label
      <input type="text" v-model="form.label" placeholder="Portrait 4x">
    </label>

    <!-- Steps -->
    <div v-for="(step, si) in form.steps" :key="si" class="step-block">
      <div class="step-header">
        <strong>Step {{ si + 1 }}: {{ step.type === 'upscale' ? 'Upscale' : step.type === 'video' ? 'Video' : 'Generate' }}</strong>
        <button v-if="form.steps.length > 1" class="small danger" @click="removeStep(si)">Remove</button>
      </div>

      <!-- ── Generate step ──────────────────────────────────────────────── -->
      <template v-if="step.type !== 'upscale' && step.type !== 'video'">
        <label>Model
          <select v-model="step.modelId" @change="onModelChange(si)">
            <option value="">— select model —</option>
            <template v-for="(m, id) in config.models" :key="id">
              <option v-if="!archMeta[m.architecture]?.videoArch" :value="id">
                {{ m.label || id }} ({{ m.architecture || '?' }})
              </option>
            </template>
          </select>
        </label>
        <p v-if="step.swapped" class="hint">{{ step.swapped }}</p>

        <div class="row">
          <label v-if="step.imageMode !== 'init-image'">Image size
            <select v-model="step.sizeFrom">
              <option v-for="o in sizeOptions(si)" :key="o" :value="o">{{ SIZE_LABELS[o] }}</option>
            </select>
          </label>
          <template v-if="step.sizeFrom === 'fixed' || step.imageMode === 'init-image'">
            <label>Width  <input type="number" v-model.number="step.width"  step="64" :placeholder="archDefault(si, 'width')"></label>
            <label>Height <input type="number" v-model.number="step.height" step="64" :placeholder="archDefault(si, 'height')"></label>
          </template>
          <label>Steps  <input type="number" v-model.number="step.steps"  min="1"   :placeholder="archDefault(si, 'steps')"></label>
        </div>
        <p class="hint" style="margin-bottom:12px">{{ sizeHint(si) }}</p>
        <div class="row">
          <label v-if="showCfg(si)">CFG scale
            <input type="number" v-model.number="step.cfgScale" step="0.5" :placeholder="archDefault(si, 'cfgScale')">
          </label>
          <label v-if="showGuidance(si)">Guidance
            <input type="number" v-model.number="step.guidance" step="0.5" :placeholder="archDefault(si, 'guidance')">
          </label>
          <label>Sampler
            <select v-model="step.sampler">
              <option value="">arch default</option>
              <option>euler</option><option>euler_ancestral</option>
              <option>er_sde</option><option>dpmpp_2m</option>
              <option>dpmpp_2m_sde</option><option>dpmpp_3m_sde</option>
              <option>ddim</option><option>uni_pc</option>
            </select>
          </label>
          <label>Scheduler
            <select v-model="step.scheduler">
              <option value="">arch default</option>
              <option>normal</option><option>karras</option><option>exponential</option>
              <option>sgm_uniform</option><option>simple</option><option>beta</option>
            </select>
          </label>
        </div>

        <label v-if="showNegative(si)">Negative prompt <span class="hint">(leave blank for arch default)</span>
          <textarea v-model="step.negativePrompt" rows="2"></textarea>
        </label>

        <label v-if="stepArch(si) === 'sdxl'">Refiner switch at <span class="hint">(0–1, if model has refiner)</span>
          <input type="number" v-model.number="step.refinerSwitchAt" min="0" max="1" step="0.05" placeholder="0.8">
        </label>

        <!-- Image inputs: unified mode for previous step output + user references -->
        <div class="review-block">
          <strong>Image inputs</strong><span class="hint"> — what the image is drawn from</span>
          <div class="row" style="margin-top:4px">
            <label>Draw from a picture
              <select v-model="step.imageMode">
                <option value="txt2img">None (prompt only)</option>
                <option value="init-image">Start from the picture (img2img)</option>
                <option v-if="archCap(si, 'adapter')" value="adapter">Reference adapter (style, subject)</option>
              </select>
            </label>
            <label v-if="si > 0 && step.imageMode !== 'txt2img'">Picture to use
              <select :value="pictureSource(si)" @change="step.pictureSource = $event.target.value">
                <option v-for="o in pictureOptions(si)" :key="o" :value="o">{{ SOURCE_LABELS[o] }}</option>
              </select>
            </label>
            <label v-if="step.imageMode === 'init-image'">Denoise
              <input type="number" v-model.number="step.imageDenoise" min="0.01" max="1" step="0.05" :placeholder="si > 0 ? '0.5' : '0.6'">
            </label>
            <template v-if="step.imageMode === 'adapter' && adapterFile(si)">
              <label>Adapter file
                <select v-model="step.adapterModel">
                  <option value="">— select —</option>
                  <option v-for="a in adaptersFor(si)" :key="a.filename" :value="a.filename">{{ a.label }}</option>
                </select>
              </label>
              <label v-if="adapterFile(si).weight">Adapter weight
                <input type="number" v-model.number="step.adapterWeight" min="0" max="2" step="0.05" :placeholder="componentState.adapters[step.adapterModel]?.weight ?? adapterFile(si).weight">
              </label>
            </template>
          </div>
          <p v-if="step.imageMode === 'adapter' && adapterFile(si) && !adaptersFor(si).length" class="hint" style="color:var(--warning, #d97706)">
            ComfyUI has no adapter file for this model. Add one, then press Rescan on the Components page.
          </p>
          <p class="hint" :style="si > 0 && step.imageMode === 'txt2img' ? 'color:var(--warning, #d97706)' : ''">{{ pictureHint(si) }}</p>
        </div>

        <ControlNetCards
          v-if="archCap(si, 'controlNet')" :controls="step.controls" :model="config.models?.[step.modelId]"
          :later="si > 0" :start-image="step.imageMode === 'init-image'" :llm="config.promptRefinement !== false"
        />

        <!-- LoRAs -->
        <div class="review-block" v-if="archCap(si, 'lora')">
          <strong>LoRAs</strong>
          <label v-if="llmExtras" class="checkbox-label">
            <input type="checkbox" v-model="step.llmLoras"> LLM may add LoRAs (tool calling)
          </label>
          <div v-for="(l, li) in step.loras" :key="li" class="row" style="margin-top:6px">
            <label>Always-on LoRA
              <select v-model="l.name">
                <option value="">— select —</option>
                <option v-for="lr in lorasForStep(si)" :key="lr.filename" :value="lr.filename">{{ lr.label }} ({{ lr.filename }})</option>
              </select>
            </label>
            <label>Weight
              <input type="number" v-model.number="l.weight" min="0" max="2" step="0.05">
            </label>
            <button
              class="small danger"
              style="flex:0 0 auto; min-width:0; align-self:flex-end; margin-bottom:15px"
              @click="step.loras.splice(li, 1)"
            >Remove</button>
          </div>
          <button class="small secondary" style="margin-top:6px" @click="step.loras.push({ name: '', weight: 1.0 })">+ Add always-on LoRA</button>
          <p v-if="!lorasForStep(si).length" class="hint">No LoRAs registered for this model's architecture — see the Components page.</p>
        </div>

      </template>

      <!-- ── Upscale step ───────────────────────────────────────────────── -->
      <template v-else-if="step.type === 'upscale'">
        <label>Upscale type
          <select v-model="step.upscaleType">
            <option value="model">Model upscaler (ESRGAN / RealESRGAN)</option>
            <option value="hires">Hires fix (re-diffusion)</option>
          </select>
        </label>

        <!-- Model upscaler -->
        <template v-if="step.upscaleType === 'model'">
          <div class="row">
            <label>Upscale model
              <select v-model="step.upscaleModel">
                <option value="">— select model —</option>
                <option v-for="m in upscaleModels" :key="m" :value="m">{{ m }}</option>
              </select>
              <span v-if="!upscaleModels.length" class="hint">No upscale models found in ComfyUI.</span>
            </label>
            <label>Output factor
              <select v-model.number="step.factor">
                <option :value="2">×2</option>
                <option :value="4">×4</option>
                <option :value="8">×8</option>
              </select>
            </label>
          </div>
        </template>

        <!-- Hires fix -->
        <template v-else>
          <label>Model <span class="hint">(checkpoint used for re-diffusion)</span>
            <select v-model="step.modelId">
              <option value="">— select model —</option>
              <template v-for="(m, id) in config.models" :key="id">
                <option v-if="!archMeta[m.architecture]?.videoArch" :value="id">
                  {{ m.label || id }} ({{ m.architecture || '?' }})
                </option>
              </template>
            </select>
          </label>
          <div class="row">
            <label>Scale
              <select v-model.number="step.scale">
                <option :value="2">×2</option>
                <option :value="4">×4</option>
              </select>
            </label>
            <label>Denoise
              <input type="number" v-model.number="step.denoise" min="0.01" max="1" step="0.05" placeholder="0.35">
            </label>
            <label>Steps
              <input type="number" v-model.number="step.steps" min="1" :placeholder="archDefault(si, 'steps')">
            </label>
          </div>
          <div class="row">
            <label v-if="showCfg(si)">CFG scale
              <input type="number" v-model.number="step.cfgScale" step="0.5" :placeholder="archDefault(si, 'cfgScale')">
            </label>
            <label>Sampler
              <select v-model="step.sampler">
                <option value="">arch default</option>
                <option>euler</option><option>euler_ancestral</option>
                <option>dpmpp_2m</option><option>dpmpp_2m_sde</option>
                <option>dpmpp_3m_sde</option><option>ddim</option><option>uni_pc</option>
              </select>
            </label>
            <label>Scheduler
              <select v-model="step.scheduler">
                <option value="">arch default</option>
                <option>normal</option><option>karras</option><option>exponential</option>
                <option>sgm_uniform</option><option>simple</option><option>beta</option>
              </select>
            </label>
          </div>
        </template>
      </template>

      <!-- ── Video step ────────────────────────────────────────────────── -->
      <template v-else-if="step.type === 'video'">
        <label>Video model
          <select v-model="step.modelId">
            <option value="">— select video model —</option>
            <option v-for="m in videoModels" :key="m.id" :value="m.id">{{ m.label }}</option>
          </select>
          <span v-if="!videoModels.length" class="hint">No video models found. Add one in the Models panel.</span>
        </label>
        <div class="row">
          <label>Width    <input type="number" v-model.number="step.width"    step="16"  :placeholder="archDefault(si, 'width')"></label>
          <label>Height   <input type="number" v-model.number="step.height"   step="16"  :placeholder="archDefault(si, 'height')"></label>
          <label>Duration (s) <input type="number" v-model.number="step.duration" step="0.5" min="0.5" :placeholder="archDefaultDuration(si)"></label>
          <label>FPS      <input type="number" v-model.number="step.fps"      step="1"   :placeholder="archDefault(si, 'fps')"></label>
        </div>
        <p v-if="step.duration !== ''" class="hint">
          = {{ secondsToFrames(Number(step.duration), effectiveFps(step)) }} frames at {{ effectiveFps(step) }} fps
        </p>
        <div class="row">
          <label>Steps    <input type="number" v-model.number="step.steps"    min="1"   :placeholder="videoStepsPlaceholder(si)"></label>
          <label v-if="showGuidance(si)">Guidance
            <input type="number" v-model.number="step.guidance" step="0.5" :placeholder="archDefault(si, 'guidance')">
          </label>
          <label v-if="showCfg(si)">CFG scale
            <input type="number" v-model.number="step.cfgScale" step="0.5" :placeholder="archDefault(si, 'cfgScale')">
          </label>
        </div>
        <label v-if="showNegative(si)">Negative prompt <span class="hint">(blank = the model's default)</span>
          <textarea v-model="step.negativePrompt" rows="2" :placeholder="archDefault(si, 'negativePrompt')"></textarea>
        </label>
        <!-- LoRAs -->
        <div class="review-block" v-if="archCap(si, 'lora')">
          <strong>LoRAs</strong>
          <div v-for="(l, li) in step.loras" :key="li" class="row" style="margin-top:6px">
            <label>Always-on LoRA
              <select v-model="l.name">
                <option value="">— select —</option>
                <option v-for="lr in lorasForStep(si)" :key="lr.filename" :value="lr.filename">{{ lr.label }} ({{ lr.filename }})</option>
              </select>
            </label>
            <label>Weight
              <input type="number" v-model.number="l.weight" min="0" max="2" step="0.05">
            </label>
            <button
              class="small danger"
              style="flex:0 0 auto; min-width:0; align-self:flex-end; margin-bottom:15px"
              @click="step.loras.splice(li, 1)"
            >Remove</button>
          </div>
          <button class="small secondary" style="margin-top:6px" @click="step.loras.push({ name: '', weight: 1.0 })">+ Add always-on LoRA</button>
          <p v-if="!lorasForStep(si).length" class="hint">No LoRAs registered for this model's architecture — see the Components page.</p>
        </div>

        <p class="hint">
          Video step is always last — no review loop; use ↻ Redo on the run view to roll extra takes.
          Leave width/height blank to match the input image's aspect ratio (fitted to the model's
          pixel budget); text-to-video falls back to the defaults shown.
          Input: previous step's accepted image → uploaded references
          ({{ archMeta[stepArch(si)]?.referenceToVideo ? 'reference-to-video when the Ref2VA model is set, else first-frame' : 'first reference as first-frame' }})
          → text-to-video.
        </p>
      </template>

      <!-- ── Review (generate and upscale steps only; hidden when review is globally disabled) ── -->
      <div v-if="step.type !== 'video' && config.reviewEnabled !== false" class="review-block">
        <strong>Review</strong>
        <div class="row">
          <label>Max iterations
            <input type="number" v-model.number="step.maxIterations" min="1" placeholder="3">
          </label>
          <label>Grace period (s)
            <input type="number" v-model.number="step.gracePeriod" min="0" placeholder="10">
          </label>
        </div>
        <label class="checkbox-label">
          <input type="checkbox" v-model="step.humanReview"> Require human review
        </label>
      </div>
    </div>

    <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">
      <button class="secondary" @click="addGenerateStep">+ Add generate step</button>
      <button class="secondary" @click="addUpscaleStep">+ Add upscale step</button>
      <button class="secondary" :disabled="hasVideoStep" @click="addVideoStep">
        + Add video step{{ hasVideoStep ? ' (already added)' : '' }}
      </button>
    </div>

    <div class="panel-actions">
      <button class="primary"               @click="save">Save workflow</button>
      <button v-if="workflowId" class="danger" @click="remove">Delete</button>
    </div>
  </div>
</template>

<script setup>
import { reactive, computed, watch, ref, onMounted } from 'vue';
import { SOURCE_LABELS, SIZE_LABELS } from '../picture.js';
import ControlNetCards from './ControlNetCards.vue';
import { controlFromDef, controlToDef, fitsArch, sizeProblem, sameKindFor } from '../controls.js';
import { componentState, scanComponents, saveWorkflow, deleteWorkflow, loadLoras } from '../stores/config.js';

const props = defineProps({
  workflowId: { type: String, default: null },
  workflow:   { type: Object, default: null },
  config:     { type: Object, default: () => ({}) },
  archMeta:   { type: Object, default: () => ({}) },
  assets:     { type: Object, default: () => ({}) },
});
const emit = defineEmits(['saved', 'deleted']);

const upscaleModels = computed(() => {
  const list = props.assets?.comfyui?.upscaleModels;
  return Array.isArray(list) ? list : [];
});

const loraRegistry = ref({});
onMounted(() => scanComponents().catch(() => {}));
onMounted(async () => { loraRegistry.value = await loadLoras().catch(() => ({})); });

function lorasForStep(si) {
  const arch = stepArch(si);
  return Object.values(loraRegistry.value).filter(l => l.architecture === arch);
}

// A step after the first builds on the one before it unless told otherwise.
function blankGenerateStep(later = false) {
  return {
    type: 'generate',
    modelId: '', sizeFrom: 'auto', width: '', height: '', steps: '', cfgScale: '', guidance: '',
    sampler: '', scheduler: '', negativePrompt: '', refinerSwitchAt: '',
    maxIterations: '', humanReview: false, gracePeriod: '',
    imageMode: later ? 'init-image' : 'txt2img', pictureSource: '', imageDenoise: '', adapterModel: '', adapterWeight: '',
    loras: [], llmLoras: false,
    controls: [], swapped: '',
  };
}

function blankUpscaleStep() {
  return {
    type: 'upscale', upscaleType: 'model',
    upscaleModel: '', factor: 4,
    modelId: '', scale: 2, denoise: 0.35, steps: '', cfgScale: '', sampler: '', scheduler: '',
    maxIterations: '', humanReview: false, gracePeriod: '',
  };
}

function blankVideoStep() {
  return {
    type: 'video',
    modelId: '', width: '', height: '', duration: '', fps: '', steps: '', guidance: '', cfgScale: '', negativePrompt: '',
    loras: [],
  };
}

// Resolve the effective fps for a video step (entered value → arch default → 24)
function effectiveFps(step) {
  if (step.fps !== '') return Number(step.fps);
  return modelDefaults(step.modelId)?.fps ?? 24;
}

// Convert stored frames to display seconds (round to 1 decimal)
function framesToSeconds(frames, fps) {
  return Math.round((frames / fps) * 10) / 10;
}

// Convert entered seconds to frames (no rounding to arch multiples — builder handles that)
function secondsToFrames(seconds, fps) {
  return Math.max(1, Math.round(seconds * fps));
}

function stepFromDef(s) {
  if (s.type === 'upscale') {
    return {
      type:         'upscale',
      upscaleType:  s.upscaleType  ?? 'model',
      upscaleModel: s.upscaleModel ?? '',
      factor:       s.factor       ?? 4,
      modelId:      s.modelId      ?? '',
      scale:        s.scale        ?? 2,
      denoise:      s.denoise      ?? 0.35,
      steps:        s.steps        ?? '',
      cfgScale:     s.cfgScale     ?? '',
      sampler:      s.sampler      ?? '',
      scheduler:    s.scheduler    ?? '',
      maxIterations: s.review?.maxIterations ?? '',
      humanReview:   s.review?.humanReview   ?? false,
      gracePeriod:   s.review?.gracePeriod   ?? '',
    };
  }
  if (s.type === 'video') {
    const fps     = s.params?.fps ?? null;
    const frames  = s.params?.frames ?? null;
    const arch    = props.config.models?.[s.modelId]?.architecture;
    const defFps  = modelDefaults(s.modelId)?.fps ?? 24;
    const duration = frames != null ? framesToSeconds(frames, fps ?? defFps) : '';
    return {
      type:     'video',
      modelId:  s.modelId              ?? '',
      width:    s.params?.width        ?? '',
      height:   s.params?.height       ?? '',
      duration,
      fps:      fps                    ?? '',
      steps:    s.params?.steps        ?? '',
      guidance: s.params?.guidance     ?? '',
      cfgScale: s.params?.cfgScale     ?? '',
      negativePrompt: s.params?.negativePrompt ?? '',
      loras:    (s.loras ?? []).map(l => ({ ...l })),
    };
  }
  // Unified image mode: chain strategy takes priority over reference strategy
  const chainMode    = s.chainStrategy?.mode;
  const fallbackMode = s.referenceStrategy?.diffusion?.mode
    ?? s.referenceStrategy?.diffusion?.many?.mode  // back-compat
    ?? s.referenceStrategy?.diffusion?.one?.mode   // back-compat
    ?? 'txt2img';
  return {
    type:           'generate',
    modelId:        s.modelId              ?? '',
    sizeFrom:       s.params?.width || s.params?.height ? 'fixed' : s.sizeFrom ?? 'auto',
    width:          s.params?.width        ?? '',
    height:         s.params?.height       ?? '',
    steps:          s.params?.steps        ?? '',
    cfgScale:       s.params?.cfgScale     ?? '',
    guidance:       s.params?.guidance     ?? '',
    sampler:        s.params?.sampler      ?? '',
    scheduler:      s.params?.scheduler    ?? '',
    negativePrompt: s.params?.negativePrompt ?? '',
    refinerSwitchAt: s.params?.refinerSwitchAt ?? '',
    imageMode:         chainMode ?? fallbackMode,
    pictureSource:     s.pictureSource ?? '',
    // A later step runs on its chain settings; the references' denoise is only a copy.
    imageDenoise:      (s.chainStrategy ? s.chainStrategy.denoise
                       : s.referenceStrategy?.diffusion?.denoise
                       ?? s.referenceStrategy?.diffusion?.one?.denoise   // back-compat
                       ?? s.referenceStrategy?.diffusion?.many?.denoise) // back-compat
                       ?? '',
    maxIterations:   s.review?.maxIterations ?? '',
    humanReview:     s.review?.humanReview   ?? false,
    gracePeriod:     s.review?.gracePeriod   ?? '',
    loras:           (s.loras ?? []).map(l => ({ ...l })),
    llmLoras:        s.llmLoras ?? false,
    adapterModel:    s.adapter?.model  ?? '',
    adapterWeight:   s.adapter?.weight ?? '',
    controls:        (s.controls ?? []).map(controlFromDef),
    swapped:         '',
  };
}

const form = reactive({ label: '', steps: [blankGenerateStep()] });

watch(() => props.workflow, wf => {
  if (!wf) { form.label = ''; form.steps = [blankGenerateStep()]; return; }
  form.label = wf.label ?? '';
  form.steps = (wf.steps ?? []).map(stepFromDef);
  if (!form.steps.length) form.steps = [blankGenerateStep()];
}, { immediate: true });

function stepArch(si) {
  const modelId = form.steps[si]?.modelId;
  return modelId ? (props.config.models?.[modelId]?.architecture ?? '') : '';
}

// Arch defaults, adjusted for the model's weights (same rule as getDefaults in src/workflows)
function modelDefaults(modelId) {
  const m    = props.config.models?.[modelId];
  const meta = props.archMeta[m?.architecture];
  if (!meta) return null;
  const file = m?.unetName || m?.checkpoint;
  const hit  = file && meta.variants?.find(v => new RegExp(v.match, 'i').test(file));
  return { ...meta.defaults, ...(hit ? hit.defaults : {}) };
}

function stepDefaults(si) { return modelDefaults(form.steps[si]?.modelId); }

function archDefault(si, key) {
  const d = stepDefaults(si);
  return d?.[key] != null ? String(d[key]) : 'default';
}

// Default clip length in seconds, derived from the arch's frames/fps defaults
function archDefaultDuration(si) {
  const d = stepDefaults(si);
  return d?.frames && d?.fps ? String(framesToSeconds(d.frames, d.fps)) : 'default';
}

// A turbo / distilled LoRA on the model lowers the default to its trained step count
function videoStepsPlaceholder(si) {
  const m = props.config.models?.[form.steps[si]?.modelId];
  if (m?.distilledLoraName) {
    if (m.architecture === 'minimaxh3') return `${/(\d+)[-_]?steps?/i.exec(m.distilledLoraName)?.[1] ?? 8} (turbo)`;
    if (m.architecture === 'wanvideo')  return '4 (turbo)';
    if (m.architecture === 'ltxvideo' && m.samplingMode !== 'full') return '8 (distilled)';
  }
  return archDefault(si, 'steps');
}

// Which picture a later step works from: the previous result unless chosen otherwise.
// Adapter takes both, where it can read more than one (same rules as src/lib/picture.js).
function pictureOptions(si) {
  const both = form.steps[si].imageMode === 'adapter' && !props.archMeta[stepArch(si)]?.singleAdapterImage;
  return ['previous', 'reference', ...(both ? ['both'] : [])];
}

function pictureSource(si) {
  const options = pictureOptions(si);
  const chosen  = form.steps[si].pictureSource;
  return options.includes(chosen) ? chosen : options.includes('both') ? 'both' : 'previous';
}

const sizeOptions = si => ['auto', 'fixed', 'picture', ...(si > 0 ? ['previous'] : []), 'default'];

// Pictures come in any shape; what that does to the image depends on how they are used.
function sizeHint(si) {
  const step = form.steps[si];
  if (step.imageMode === 'init-image') return 'The image keeps the shape of the picture it starts from. For an uploaded picture, width and height set how large it gets.';
  const control = step.controls.some(c => c.model && !['draft', 'off'].includes(c.picture));
  const other   = si > 0 ? "the previous step's result" : "the model's own size";
  return {
    auto:     control ? `Takes the shape of the ControlNet picture. Without one: ${other}.` : si > 0 ? "Takes the shape of the previous step's result." : "The model's own size. A ControlNet in this step gives it the shape of its picture.",
    fixed:    control ? 'Pictures of another shape are fitted, see the ControlNets below. If you leave width or height blank, it follows from the shape of the picture.' : (si > 0 ? "If you leave width or height blank, it follows from the shape of the previous step's result." : 'Enter both.'),
    picture:  "Takes the shape of the uploaded picture, also when only the LLM or an adapter looks at it. Without one: the model's own size.",
    previous: "Takes the shape of the previous step's result. Pictures of another shape are fitted, see the ControlNets below.",
    default:  'Always the size the model is made for. Pictures of another shape are fitted.',
  }[step.sizeFrom];
}

const amountHint = si => ({
  'init-image': ' A lower denoise keeps more of the picture.',
  adapter:      ' The adapter copies its style or subject, not the layout.',
}[form.steps[si].imageMode] ?? '');

function pictureHint(si) {
  const ignore = form.steps[si].imageMode === 'txt2img';
  if (si === 0) return ignore ? 'Draws from the prompt. ControlNets below take their own pictures.' : 'Uses the picture you upload in the prompt bar. Without one it draws from the prompt only.' + amountHint(si);
  if (ignore) return "This step does not build on the step before it: it draws from the prompt only. Pick a mode to pass the previous step's result on.";
  const end = ' You can change this for a single session in the run view.';
  return {
    previous:  "Builds on the previous step's result. Uploaded pictures are not drawn from in this step.",
    reference: "Goes back to your uploaded picture and skips the previous step's result. If you upload none, the previous result is used.",
    both:      "Shows the model the previous step's result and your uploaded pictures together.",
  }[pictureSource(si)] + amountHint(si) + end;
}

// Both are part of the LLM writing the prompt, so they need it switched on in Settings.
const llmExtras = computed(() => props.config.llmExtras !== false && props.config.promptRefinement !== false);

const adapterFile = si => props.archMeta[stepArch(si)]?.adapterFile ?? null;
const adaptersFor = si => Object.values(componentState.adapters).filter(a => a.architecture === stepArch(si));

// A step keeps its ControlNets and adapter when the model changes: files that do not fit the
// new one are replaced with the same kind made for it.
function onModelChange(si) {
  const step  = form.steps[si];
  const model = props.config.models?.[step.modelId];
  const swaps = [];
  for (const c of step.controls) {
    const entry = componentState.controlNets[c.model];
    if (!entry || (fitsArch(entry, model?.architecture, componentState.kinds) && !sizeProblem(entry, model))) continue;
    const other = sameKindFor(entry, model, componentState);
    if (other) { c.model = other.filename; c.preprocessor = ''; swaps.push(other.label); }
  }
  if (adapterFile(si) && !adaptersFor(si).some(a => a.filename === step.adapterModel)) step.adapterModel = adaptersFor(si)[0]?.filename ?? '';
  step.swapped = swaps.length ? `Changed to the files for this model: ${swaps.join(', ')}.` : '';
}

function archCap(si, name) {
  return !!props.archMeta[stepArch(si)]?.capabilities?.[name];
}

function capsForModel(modelId) {
  const arch = props.config.models?.[modelId]?.architecture;
  return props.archMeta[arch]?.capabilities ?? {};
}

function archField(si, name) {
  return !!props.archMeta[stepArch(si)]?.fields?.[name];
}

function showCfg(si)      { return archField(si, 'cfgScale'); }
function showGuidance(si) { return archField(si, 'guidance'); }
function showNegative(si) { return archField(si, 'negativePrompt'); }

function insertBeforeVideo(step) {
  const vi = form.steps.findIndex(s => s.type === 'video');
  if (vi === -1) form.steps.push(step);
  else           form.steps.splice(vi, 0, step);
}
function addGenerateStep() { insertBeforeVideo(blankGenerateStep(form.steps.some(s => s.type !== 'video'))); }
function addUpscaleStep()  { insertBeforeVideo(blankUpscaleStep()); }
function addVideoStep()    { form.steps.push(blankVideoStep()); }
function removeStep(si)    { form.steps.splice(si, 1); }

const hasVideoStep = computed(() => form.steps.some(s => s.type === 'video'));

const videoModels = computed(() =>
  Object.entries(props.config.models ?? {})
    .filter(([, m]) => props.archMeta[m.architecture]?.videoArch)
    .map(([id, m]) => ({ id, label: m.label || id }))
);

// The step's always-on LoRAs as saved: { loras } or nothing.
function lorasOut(s) {
  const loras = (s.loras ?? []).filter(l => l.name).map(l => ({ name: l.name, weight: Number(l.weight) || 1.0 }));
  return loras.length ? { loras } : {};
}

async function save() {
  if (!form.label.trim()) return alert('Enter a name for this workflow.');
  if (!form.steps.length) return alert('Add at least one step.');

  if (form.steps.some(s => s.type === 'generate' && !s.modelId)) {
    return alert('Select a model for every generate step.');
  }
  if (form.steps.some(s => s.type === 'upscale' && s.upscaleType === 'model' && !s.upscaleModel)) {
    return alert('Select an upscale model for every model upscale step.');
  }
  if (form.steps.some(s => s.type === 'upscale' && s.upscaleType === 'hires' && !s.modelId)) {
    return alert('Select a model for every hires upscale step.');
  }
  if (form.steps.some(s => s.type === 'video' && !s.modelId)) {
    return alert('Select a video model for the video step.');
  }
  for (const [si, s] of form.steps.entries()) {
    if (s.type !== 'generate' || !archCap(si, 'controlNet')) continue;
    for (const c of s.controls) {
      if (!c.model) return alert(`Step ${si + 1}: pick a file for every ControlNet, or remove it.`);
      const entry = componentState.controlNets[c.model];
      if (entry && !fitsArch(entry, stepArch(si), componentState.kinds)) return alert(`Step ${si + 1}: "${entry.label}" does not work with this step's model. Pick another ControlNet or remove it.`);
      if (c.picture === 'saved' && !c.image) return alert(`Step ${si + 1}: choose the picture for "${entry?.label ?? c.model}".`);
    }
  }
  const videoIdx = form.steps.findIndex(s => s.type === 'video');
  if (videoIdx !== -1 && videoIdx !== form.steps.length - 1) {
    return alert('The video step must be the last step in the workflow.');
  }

  const steps = form.steps.map((s, si) => {
    const review = {
      ...(s.maxIterations !== '' && { maxIterations: Number(s.maxIterations) }),
      ...(s.gracePeriod   !== '' && { gracePeriod:   Number(s.gracePeriod) }),
      humanReview: s.humanReview,
    };

    if (s.type === 'upscale') {
      if (s.upscaleType === 'hires') {
        return {
          type: 'upscale', upscaleType: 'hires',
          modelId:  s.modelId,
          scale:    s.scale ?? 2,
          denoise:  s.denoise !== '' ? Number(s.denoise) : undefined,
          ...(s.steps    !== '' && { steps:    Number(s.steps) }),
          ...(s.cfgScale !== '' && { cfgScale: Number(s.cfgScale) }),
          ...(s.sampler            && { sampler:    s.sampler }),
          ...(s.scheduler          && { scheduler:  s.scheduler }),
          review,
        };
      }
      return {
        type: 'upscale', upscaleType: 'model',
        upscaleModel: s.upscaleModel,
        factor:       s.factor ?? 4,
        review,
      };
    }

    if (s.type === 'video') {
      const frames = s.duration !== '' ? secondsToFrames(Number(s.duration), effectiveFps(s)) : null;
      return {
        type:    'video',
        modelId: s.modelId,
        params: {
          ...(s.width    !== '' && { width:    Number(s.width) }),
          ...(s.height   !== '' && { height:   Number(s.height) }),
          ...(frames     != null && { frames }),
          ...(s.fps      !== '' && { fps:      Number(s.fps) }),
          ...(s.steps    !== '' && { steps:    Number(s.steps) }),
          ...(s.guidance !== '' && { guidance: Number(s.guidance) }),
          ...(s.cfgScale !== '' && { cfgScale: Number(s.cfgScale) }),
          ...(s.negativePrompt?.trim() && { negativePrompt: s.negativePrompt.trim() }),
        },
        ...(capsForModel(s.modelId).lora && lorasOut(s)),
      };
    }

    const caps = capsForModel(s.modelId);
    // Fall back to txt2img if the chosen mode requires a capability the model lacks
    const imageMode = s.imageMode === 'adapter' && !caps.adapter ? 'txt2img' : (s.imageMode || 'txt2img');

    const ownSize   = s.sizeFrom === 'fixed' || imageMode === 'init-image';

    // Chain strategy (only meaningful when not the first step)
    const chainStrategy = si > 0 ? {
      mode: imageMode,
      ...(imageMode === 'init-image' && s.imageDenoise !== '' && { denoise: Number(s.imageDenoise) }),
    } : undefined;

    return {
      type:    'generate',
      modelId: s.modelId,
      params: {
        ...(ownSize && s.width  !== '' && { width:       Number(s.width) }),
        ...(ownSize && s.height !== '' && { height:      Number(s.height) }),
        ...(s.steps          !== '' && { steps:          Number(s.steps) }),
        ...(s.cfgScale       !== '' && { cfgScale:       Number(s.cfgScale) }),
        ...(s.guidance       !== '' && { guidance:       Number(s.guidance) }),
        ...(s.sampler              && { sampler:         s.sampler }),
        ...(s.scheduler            && { scheduler:       s.scheduler }),
        ...(s.negativePrompt       && { negativePrompt:  s.negativePrompt }),
        ...(s.refinerSwitchAt !== '' && { refinerSwitchAt: Number(s.refinerSwitchAt) }),
      },
      ...(!ownSize && s.sizeFrom !== 'auto' && { sizeFrom: s.sizeFrom }),
      ...(chainStrategy && { chainStrategy }),
      ...(si > 0 && imageMode !== 'txt2img' && { pictureSource: pictureSource(si) }),
      review,
      referenceStrategy: {
        diffusion: {
          mode: imageMode,
          ...(imageMode === 'init-image' && { denoise: Number(s.imageDenoise) || 0.6 }),
        },
      },
      ...(caps.lora && lorasOut(s)),
      llmLoras: caps.lora ? s.llmLoras : false,
      ...(imageMode === 'adapter' && s.adapterModel && adapterFile(si) && { adapter: {
        model: s.adapterModel, ...(s.adapterWeight !== '' && { weight: Number(s.adapterWeight) }),
      } }),
      ...(caps.controlNet && s.controls.length && { controls: s.controls.map(controlToDef) }),
    };
  });

  await saveWorkflow(props.workflowId, { label: form.label.trim(), steps });
  emit('saved');
}

async function remove() {
  if (!confirm(`Delete "${props.workflow?.label}"?`)) return;
  await deleteWorkflow(props.workflowId);
  emit('deleted');
}
</script>
