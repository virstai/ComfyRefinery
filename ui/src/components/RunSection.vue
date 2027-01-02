<template>
  <div id="run-section" style="display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden">
    <div class="pipeline-area">
      <!-- Left: step grids -->
      <div class="pipeline-grids">
        <!-- Status box -->
        <div v-if="status || sessionTime" id="status-bar">
          <span id="status-text">{{ status }}</span>
          <span v-if="iterBadge" id="iteration-badge">{{ iterBadge }}</span>
          <span v-if="sessionTime" class="run-time" :title="TIME_HINT">Total {{ sessionTime }}</span>
        </div>
        <div
          v-for="step in steps"
          :key="step.index"
          class="step-group"
        >
          <div :class="['step-label', `type-${step.type}`]">
            <span class="step-type-badge">{{ step.type }}</span>
            {{ step.label || step.type }}
            <span v-if="stepTime(step)" class="run-time" :title="TIME_HINT">{{ stepTime(step) }}</span>
            <span v-if="canRerun" class="step-actions">
              <button class="step-action-btn" :title="step.type === 'video' ? 'New take using the previous step\'s selected image — nothing else is regenerated' : 'Generate a fresh variant of just this step — later steps are not run'" @click.stop="rerunFrom(sessionId, step.index, step.index)">↻ Redo</button>
              <button v-if="step.index < steps.length - 1" class="step-action-btn" title="Regenerate this step from scratch, then run everything after it. To reuse an existing image instead, click it and press “Use for … step”." @click.stop="rerunFrom(sessionId, step.index)">▶ From here</button>
            </span>
          </div>
          <!-- Picture this step works from: adjustable between runs -->
          <div v-if="showPicture(step)" class="picture-row" :title="running ? 'Can be changed when the run is finished' : 'Applies to this session, from the next ↻ Redo, ▶ From here or Continue. Edit the workflow to change it for good.'">
            <label v-if="step.picture.later">Picture
              <select :value="step.picture.source" :disabled="running" @change="savePicture(step, { source: $event.target.value })">
                <option v-for="o in step.picture.options" :key="o" :value="o">{{ SOURCE_LABELS[o] }}{{ o === 'reference' && !genState.references.length ? ' (none uploaded)' : '' }}</option>
              </select>
            </label>
            <span v-else>Picture: uploaded picture</span>
            <label v-if="step.picture.amountLabel">{{ step.picture.amountLabel }}
              <input type="number" :min="step.picture.min" :max="step.picture.max" step="0.05" :value="step.picture.amount" :disabled="running" @change="savePicture(step, { amount: $event.target.value }, $event.target)">
            </label>
          </div>
          <div v-for="c in sessionId ? step.picture?.controls ?? [] : []" :key="c.index" class="picture-row" :title="running ? 'Can be changed when the run is finished' : 'Applies to this session, from the next ↻ Redo, ▶ From here or Continue. Edit the workflow to change it for good.'">
            <label>ControlNet {{ c.label }}
              <select :value="c.source" :disabled="running" @change="savePicture(step, { control: c.index, source: $event.target.value })">
                <option v-for="o in c.options" :key="o" :value="o">{{ CONTROL_SOURCES[o] }}{{ o === 'upload' ? ` (${c.slotLabel})` : '' }}</option>
              </select>
            </label>
            <label v-if="c.source !== 'off'">Strength
              <input type="number" min="0" max="2" step="0.05" :value="c.strength" :disabled="running" @change="savePicture(step, { control: c.index, strength: $event.target.value }, $event.target, c.strength)">
            </label>
            <label v-if="!['off', 'draft'].includes(c.source)" title="When the picture has another shape than the image">Fit
              <select :value="c.fit" :disabled="running" @change="savePicture(step, { control: c.index, fit: $event.target.value })">
                <option v-for="f in c.fits" :key="f" :value="f">{{ FIT_LABELS[f] }}</option>
              </select>
            </label>
          </div>
          <div v-if="sessionId && step.picture?.size" class="picture-row" :title="running ? 'Can be changed when the run is finished' : 'What decides the size of the image. Applies to this session, from the next run of this step.'">
            <label>Image size
              <select :value="step.picture.size.value" :disabled="running" @change="savePicture(step, { size: $event.target.value })">
                <option v-for="o in step.picture.size.options" :key="o" :value="o">{{ o === 'fixed' ? `${step.picture.size.width ?? 'auto'}×${step.picture.size.height ?? 'auto'} (workflow)` : SIZE_LABELS[o] }}</option>
              </select>
            </label>
          </div>
          <button v-if="sessionId && step.picture?.changed" class="step-action-btn" style="margin:-4px 0 10px" :disabled="running" @click="savePicture(step, {})">Reset to workflow</button>
          <!-- Steering for the next take: a reaction to what the earlier steps produced -->
          <div v-if="step.type === 'video' && sessionId" class="steering-block">
            <textarea
              class="steering-input" rows="2" :disabled="running"
              :value="step.steering || ''"
              placeholder="Steer the next take: framing, camera moves, pacing, sound… saved when you click away; used by ↻ Redo and ▶ From here"
              @change="saveSteering(step, $event.target.value)"
            ></textarea>
          </div>
          <!-- Legacy video step (no persisted takes): clickable thumbnail → pins into detail pane -->
          <template v-if="step.type === 'video' && !step.iterations.length">
            <div
              v-if="step.videoUrl"
              :class="['video-output', { selected: isPinnedStep(step.index) }]"
              @click="onVideoClick(step.index)"
              title="Click to view in detail pane"
            >
              <video :src="step.videoUrl" loop muted style="max-width:100%;border-radius:4px;pointer-events:none"></video>
            </div>
            <div v-else style="font-size:11px;color:var(--muted);padding:4px 0">
              <template v-if="step.progress > 0">
                Generating… {{ step.progress }}%
                <div class="video-progress-bar">
                  <div class="video-progress-fill" :style="{ width: step.progress + '%' }"></div>
                </div>
              </template>
              <template v-else>
                {{ step.status || 'Waiting…' }}
              </template>
            </div>
          </template>

          <!-- Iteration / take card grid -->
          <template v-else>
            <div v-if="!step.iterations.length" style="font-size:11px;color:var(--muted);padding:4px 0">
              Waiting…
            </div>
            <div v-else class="iter-grid">
              <IterationCard
                v-for="it in step.iterations"
                :key="it.n"
                :iteration="it"
                :selected="isPinned(step.index, it.n)"
                :is-output="isOutputCard(step, it)"
                @open="onCardClick(step.index, it.n)"
              />
            </div>
          </template>
        </div>
      </div>

      <!-- Right: detail pane -->
      <DetailPane
        ref="detailPane"
        :steps="steps"
        :running="running"
        :session-id="sessionId"
        @unpinned="onDetailUnpinned"
        @pinned="key => { pinnedKey = key; }"
      />
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { sumTimings, timingText } from '../timing.js';
import IterationCard from './IterationCard.vue';
import DetailPane   from './DetailPane.vue';
import { genState, rerunFrom, setStepPicture, setStepSteering } from '../stores/generate.js';
import { SOURCE_LABELS, SIZE_LABELS } from '../picture.js';
import { CONTROL_SOURCES, FIT_LABELS } from '../controls.js';

const showPicture = step => !!props.sessionId && !!step.picture?.mode && (step.picture.later || genState.references.length > 0);

async function savePicture(step, choice, input = null, before = step.picture.amount) {
  try {
    await setStepPicture(props.sessionId, step.index, choice);
    genState.status = Object.keys(choice).length
      ? `Step ${step.index + 1} changed — press ↻ Redo or ▶ From here to try it`
      : `Step ${step.index + 1} is back to the workflow's settings`;
  } catch (e) {
    if (input) input.value = before;
    genState.status = `Error: ${e.message}`;
  }
}

async function saveSteering(step, text) {
  try {
    await setStepSteering(props.sessionId, step.index, text.trim());
    genState.status = text.trim() ? `Steering saved for step ${step.index + 1}` : `Steering cleared for step ${step.index + 1}`;
  } catch (e) {
    genState.status = `Error: ${e.message}`;
  }
}

const props = defineProps({
  steps:     { type: Array,   default: () => [] },
  status:    { type: String,  default: '' },
  iterBadge: { type: String,  default: '' },
  sessionId: { type: String,  default: null },
  running:   { type: Boolean, default: false },
});

// ── Times ─────────────────────────────────────────────────────────────────────
const TIME_HINT = 'Time spent generating, all tries included. Loading a model counts towards the side that loads it. Waiting for your review does not count.';

const now = ref(Date.now());
let ticker = null;
watch(() => props.running, on => {
  clearInterval(ticker);
  if (on) { now.value = Date.now(); ticker = setInterval(() => { now.value = Date.now(); }, 1000); }
}, { immediate: true });
onBeforeUnmount(() => clearInterval(ticker));

const timeOf      = iterations => timingText(sumTimings(iterations, props.running ? now.value : null));
const stepTime    = step => timeOf(step.iterations);
const sessionTime = computed(() => timeOf(props.steps.flatMap(s => s.iterations)));

const detailPane = ref(null);
const pinnedKey  = ref(null); // { stepIndex, iterN } or null

const canRerun = computed(() => !!props.sessionId && !props.running);

// The variant that feeds the next step: the selected one, else the latest.
// Only badge it once there is an actual choice to make.
function isOutputCard(step, it) {
  if (step.iterations.length < 2) return false;
  const effective = step.selectedIteration ?? step.iterations.length;
  return it.n === effective && !!it.verdict;
}

function isPinned(stepIndex, iterN) {
  return pinnedKey.value?.stepIndex === stepIndex && pinnedKey.value?.iterN === iterN;
}

function isPinnedStep(stepIndex) {
  return pinnedKey.value?.stepIndex === stepIndex && pinnedKey.value?.iterN == null;
}

function onCardClick(stepIndex, iterN) {
  if (isPinned(stepIndex, iterN)) {
    pinnedKey.value = null;
    detailPane.value?.unpin();
  } else {
    pinnedKey.value = { stepIndex, iterN };
    detailPane.value?.pin(stepIndex, iterN);
  }
}

function onVideoClick(stepIndex) {
  if (isPinnedStep(stepIndex)) {
    pinnedKey.value = null;
    detailPane.value?.unpin();
  } else {
    pinnedKey.value = { stepIndex, iterN: null };
    detailPane.value?.pinStep(stepIndex);
  }
}

// Clear pin when session changes
watch(() => props.sessionId, () => {
  pinnedKey.value = null;
  detailPane.value?.unpin();
});

function onDetailUnpinned() {
  pinnedKey.value = null;
}

// Auto-pin to human-pending or accepted-pending iteration when not already pinned
watch(
  () => {
    for (const step of props.steps) {
      const it = step.iterations.find(it => it.humanPending || it.acceptedPending);
      if (it) return { stepIndex: step.index, iterN: it.n };
    }
    return null;
  },
  pending => {
    if (pending && !pinnedKey.value) {
      pinnedKey.value = pending;
      detailPane.value?.pin(pending.stepIndex, pending.iterN);
    }
  },
  { immediate: true }
);

// Clear stale pinnedKey when the pinned iteration no longer exists in steps
watch(
  () => props.steps,
  () => {
    if (!pinnedKey.value) return;
    const step = props.steps[pinnedKey.value.stepIndex];
    const iterExists = step?.iterations.some(it => it.n === pinnedKey.value.iterN);
    if (!iterExists) {
      pinnedKey.value = null;
      detailPane.value?.unpin();
    }
  },
  { deep: true }
);
</script>

<style scoped>
.step-label.type-video { border-left-color: #7c3aed; }

.video-progress-bar {
  height: 4px;
  background: var(--border, #333);
  border-radius: 2px;
  margin-top: 4px;
}
.video-progress-fill {
  height: 100%;
  background: #7c3aed;
  border-radius: 2px;
  transition: width 0.3s;
}

.run-time {
  font-size: 11px;
  font-weight: 400;
  text-transform: none;
  letter-spacing: normal;
  color: var(--muted);
}
#status-bar .run-time { margin-left: auto; text-align: right; }

.picture-row {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px;
  margin: -2px 0 10px; font-size: 12px; color: var(--muted);
}
.picture-row label { display: flex; flex-direction: row; align-items: center; gap: 6px; margin: 0; }
.picture-row select, .picture-row input {
  width: auto; padding: 4px 6px; font-size: 12px; border-radius: 4px;
  background: var(--surface2); border: 1px solid var(--border); color: var(--text);
}
.picture-row input { width: 64px; }

.step-actions {
  margin-left: auto;
  display: inline-flex;
  gap: 6px;
}
.step-action-btn {
  font-size: 10px;
  text-transform: none;
  letter-spacing: normal;
  padding: 1px 8px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--muted);
  cursor: pointer;
  transition: color .15s, border-color .15s;
}
.step-action-btn:hover {
  color: var(--accent);
  border-color: var(--accent);
}

.video-output {
  padding: 4px 0;
  cursor: pointer;
  border-radius: 4px;
  outline: 2px solid transparent;
  transition: outline-color 0.15s;
}
.video-output.selected {
  outline-color: var(--accent, #7c3aed);
}
.video-output:hover {
  outline-color: color-mix(in srgb, var(--accent, #7c3aed) 50%, transparent);
}
</style>
