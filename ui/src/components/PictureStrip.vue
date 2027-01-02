<template>
  <div class="pictures">
    <div class="picture-strip">
      <div
        v-for="(r, i) in genState.references" :key="r.filename + i"
        :class="['picture', { open: open === i, unused: !captions[i].length }]"
        :title="captions[i].length ? `Used for: ${captions[i].join(', ')}. Click to change.` : 'This workflow does not use this picture. Click to change what it is for.'"
        @click="open = open === i ? null : i"
      >
        <img :src="pictureUrl(r)" :alt="`Picture ${i + 1}`">
        <span class="picture-caption">{{ captions[i].join(' · ') || 'not used' }}</span>
        <button class="picture-remove" title="Remove" @click.stop="remove(i)">✕</button>
      </div>

      <!-- Pictures the workflow's ControlNets wait for -->
      <div
        v-for="s in waiting" :key="s.slot" class="picture picture-empty"
        :title="`Add the picture for ${s.names.join(', ')} (step ${s.steps.join(', ')}). Without one that ControlNet is skipped.`"
        @click="browse(s)" @dragover.prevent.stop @drop.prevent.stop="e => { $emit('dropped'); add(e.dataTransfer.files, s); }"
      >
        <span>+</span><span class="picture-caption">{{ s.label }}</span>
      </div>

      <div v-if="offered.length" class="picture picture-add" :title="uploading ? 'Uploading…' : 'Add a picture'" @click="!uploading && browse(null)">
        <span>{{ uploading ? '…' : '+' }}</span><span class="picture-caption">picture</span>
      </div>
      <input ref="fileInput" type="file" multiple accept="image/*" style="display:none" @change="onFiles">
    </div>

    <p v-if="waiting.length" class="hint picture-note">No picture yet for {{ waiting.map(s => s.label).join(', ') }}: {{ waiting.length > 1 ? 'those ControlNets are' : 'that ControlNet is' }} skipped without one.</p>

    <!-- What one picture is used for -->
    <div v-if="picture" class="picture-settings">
      <div class="picture-settings-head">
        <strong>Use picture {{ open + 1 }} for</strong>
        <button class="small secondary" @click="open = null">Done</button>
      </div>
      <p v-if="!offered.length" class="hint">The active workflow does not use pictures. Add a ControlNet, adapter or start image to one of its steps.</p>
      <div v-for="inp in offered" :key="inp.slot ?? inp.use" class="picture-use">
        <label class="checkbox-label">
          <input type="checkbox" :checked="isOn(inp)" @change="toggle(inp, $event.target.checked)">
          {{ inp.use === 'control' ? `ControlNet: ${inp.label}` : inp.label }}
        </label>
        <template v-if="isOn(inp)">
          <label v-if="asIs(inp)" class="checkbox-label picture-as-is">
            <input type="checkbox" :checked="uses.controls[inp.slot] === 'map'" @change="set({ controls: { ...uses.controls, [inp.slot]: $event.target.checked ? 'map' : 'photo' } })">
            {{ readyMadeLabel(inp.slot) }}
          </label>
          <input v-if="inp.use === 'llm'" type="text" maxlength="500" :value="picture.note" placeholder="What should it take from it? e.g. only the colours" @change="picture.note = $event.target.value">
          <label v-if="inp.use === 'adapter' && inp.weight" class="picture-weight">Weight
            <input type="number" min="0" max="2" step="0.05" :value="picture.weight" placeholder="default" @change="picture.weight = $event.target.value === '' ? undefined : $event.target.value">
          </label>
        </template>
        <span class="hint">{{ hintFor(inp) }}</span>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { genState } from '../stores/generate.js';
import { configState, loadWorkflowInputs } from '../stores/config.js';
import { pictureUrl, uploadPictures, emptySlots, defaultUses, slotUses, explicitUses, activeUses, withSessionChoices, isOffered, readyMadeLabel } from '../pictures.js';

defineEmits(['dropped']);

const workflow  = ref([]); // what the active workflow takes
const inputs    = computed(() => withSessionChoices(workflow.value, genState.steps));
const offered   = computed(() => inputs.value.filter(isOffered));
const open      = ref(null);
const uploading = ref(false);
const fileInput = ref(null);

// What pictures can be used for depends on the active workflow.
watch(() => configState.config, async cfg => {
  const id = cfg.activeWorkflow;
  const list = id ? await loadWorkflowInputs(id).catch(() => []) : [];
  if (configState.config.activeWorkflow === id) workflow.value = list;
}, { immediate: true });

watch(() => genState.running, on => { if (on) open.value = null; });

const waiting  = computed(() => emptySlots(inputs.value, genState.references));
const captions = computed(() => genState.references.map(r => activeUses(r, inputs.value, genState.references)));
const picture  = computed(() => genState.references[open.value] ?? null);
const uses     = computed(() => picture.value && explicitUses(picture.value, inputs.value, genState.references));
const isOn     = inp => !!(inp.use === 'control' ? uses.value.controls?.[inp.slot] : uses.value[inp.use]);

function set(change) {
  // Write the others out first: their automatic use depends on which pictures have one.
  const all = genState.references.map(r => explicitUses(r, inputs.value, genState.references));
  genState.references.forEach((r, i) => { r.uses = { ...all[i] }; });
  Object.assign(picture.value.uses, change);
}

function toggle(inp, on) {
  if (inp.use !== 'control') return set({ [inp.use]: on });
  const controls = { ...uses.value.controls };
  delete controls[inp.slot];
  if (on) controls[inp.slot] = inp.mapOnly ? 'map' : 'photo';
  set({ controls });
  if (on) release(inp.slot, picture.value);
}

// One picture per ControlNet slot.
function release(slot, keep) {
  for (const r of genState.references) {
    if (r !== keep && r.uses?.controls?.[slot]) {
      const { [slot]: _, ...rest } = r.uses.controls;
      r.uses = { ...r.uses, controls: rest };
    }
  }
}

const asIs = inp => inp.use === 'control' && !inp.mapOnly && readyMadeLabel(inp.slot);

const steps = inp => `step ${inp.steps.join(', ')}`;
function hintFor(inp) {
  if (inp.use === 'llm') return 'The LLM sees it while writing the prompt. This alone does not draw from it.';
  if (inp.use === 'start') return `The image is drawn over it (${steps(inp)})`;
  if (inp.use === 'adapter') return `Copies its style or subject (${steps(inp)})`;
  if (inp.use === 'control') return `${inp.names.join(', ')}, ${steps(inp)}${inp.mapOnly ? '. Needs a ready-made map.' : ''}`;
  return `Used in ${steps(inp)}`;
}

let target = null;
function browse(slot) { target = slot; fileInput.value.click(); }
function onFiles(e)   { add(e.target.files, target); e.target.value = ''; }
function remove(i)    { genState.references.splice(i, 1); open.value = null; }

async function add(files, slot = null) {
  if (!files?.length) return;
  uploading.value = true;
  try {
    for (const r of await uploadPictures(files)) {
      r.uses = slot ? slotUses(slot) : defaultUses(inputs.value, genState.references);
      genState.references.push(r);
    }
    // A finished map has to be marked as one, so show where.
    if (slot && asIs(slot)) open.value = genState.references.length - 1;
  } catch (err) {
    alert(`Upload failed: ${err.message}`);
  } finally {
    uploading.value = false;
  }
}

defineExpose({ add, uploading });
</script>

<style scoped>
.pictures { margin-top: 8px; }
.picture-strip { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 8px; }
.picture {
  position: relative; width: 84px; cursor: pointer; border-radius: 6px; overflow: hidden;
  border: 1px solid var(--border); background: var(--surface2);
  display: flex; flex-direction: column; align-items: center; justify-content: flex-end;
}
.picture:hover, .picture.open { border-color: var(--accent); }
.picture img { width: 100%; height: 64px; object-fit: contain; display: block; }
.picture-caption {
  width: 100%; padding: 2px 4px; font-size: 10px; line-height: 1.3; text-align: center; color: var(--text);
  overflow-wrap: break-word;
}
.picture.unused img { opacity: .45; }
.picture.unused .picture-caption { color: var(--warning, #d97706); }
.picture-empty, .picture-add { border-style: dashed; height: 82px; color: var(--muted); }
.picture-empty { border-color: var(--warning, #d97706); }
.picture-empty > span:first-child, .picture-add > span:first-child { flex: 1; display: flex; align-items: center; font-size: 18px; }
.picture-add .picture-caption { color: var(--muted); }
.picture-remove {
  position: absolute; top: 2px; right: 2px; width: 18px; height: 18px; padding: 0; border: none; border-radius: 9px;
  background: rgba(0,0,0,.65); color: #fff; font-size: 10px; line-height: 18px; cursor: pointer; opacity: 0;
}
.picture:hover .picture-remove, .picture.open .picture-remove { opacity: 1; }

.picture-note { margin: 6px 0 0; }
.picture-settings { margin-top: 8px; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface2); max-height: 45vh; overflow: auto; }
.picture-settings-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; font-size: 13px; }
.picture-use { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; padding: 5px 0; border-top: 1px solid var(--border); }
.picture-use .hint { margin: 0; padding: 0; }
.picture-use .checkbox-label { margin: 0; min-width: 190px; }
.picture-use .picture-as-is { min-width: 0; font-size: 12px; }
.picture-use input[type=text], .picture-weight input {
  padding: 4px 6px; font-size: 12px; font-family: inherit; border-radius: 4px;
  background: var(--bg); border: 1px solid var(--border); color: var(--text);
}
.picture-use input[type=text] { flex: 1; min-width: 220px; }
.picture-weight { flex-direction: row; align-items: center; margin: 0; }
.picture-weight input { width: 76px; }
</style>
