<template>
  <div class="components-panel">
    <div class="components-tabs">
      <button v-for="t in TABS" :key="t.id" :class="['small', tab === t.id ? 'primary' : 'secondary']" @click="tab = t.id">{{ t.label }}</button>
      <span class="hint">Files you pick in workflow steps, next to the model</span>
    </div>
    <LorasPanel v-if="tab === 'loras'" :arch-meta="archMeta" />
    <div v-else-if="tab === 'upscalers'" class="two-pane-detail-body">
      <p class="hint">Upscalers need no setup. Pick one in an upscale step of a workflow. New files go in ComfyUI's models/upscale_models folder.</p>
      <div v-for="u in upscalers" :key="u" class="list-row">{{ u }}</div>
      <p v-if="!upscalers.length" class="hint">None found in ComfyUI.</p>
    </div>
    <ComponentFiles v-else :type="tab" :arch-meta="archMeta" :assets="assets" />
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import LorasPanel from './LorasPanel.vue';
import ComponentFiles from './ComponentFiles.vue';
import { scanComponents } from '../stores/config.js';

const props = defineProps({
  archMeta: { type: Object, default: () => ({}) },
  assets:   { type: Object, default: () => ({}) },
});
const TABS = [{ id: 'loras', label: 'LoRAs' }, { id: 'controlNets', label: 'ControlNets' }, { id: 'adapters', label: 'Adapters' }, { id: 'upscalers', label: 'Upscalers' }];
const tab  = ref('loras');
const upscalers = computed(() => props.assets?.comfyui?.upscaleModels ?? []);
onMounted(() => scanComponents().catch(() => {}));
</script>

<style scoped>
.components-panel { display: flex; flex-direction: column; flex: 1; min-height: 0; }
.components-tabs { display: flex; align-items: center; gap: 6px; padding: 10px 14px; border-bottom: 1px solid var(--border); }
.components-tabs .hint { margin-left: 8px; }
</style>
