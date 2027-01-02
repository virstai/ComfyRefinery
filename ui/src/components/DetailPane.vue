<template>
  <div class="pipeline-detail">
    <div class="detail-pane-header">
      <template v-if="displayed">
        <div class="detail-pane-titles">
          <div class="detail-pane-title">{{ displayed.isVideo ? 'Video Output' : `Iteration #${displayed.iteration.n}` }}</div>
          <div class="detail-pane-subtitle" :title="displayed.stepLabel">{{ displayed.stepLabel }}</div>
        </div>
      </template>
      <template v-else>
        <div class="detail-pane-title" style="flex:1">Detail</div>
      </template>

      <div v-if="canNavigate" class="detail-nav">
        <button class="detail-nav-btn" :disabled="!hasPrev" title="Previous variant (←)" @click="navigate(-1)">‹</button>
        <button class="detail-nav-btn" :disabled="!hasNext" title="Next variant (→)" @click="navigate(1)">›</button>
      </div>

      <div
        class="active-badge"
        :class="pinnedKey ? 'is-pinned' : 'is-active'"
        @click="unpin"
        :title="pinnedKey ? 'Click to follow active iteration' : 'Auto-following active iteration'"
      >
        <span class="active-badge-dot"></span>
        {{ pinnedKey ? 'Pinned' : 'Active' }}
      </div>
    </div>

    <div class="detail-pane-body">
      <div v-if="!displayed" class="detail-pane-empty">
        {{ running ? 'Waiting for first iteration…' : 'No iteration selected' }}
      </div>

      <template v-else-if="displayed.isVideo">
        <!-- Video step -->
        <div class="detail-image-wrap">
          <video
            v-if="displayed.videoUrl"
            :src="displayed.videoUrl"
            controls loop
            style="width:100%;border-radius:4px"
          ></video>
          <div v-else class="detail-image-placeholder">
            Generating… {{ displayed.progress || 0 }}%
            <div v-if="displayed.progress > 0" class="detail-progress-overlay">
              <div class="detail-progress-fill" :style="{ width: displayed.progress + '%' }"></div>
            </div>
          </div>
        </div>
        <div class="detail-info">
          <div class="detail-field">
            <label>Status</label>
            <div class="val">
              <span v-if="displayed.videoUrl" class="verdict accept">Complete</span>
              <span v-else class="iter-status">Generating…</span>
            </div>
          </div>
          <div v-if="displayed.progress > 0 && !displayed.videoUrl" class="detail-field">
            <label>Progress</label>
            <div class="progress-bar" style="height:4px">
              <div class="fill" :style="{ width: displayed.progress + '%' }"></div>
            </div>
          </div>
        </div>
      </template>

      <template v-else>
        <!-- Iteration (image or video take) -->
        <div class="detail-image-wrap">
          <video
            v-if="displayed.iteration.videoUrl"
            :src="displayed.iteration.videoUrl"
            controls loop
            style="width:100%;border-radius:4px"
          ></video>
          <img
            v-else-if="displayed.iteration.imageUrl"
            :src="displayed.iteration.imageUrl"
            :alt="`Iteration ${displayed.iteration.n}`"
          >
          <div v-else class="detail-image-placeholder">
            {{ displayed.iteration.status || 'Waiting…' }}
            <div v-if="showProgress" class="detail-progress-overlay">
              <div class="detail-progress-fill" :style="{ width: displayed.iteration.progress + '%' }"></div>
            </div>
          </div>
        </div>

        <!-- Info -->
        <div class="detail-info">
          <!-- Verdict / status -->
          <div class="detail-field">
            <label>Status</label>
            <div class="val">
              <span
                v-if="displayed.iteration.verdict"
                class="verdict"
                :class="displayed.iteration.verdict.toLowerCase()"
              >{{ displayed.iteration.verdict }}</span>
              <span v-else class="iter-status">{{ displayed.iteration.status || '—' }}</span>
            </div>
          </div>

          <!-- Progress bar while generating -->
          <div v-if="showProgress" class="detail-field">
            <label>Progress</label>
            <div class="progress-bar" style="height:4px">
              <div class="fill" :style="{ width: displayed.iteration.progress + '%' }"></div>
            </div>
          </div>

          <!-- Prompt -->
          <div class="detail-field">
            <label>Prompt</label>
            <div class="val">{{ displayPrompt }}</div>
          </div>

          <!-- Seed -->
          <div v-if="displayed.iteration.seed != null" class="detail-field">
            <label>Seed</label>
            <div class="val">
              {{ displayed.iteration.seed }}
              <button
                v-if="genState.seed !== String(displayed.iteration.seed)" class="secondary small" style="margin-left:8px"
                title="Use this seed for the next runs" @click="genState.seed = String(displayed.iteration.seed)"
              >Use this seed</button>
            </div>
          </div>

          <!-- Picture it was made from -->
          <div v-if="displayed.iteration.pictureUsed" class="detail-field">
            <label>Made from</label>
            <div class="val">{{ pictureUsedText(displayed.iteration.pictureUsed) }}</div>
          </div>

          <!-- Its size, and the pictures exactly as they were used -->
          <div v-if="displayed.iteration.sizeUsed" class="detail-field">
            <label>Size</label>
            <div class="val">{{ sizeUsedText(displayed.iteration.sizeUsed) }}</div>
          </div>
          <div v-if="displayed.iteration.picturesUsed?.length" class="detail-field">
            <label>Pictures used</label>
            <div v-for="(p, i) in displayed.iteration.picturesUsed" :key="i" class="val control-used">
              <a :href="p.url" target="_blank" title="The picture as it was used"><img :key="p.url" :src="p.url" alt="" @error="$event.target.style.display = 'none'"></a>
              <span>{{ pictureLine(p) }}</span>
            </div>
          </div>

          <!-- ControlNets, their pictures and the maps they followed -->
          <div v-if="displayed.iteration.controlsUsed?.length" class="detail-field">
            <label>ControlNets</label>
            <div v-for="(c, i) in displayed.iteration.controlsUsed" :key="i" class="val control-used">
              <a v-if="c.picture" :href="c.picture.url" target="_blank" title="The picture it was given">
                <img :key="c.picture.url" :src="c.picture.url" alt="Its picture" @error="$event.target.style.display = 'none'">
              </a>
              <a v-if="c.mapUrl" :href="c.mapUrl" target="_blank" title="The map it followed">
                <img :key="c.mapUrl" :src="c.mapUrl" alt="Control map" @error="$event.target.style.display = 'none'">
              </a>
              <span>{{ c.label }} · {{ (CONTROL_SOURCES[c.source] ?? c.source).toLowerCase() }}, strength {{ c.strength }}<br v-if="c.picture">{{ fitText(c) }}</span>
            </div>
          </div>

          <!-- Time -->
          <div v-if="displayed.iteration.timings" class="detail-field">
            <label>Time</label>
            <div class="val time-rows">
              <span v-for="r in timingRows(displayed.iteration.timings)" :key="r.label">{{ r.label }} <strong>{{ r.time }}</strong></span>
            </div>
          </div>

          <!-- Applied LoRAs -->
          <div v-if="displayed.iteration.loras?.length" class="detail-field">
            <label>LoRAs</label>
            <div class="val">
              <span v-for="l in displayed.iteration.loras" :key="l.name" class="lora-chip" :class="`lora-chip--${l.source}`">
                {{ l.name }} @ {{ l.weight }}<template v-if="l.source === 'llm'"> · LLM</template>
              </span>
            </div>
          </div>

          <!-- Pose guide -->
          <div v-if="displayed.iteration.poseImageUrl" class="detail-field">
            <label>Pose guide</label>
            <img :src="displayed.iteration.poseImageUrl" alt="Pose skeleton" style="max-width:120px;border-radius:4px">
          </div>

          <!-- Warnings -->
          <div v-if="displayed.iteration.warnings?.length" class="detail-field">
            <label>Warnings</label>
            <div class="val" style="color:var(--warning, #d97706)">
              <div v-for="(w, i) in displayed.iteration.warnings" :key="i">{{ w }}</div>
            </div>
          </div>

          <!-- Review / diagnosis -->
          <div class="detail-field">
            <label>Review</label>
            <div class="val">{{ displayReview }}</div>
          </div>

          <!-- Human feedback (if submitted) -->
          <div v-if="displayed.iteration.humanFeedback" class="detail-field">
            <label>Human feedback</label>
            <div class="val">{{ displayed.iteration.humanFeedback }}</div>
          </div>
        </div>

        <!-- Human review controls -->
        <div v-if="displayed.iteration.humanPending" class="human-review">
          <span class="hr-ai-note">AI: {{ displayed.iteration.aiVerdict }} — {{ displayed.iteration.aiDiagnosis }}</span>
          <textarea
            v-model="feedback"
            class="hr-feedback"
            placeholder="Optional feedback to guide the next iteration…"
            rows="2"
          ></textarea>
          <div class="hr-actions">
            <button class="primary"   :disabled="submitting" @click="submitReview(true)">Accept</button>
            <button class="secondary" :disabled="submitting" @click="submitReview(false)">Reject &amp; continue</button>
          </div>
        </div>

        <!-- Grace period controls -->
        <div v-if="displayed.iteration.acceptedPending" class="human-review">
          <span class="hr-ai-note">
            {{ displayed.iteration.graceMaxIterations
              ? `Max iterations reached — ${displayed.iteration.gracePeriod}s to refuse and keep iterating.`
              : `Accepted — ${displayed.iteration.gracePeriod}s grace period. Refuse to keep iterating.` }}
          </span>
          <div class="hr-actions">
            <button class="danger" :disabled="submitting" @click="refuse">Refuse &amp; continue</button>
          </div>
        </div>

        <!-- Refuse acceptance (post grace period, still ACCEPT) -->
        <div v-else-if="displayed.iteration.verdict === 'ACCEPT' && !displayed.iteration.acceptedPending && !displayed.iteration.videoUrl" class="human-review">
          <div class="hr-actions">
            <button class="secondary" :disabled="submitting" @click="refuse">Refuse acceptance</button>
          </div>
        </div>

        <!-- Variant selection / send downstream -->
        <div v-if="canSendNext || canSelectOutput" class="human-review">
          <span class="hr-ai-note">
            <template v-if="canSendNext">Run the remaining step{{ props.steps.length - displayed.stepIndex > 2 ? 's' : '' }} now with this image as input — nothing before it is regenerated.</template>
            <template v-else>Downstream steps use this variant on the next “Run from here”.</template>
          </span>
          <div class="hr-actions">
            <button v-if="canSendNext" class="primary" :disabled="submitting" @click="sendToNext">▶ Use for {{ nextStepType }} step</button>
            <button v-if="canSelectOutput" class="secondary" :disabled="submitting" @click="selectOutput">Mark as step output only</button>
          </div>
        </div>

        <!-- Ad-hoc video from this image -->
        <div v-if="canMakeVideo" class="human-review">
          <span class="hr-ai-note">Animate this image: adds a video step to this session and runs it now — nothing else is regenerated.</span>
          <textarea v-model="videoSteering" class="steering-input" rows="2" :disabled="submitting" placeholder="Steering notes (optional): framing, camera, pacing, sound…"></textarea>
          <div class="hr-actions">
            <select v-model="videoModelId" :disabled="submitting">
              <option v-for="m in videoModels" :key="m.id" :value="m.id">{{ m.label }}</option>
            </select>
            <button class="secondary" :disabled="submitting || !videoModelId" @click="makeVideo">🎬 Make video</button>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { genState, submitHumanReview, refuseAccepted, selectIteration, rerunFrom, addVideoStep } from '../stores/generate.js';
import { timingRows } from '../timing.js';
import { pictureUsedText, pictureLine, sizeUsedText, fitText } from '../picture.js';
import { CONTROL_SOURCES } from '../controls.js';
import { configState } from '../stores/config.js';

const props = defineProps({
  steps:     { type: Array,   default: () => [] },
  running:   { type: Boolean, default: false },
  sessionId: { type: String,  default: null },
});

// pinnedKey: null = Active mode; { stepIndex, iterN } = Pinned mode
const pinnedKey  = ref(null);
const feedback   = ref('');
const submitting = ref(false);

const emit = defineEmits(['unpinned', 'pinned']);

// Expose pin/unpin/pinStep for RunSection to drive from card/video clicks
defineExpose({ pin, pinStep, unpin });

function pin(stepIndex, iterN) {
  pinnedKey.value = { stepIndex, iterN };
  emit('pinned', { stepIndex, iterN });
}
function pinStep(stepIndex) {
  pinnedKey.value = { stepIndex, iterN: null };
}
function unpin() {
  pinnedKey.value = null;
  emit('unpinned');
}

watch(pinnedKey, () => { feedback.value = ''; });

function videoEntry(step, i) {
  return { isVideo: true, videoUrl: step.videoUrl ?? null, progress: step.progress ?? 0, stepIndex: i, stepLabel: `${step.type} · ${step.label}` };
}

// Active entry: last step that is running or has output (video steps + iteration steps)
const activeEntry = computed(() => {
  for (let i = props.steps.length - 1; i >= 0; i--) {
    const step = props.steps[i];
    if (step.iterations.length) {
      const iter = step.iterations[step.iterations.length - 1];
      return { iteration: iter, stepIndex: i, stepLabel: `${step.type} · ${step.label}` };
    }
    // Legacy video sessions carry only an output URL, no takes
    if (step.type === 'video' && (step.videoUrl || step.progress > 0)) return videoEntry(step, i);
  }
  return null;
});

// Pinned entry: supports both iteration pins (iterN != null) and video step pins (iterN == null)
const pinnedEntry = computed(() => {
  if (!pinnedKey.value) return null;
  const step = props.steps[pinnedKey.value.stepIndex];
  if (!step) return null;
  if (step.type === 'video' && pinnedKey.value.iterN == null) return videoEntry(step, pinnedKey.value.stepIndex);
  const iter = step.iterations.find(it => it.n === pinnedKey.value.iterN);
  if (!iter) return null;
  return { iteration: iter, stepIndex: pinnedKey.value.stepIndex, stepLabel: `${step.type} · ${step.label}` };
});

const displayed = computed(() => pinnedKey.value ? pinnedEntry.value : activeEntry.value);

const showProgress = computed(() => {
  const d = displayed.value;
  if (!d || d.isVideo) return false;
  return d.iteration.progress > 0 && d.iteration.progress < 100;
});

const displayPrompt = computed(() => {
  const it = displayed.value?.iteration;
  return it?.prompt ?? (it?.streamingPrompt || '—');
});

const displayReview = computed(() => {
  const it = displayed.value?.iteration;
  return it?.fullReview ?? it?.diagnosis ?? (it?.streamingReview || '—');
});

// ── Variant navigation ("swipe" between a step's iterations) ─────────────────

const displayedStep = computed(() => {
  const d = displayed.value;
  return d ? props.steps[d.stepIndex] : null;
});

const canNavigate = computed(() =>
  !!displayed.value?.iteration && (displayedStep.value?.iterations.length ?? 0) > 1);
const hasPrev = computed(() => canNavigate.value && displayed.value.iteration.n > 1);
const hasNext = computed(() =>
  canNavigate.value && displayed.value.iteration.n < displayedStep.value.iterations.length);

function navigate(delta) {
  const d = displayed.value;
  const step = displayedStep.value;
  if (!d?.iteration || !step) return;
  const next = d.iteration.n + delta;
  if (next < 1 || next > step.iterations.length) return;
  pin(d.stepIndex, next);
}

function onKeydown(e) {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target?.tagName)) return;
  if (e.key === 'ArrowLeft')  { navigate(-1); e.preventDefault(); }
  if (e.key === 'ArrowRight') { navigate(1);  e.preventDefault(); }
}
onMounted(() => window.addEventListener('keydown', onKeydown));
onUnmounted(() => window.removeEventListener('keydown', onKeydown));

// ── Variant selection ────────────────────────────────────────────────────────

const canSelectOutput = computed(() => {
  const d = displayed.value;
  const step = displayedStep.value;
  if (!props.sessionId || props.running || !d?.iteration || !step) return false;
  if (!d.iteration.verdict || (!d.iteration.imageUrl && !d.iteration.videoUrl)) return false;
  if (step.iterations.length < 2) return false;
  const effective = step.selectedIteration ?? step.iterations.length;
  return d.iteration.n !== effective;
});

async function selectOutput() {
  if (!props.sessionId || !displayed.value) return;
  submitting.value = true;
  try {
    await selectIteration(props.sessionId, displayed.value.stepIndex, displayed.value.iteration.n);
  } catch (e) {
    genState.status = `Error: ${e.message}`;
  } finally {
    submitting.value = false;
  }
}

// ── Ad-hoc video step from any image variant ─────────────────────────────────

const videoModels = computed(() =>
  Object.entries(configState.config.models ?? {})
    .filter(([, m]) => configState.archMeta[m.architecture]?.videoArch)
    .map(([id, m]) => ({ id, label: m.label ?? id })));
const videoModelId = ref(null);
const videoSteering = ref('');
watch(videoModels, list => { if (!list.some(m => m.id === videoModelId.value)) videoModelId.value = list[0]?.id ?? null; }, { immediate: true });

const canMakeVideo = computed(() => {
  const d = displayed.value;
  if (!props.sessionId || props.running || !d?.iteration) return false;
  if (!d.iteration.verdict || !d.iteration.imageUrl) return false;
  return videoModels.value.length > 0;
});

async function makeVideo() {
  const d = displayed.value;
  if (!d || !canMakeVideo.value || !videoModelId.value) return;
  submitting.value = true;
  try {
    await addVideoStep(props.sessionId, { modelId: videoModelId.value, fromStep: d.stepIndex, iteration: d.iteration.n, steering: videoSteering.value.trim() });
  } catch (e) {
    genState.status = `Error: ${e.message}`;
  } finally {
    submitting.value = false;
  }
}

// ── Send a variant into the next step (select + run downstream) ──────────────

const canSendNext = computed(() => {
  const d = displayed.value;
  if (!props.sessionId || props.running || !d?.iteration) return false;
  if (!d.iteration.verdict || !d.iteration.imageUrl) return false; // video takes are terminal
  return d.stepIndex < props.steps.length - 1;
});

const nextStepType = computed(() => {
  const d = displayed.value;
  return (d && props.steps[d.stepIndex + 1]?.type) || 'next';
});

async function sendToNext() {
  const d = displayed.value;
  if (!d || !canSendNext.value) return;
  submitting.value = true;
  try {
    await selectIteration(props.sessionId, d.stepIndex, d.iteration.n);
    await rerunFrom(props.sessionId, d.stepIndex + 1);
  } catch (e) {
    genState.status = `Error: ${e.message}`;
  } finally {
    submitting.value = false;
  }
}


async function submitReview(accept) {
  if (!props.sessionId || !displayed.value) return;
  submitting.value = true;
  try {
    await submitHumanReview(props.sessionId, displayed.value.stepIndex, accept, feedback.value.trim());
    feedback.value = '';
  } finally {
    submitting.value = false;
  }
}

async function refuse() {
  if (!props.sessionId || !displayed.value) return;
  submitting.value = true;
  try {
    await refuseAccepted(props.sessionId, displayed.value.stepIndex, displayed.value.iteration.n);
  } finally {
    submitting.value = false;
  }
}
</script>

<style scoped>
/* Title block owns the flexible space; the nav/badge controls keep a fixed
   right-aligned position instead of having wrapped subtitle text flow under them */
.detail-pane-titles { flex: 1; min-width: 0; }
.detail-pane-titles .detail-pane-subtitle {
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}

.detail-nav {
  display: inline-flex; gap: 4px; flex: 0 0 auto; margin-right: 4px;
}
.detail-nav-btn {
  width: 24px; height: 24px; line-height: 1;
  border-radius: 6px; border: 1px solid var(--border);
  background: var(--surface); color: var(--muted);
  cursor: pointer; font-size: 14px;
}
.detail-nav-btn:hover:not(:disabled) { color: var(--accent); border-color: var(--accent); }
.detail-nav-btn:disabled { opacity: .35; cursor: default; }

.lora-chip {
  display: inline-block; font-size: 10px; padding: 1px 6px; margin: 0 4px 4px 0;
  border-radius: 8px; background: color-mix(in srgb, var(--accent, #7c3aed) 18%, transparent);
}
.lora-chip--llm { background: color-mix(in srgb, #0ea5e9 20%, transparent); }
</style>
