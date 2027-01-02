<template>
  <div class="review-block">
    <strong>ControlNets</strong>
    <span class="hint"> — copy a pose, depth or outlines from a picture; the prompt decides the look</span>

    <p v-if="startImage && controls.some(c => c.model && !['start', 'off'].includes(c.picture))" class="hint control-warn">This step also starts from a picture (img2img), which already fixes most of the layout. If a ControlNet has little effect, raise Denoise or set <strong>Draw from a picture</strong> to None.</p>
    <div v-for="(c, i) in controls" :key="i" class="control-card">
      <div class="row">
        <label style="flex:2">ControlNet
          <select v-model="c.model" @change="onFile(c)">
            <option value="">— select —</option>
            <optgroup v-for="g in groups" :key="g.label" :label="g.label">
              <option v-for="e in g.entries" :key="e.filename" :value="e.filename">{{ nameWithTag(e) }}{{ sizeProblem(e, model) ? ' (other model size)' : '' }}</option>
            </optgroup>
            <option v-if="c.model && !fits(c)" :value="c.model">{{ entry(c)?.label ?? c.model }} (not for this model)</option>
          </select>
        </label>
        <label style="flex:2">Picture it follows
          <select v-model="c.picture">
            <option v-for="o in sources(c)" :key="o" :value="o">{{ CONTROL_SOURCES[o] }}</option>
          </select>
        </label>
        <button class="small danger control-remove" @click="controls.splice(i, 1)">Remove</button>
      </div>

      <div v-if="c.picture === 'saved'" class="row control-saved">
        <img v-if="c.image" :src="pictureUrl(c.image)" alt="Saved picture">
        <button class="small secondary" style="flex:0 0 auto" :disabled="uploading" @click="pick(c)">{{ uploading ? 'Uploading…' : c.image ? 'Change picture' : 'Choose picture' }}</button>
        <label v-if="c.image && readyMadeLabel(slotOf(c))" class="checkbox-label" style="margin:0"><input type="checkbox" v-model="c.imageIsMap"> {{ readyMadeLabel(slotOf(c)) }}</label>
      </div>

      <div class="row">
        <label v-if="c.picture === 'draft'">When
          <select v-model="c.when">
            <option value="always">Every image</option>
            <option v-if="llm || c.when === 'auto'" value="auto">When the LLM asks for it</option>
          </select>
        </label>
        <label v-if="convertible(c)">Turn the picture into
          <select v-model="c.preprocessor">
            <option value="">{{ preprocessorLabel(entry(c)?.preprocessor ?? 'none') }} (default)</option>
            <option v-for="p in otherPreprocessors(c)" :key="p" :value="p">{{ preprocessorLabel(p) }}</option>
          </select>
        </label>
        <label v-if="c.model && c.picture !== 'draft'">If the picture has another shape
          <select v-model="c.fit">
            <option value="">{{ FIT_LABELS[defaultFit(slotOf(c))] }} (default)</option>
            <option v-for="f in otherFits(c)" :key="f" :value="f">{{ FIT_LABELS[f] }}</option>
          </select>
        </label>
        <label>Strength
          <input type="number" v-model.number="c.strength" min="0" max="2" step="0.05" :placeholder="entry(c)?.strength ?? 0.9">
        </label>
      </div>
      <p v-if="c.model && c.picture !== 'draft'" class="hint">{{ fitHint(c) }}</p>
      <details v-if="!isControlLora(entry(c))" class="control-more" :open="c.endPercent !== ''">
        <summary class="hint">More</summary>
        <label>End at (0–1) <span class="hint">1 follows the picture to the last step. Lower lets go earlier, for freer details</span>
          <input type="number" v-model.number="c.endPercent" min="0.1" max="1" step="0.05" :placeholder="entry(c)?.endPercent ?? 1">
        </label>
      </details>

      <p v-if="problem(c)" class="hint control-warn">
        {{ problem(c) }}
        <button v-if="swap(c)" class="small secondary" @click="use(c, swap(c))">Use {{ swap(c).label }}</button>
      </p>
      <p v-if="missing(c)" class="hint control-warn">ComfyUI does not have the node this file needs yet. Copy the folder <a :href="missing(c).url" target="_blank" rel="noopener">anima_control_lora</a> into its custom_nodes folder, restart ComfyUI and reload this page.</p>
      <p v-if="!problem(c) && entry(c)?.note" class="hint">{{ entry(c).note }}</p>
      <p v-if="c.model" class="hint">{{ explain(c) }}</p>
    </div>

    <button class="small secondary" style="margin-top:6px" @click="controls.push(controlFromDef({}))">+ Add ControlNet</button>
    <p v-if="!available.length" class="hint">ComfyUI has no ControlNet for this model in models/{{ folder }}/. Add a file there, then press Rescan on the Components page.</p>
    <input ref="fileInput" type="file" accept="image/*" style="display:none" @change="onPicked">
  </div>
</template>

<script setup>
import { computed, ref } from 'vue';
import { componentState } from '../stores/config.js';
import { pictureUrl, uploadPictures, readyMadeLabel } from '../pictures.js';
import { CONTROL_SOURCES, preprocessorLabel, fitsArch, isControlLora, sizeProblem, nameWithTag, byTag, sameKindFor, readsPose, slotOf as slotFor, defaultFit, FIT_LABELS, controlFromDef } from '../controls.js';

const props = defineProps({
  controls:   { type: Array,   required: true }, // edited in place
  model:      { type: Object,  default: null },
  later:      { type: Boolean, default: false },
  startImage: { type: Boolean, default: false },
  llm:        { type: Boolean, default: true }, // the LLM writes the prompt
});

const arch      = computed(() => props.model?.architecture);
const folder    = computed(() => (['anima', 'zimage'].includes(arch.value) ? 'model_patches' : 'controlnet'));
const entry     = c => componentState.controlNets[c.model];
const available = computed(() => Object.values(componentState.controlNets).filter(e => fitsArch(e, arch.value, componentState.kinds)));
const fits      = c => available.value.some(e => e.filename === c.model);

// Files that suit the model and are recommended come first.
const order = (a, b) => !!sizeProblem(a, props.model) - !!sizeProblem(b, props.model) || byTag(a, b);
const missing = c => componentState.missingNodes.find(m => m.folder === entry(c)?.folder);

const groups = computed(() => {
  const out = Object.entries(componentState.kinds).map(([kind, k]) => ({ label: k.label, entries: available.value.filter(e => e.kind === kind).sort(order) }));
  out.push({ label: 'Not recognised', entries: available.value.filter(e => !e.kind) });
  return out.filter(g => g.entries.length);
});

function sources(c) {
  const list = ['upload', ...(props.later ? ['previous'] : []), ...(props.startImage ? ['start'] : []), 'saved', ...(readsPose(entry(c)) ? ['draft'] : [])];
  return list.includes(c.picture) ? list : [...list, c.picture];
}

const kindOf = c => componentState.kinds[entry(c)?.kind];
// Only files that read several kinds of map (or an unknown one) need a choice here.
const convertible = c => c.model && !['draft'].includes(c.picture) && (!entry(c)?.kind || entry(c).kind === 'mixed' || c.preprocessor);
const otherPreprocessors = c => componentState.preprocessors.filter(p => p !== entry(c)?.preprocessor);

const swap = c => sameKindFor(entry(c), props.model, componentState);

function problem(c) {
  if (!c.model) return null;
  const e = entry(c);
  if (!e) return 'ComfyUI does not have this file any more.';
  if (!fits(c)) return 'This file does not work with this step\'s model.';
  if (c.picture === 'draft' && !readsPose(e)) return 'This file cannot read a pose. Choose another picture for it.';
  if (c.picture === 'draft' && c.when === 'auto' && !props.llm) return 'Prompt refinement is off in Settings, so the LLM cannot ask for a pose. Choose "Every image".';
  if (c.picture === 'previous' && !props.later) return 'The first step has no previous result. Choose another picture.';
  if (c.picture === 'start' && !props.startImage) return 'This step does not start from an image. Set Image inputs to img2img, or choose another picture.';
  return sizeProblem(e, props.model) ?? (e.kind ? null : 'It is not known what this file follows. Set its kind on the Components page.');
}

const slotOf = c => slotFor(c, entry(c), componentState.kinds);
const otherFits = c => Object.keys(FIT_LABELS).filter(f => f !== defaultFit(slotOf(c)));
const fitHint = c => ({
  pad:     ['depth', 'tile'].includes(slotOf(c)) ? 'The whole picture is used. If the image is wider or taller, the edges of the picture are carried on.' : 'The whole picture is used. If the image is wider or taller, the rest stays empty.',
  crop:    'The picture fills the image. What sticks out is cut off.',
  stretch: 'The picture is squeezed or widened to the image, and so is what is drawn from it.',
}[c.fit || defaultFit(slotOf(c))]);
const shared = c => props.controls.filter(o => o.model && o.picture === 'upload' && slotOf(o) === slotOf(c)).length > 1;

function explain(c) {
  const kind = kindOf(c);
  const slot = componentState.slots[slotOf(c)];
  const pre  = c.preprocessor || entry(c)?.preprocessor || 'none';
  if (c.picture === 'draft') {
    return 'You need no picture: a quick draft is drawn from the prompt, its pose is read, and the real image follows that pose. If no person is found in the draft, the step stops with an error.';
  }
  const where = {
    upload:   `Add the picture next to the prompt, in the box "${slot}". Without one this ControlNet is skipped.${shared(c) ? ' All ControlNets of this step that use that box follow the same picture; save one in the workflow to give it its own.' : ''}`,
    previous: "Follows the result of the step before.",
    start:    'Follows the same picture the image starts from, which keeps its details.',
    saved:    'Uses this picture for every image.',
  }[c.picture];
  const how = kind?.mapOnly ? ' It only reads ready-made maps, not photos.'
    : pre === 'none' ? '' : ` A photo or drawing is turned into a map for you (${preprocessorLabel(pre)}). Finished maps${slotOf(c) === 'pose' ? ', such as pose skeletons,' : ''} work too.`;
  return `${where}${how} Strength is how firmly it is followed.`;
}

function onFile(c) {
  c.preprocessor = '';
  c.fit = '';
  if (c.picture === 'draft' && !readsPose(entry(c))) c.picture = 'upload';
  if (entry(c)?.kind === 'tile' && props.startImage) c.picture = 'start';
}
function use(c, e) { c.model = e.filename; c.preprocessor = ''; }

const fileInput = ref(null);
const uploading = ref(false);
let picking = null;
function pick(c) { picking = c; fileInput.value.click(); }
async function onPicked(e) {
  const files = e.target.files;
  if (!files.length) return;
  uploading.value = true;
  try { const [r] = await uploadPictures(files); picking.image = r.original ?? r; }
  catch (err) { alert(`Upload failed: ${err.message}`); }
  finally { uploading.value = false; e.target.value = ''; }
}
</script>

<style scoped>
.control-card { border: 1px solid var(--border); border-radius: var(--radius); padding: 12px 12px 4px; margin-top: 8px; }
.control-card .hint { margin-bottom: 8px; }
.control-card .row label { margin-bottom: 10px; }
.control-remove { flex: 0 0 auto !important; min-width: 0; align-self: flex-end; margin-bottom: 12px; }
.control-saved { align-items: center; margin-bottom: 10px; }
.control-saved > * { flex: 0 0 auto; }
.control-saved img { width: 64px; height: 64px; object-fit: cover; border-radius: 4px; min-width: 0; }
.control-more { margin: -4px 0 8px; }
.control-more summary { cursor: pointer; margin: 0; }
.control-more label { margin: 6px 0 0; }
.control-warn { color: var(--warning, #d97706); }
.control-warn button { margin-left: 6px; }
.control-warn a { color: inherit; text-decoration: underline; }
</style>
