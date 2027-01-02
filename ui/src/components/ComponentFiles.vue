<template>
  <div class="two-pane">
    <div class="two-pane-list">
      <div class="two-pane-header">
        <span class="two-pane-header-title">{{ isControl ? 'ControlNets' : 'Adapters' }}</span>
        <button class="secondary small" :disabled="scanning" @click="rescan">{{ scanning ? 'Scanning…' : 'Rescan' }}</button>
      </div>
      <select v-model="archFilter" class="component-filter">
        <option value="">All architectures</option>
        <option v-for="a in archs" :key="a" :value="a">{{ archMeta[a].label }}</option>
        <option value="none">Unassigned</option>
      </select>
      <div class="two-pane-list-body">
        <div v-for="e in shown" :key="e.filename" class="list-row" :class="{ selected: selected === e.filename }" @click="select(e)">
          <div class="list-row-name">{{ e.label }}</div>
          <div class="list-row-meta">{{ archMeta[e.architecture]?.label ?? 'unassigned' }}<template v-if="isControl"> · {{ componentState.kinds[e.kind]?.label ?? 'unknown kind' }}</template><template v-if="e.tag"> · {{ e.tag }}</template></div>
        </div>
        <div v-if="!shown.length" class="hint" style="padding:8px 4px">
          {{ entries.length ? 'None for this architecture.' : `None found. Add files to ComfyUI's ${folders} folder, then press Rescan.` }}
        </div>
      </div>
    </div>

    <div class="two-pane-detail">
      <div class="editor-header"><span v-if="form" class="editor-header-name">{{ form.filename }}</span></div>
      <div v-if="form" class="two-pane-detail-body">
        <p class="hint">
          {{ isControl ? 'What is filled in here was read from the file name and its metadata. Workflow steps use it to list the files that fit and to prepare the picture. Steps can set their own strength.' : 'Pick it in a workflow step under Image inputs → Adapter.' }}
        </p>
        <p v-if="isControl && kind?.unsupported" class="hint component-warn">Not usable here: it {{ kind.unsupported }}.</p>
        <p v-if="missing" class="hint component-warn">ComfyUI does not have the node this file needs yet. Copy the folder <a :href="missing.url" target="_blank" rel="noopener">anima_control_lora</a> into its custom_nodes folder, restart ComfyUI and press Rescan.</p>
        <p v-if="form.note" class="hint component-warn">{{ form.note }}</p>
        <div class="row">
          <label>Label <input type="text" v-model="form.label"></label>
          <label>Architecture
            <select v-model="form.architecture">
              <option :value="null">— unassigned —</option>
              <option v-for="a in archs" :key="a" :value="a">{{ archMeta[a].label }}</option>
            </select>
          </label>
          <label v-if="isControl && form.architecture === 'anima'">Made for
            <select v-model="form.madeFor">
              <option value="base">Anima Base (2B)</option><option value="2.9b">Anima 2.9B</option><option value="any">Both</option>
            </select>
          </label>
        </div>

        <template v-if="isControl">
          <div class="row">
            <label>What it follows
              <select v-model="form.kind" @change="form.preprocessor = kind?.preprocessor ?? null">
                <option :value="null">— unknown —</option>
                <option v-for="(k, id) in componentState.kinds" :key="id" :value="id">{{ k.label }}</option>
              </select>
            </label>
            <label v-if="!kind?.mapOnly">Turn photos and drawings into
              <select v-model="form.preprocessor">
                <option v-if="!form.preprocessor" :value="null">— not set —</option>
                <option v-for="p in componentState.preprocessors" :key="p" :value="p">{{ preprocessorLabel(p) }}</option>
              </select>
            </label>
            <label>Strength <input type="number" v-model="form.strength" min="0" max="2" step="0.05"></label>
            <label v-if="!isControlLora(form)">End at (0–1) <input type="number" v-model="form.endPercent" min="0" max="1" step="0.05"></label>
          </div>
          <label v-if="isLineKind(form.kind, form.preprocessor)" class="checkbox-label"><input type="checkbox" v-model="form.blackOnWhite"> Expects black lines on white <span class="hint">(converted lines are white on black, so they get inverted)</span></label>
        </template>

        <div v-else class="row">
          <label v-if="form.architecture === 'flux'">CLIP Vision model
            <select v-model="form.clipVisionModel">
              <option :value="null">— none —</option>
              <option v-for="f in assets.comfyui?.clipVisionModels ?? []" :key="f" :value="f">{{ f }}</option>
            </select>
          </label>
          <label v-else>Weight <span class="hint">(shared between the pictures)</span>
            <input type="number" v-model="form.weight" min="0" max="2" step="0.05" :placeholder="archMeta[form.architecture]?.adapterFile?.weight ?? 0.6">
          </label>
        </div>
        <div class="panel-actions"><button class="primary" @click="save">{{ saved ? 'Saved' : 'Save' }}</button></div>
      </div>
      <div v-else class="two-pane-placeholder">Select a file to see or change what it is for</div>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { componentState, scanComponents, saveComponent } from '../stores/config.js';
import { preprocessorLabel, isLineKind, isControlLora } from '../controls.js';

const props = defineProps({
  type:     { type: String, required: true }, // 'controlNets' | 'adapters'
  archMeta: { type: Object, default: () => ({}) },
  assets:   { type: Object, default: () => ({}) },
});

const isControl  = computed(() => props.type === 'controlNets');
const folders    = computed(() => (isControl.value ? 'models/controlnet or models/model_patches (Anima Control Pose: models/loras)' : 'models/ipadapter or models/style_models'));
const archs      = computed(() => Object.keys(props.archMeta).filter(a => (isControl.value ? props.archMeta[a].capabilities?.controlNet : props.archMeta[a].adapterFile)));
const archFilter = ref('');
const selected   = ref(null);
const form       = ref(null);
const saved      = ref(false);
const scanning   = ref(false);
const entries    = computed(() => Object.values(componentState[props.type]));
const shown      = computed(() => entries.value.filter(e => !archFilter.value || (archFilter.value === 'none' ? !e.architecture : e.architecture === archFilter.value)));
const missing    = computed(() => isControl.value && componentState.missingNodes.find(m => m.folder === form.value?.folder));
const kind       = computed(() => componentState.kinds[form.value?.kind]);

watch(() => props.type, () => { selected.value = null; form.value = null; archFilter.value = ''; });
function select(e) { selected.value = e.filename; form.value = { ...e }; saved.value = false; }

async function rescan() {
  scanning.value = true;
  try { await scanComponents(); }
  catch (err) { alert(`Scan failed: ${err.message}`); }
  finally { scanning.value = false; }
}

async function save() {
  try { form.value = { ...await saveComponent(props.type, form.value) }; saved.value = true; }
  catch (err) { alert(`Save failed: ${err.message}`); }
}
</script>

<style scoped>
.component-filter {
  width: 100%; margin: 6px 0; padding: 6px 8px; font-size: 13px; font-family: inherit;
  background: var(--bg); border: 1px solid var(--border); border-radius: 4px; color: var(--text);
}
.component-warn { color: var(--warning, #d97706); }
.component-warn a { color: inherit; text-decoration: underline; }
.two-pane-detail-body > .hint { margin-bottom: 12px; }
</style>
