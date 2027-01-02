// Uploaded pictures and what each one is used for. `uses` on a picture:
// { llm, start, adapter, video, controls: { <slot>: 'photo' | 'map' } }; see src/lib/controlNets.js.
import { api } from './api.js';

// The picture as it was added; `filename` can be a square copy made for adapters.
export const pictureUrl = r => fileUrl(r.original ?? r);
const fileUrl = ref =>
  `/api/image?filename=${encodeURIComponent(ref.filename)}&subfolder=${encodeURIComponent(ref.subfolder ?? '')}&type=${encodeURIComponent(ref.type ?? 'input')}`;

export async function uploadPictures(files) {
  const encoded = await Promise.all(Array.from(files).map(file => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload  = () => resolve({ name: file.name, data: reader.result });
    reader.onerror = reject;
    reader.readAsDataURL(file);
  })));
  return api('POST', '/api/references/upload', { files: encoded });
}

const controlsOf = inputs => inputs.filter(i => i.use === 'control');
const taken      = (refs, slot) => refs.some(r => r.uses?.controls?.[slot]);
const mapAs      = input => (input.mapOnly ? 'map' : 'photo');

// ControlNet pictures the workflow waits for that no uploaded picture is set to.
export function emptySlots(inputs, refs) {
  if (refs.some(r => !r.uses)) return []; // one without assignments feeds them all
  return controlsOf(inputs).filter(i => i.needed && !taken(refs, i.slot));
}

// Uses of a freshly added picture: a general reference, and the first ControlNet still waiting
// when nothing else in the workflow takes uploads.
export function defaultUses(inputs, refs) {
  const uses = { llm: true, start: true, adapter: true, video: true, controls: {} };
  const general = inputs.some(i => ['start', 'adapter', 'video'].includes(i.use) && i.available && i.steps.length);
  const slot    = !general && emptySlots(inputs, refs)[0];
  if (slot) uses.controls[slot.slot] = mapAs(slot);
  return uses;
}

export const slotUses = input => ({ llm: false, start: false, adapter: false, video: false, controls: { [input.slot]: mapAs(input) } });

// The same as what a picture without assignments does, written out so it can be edited.
export function explicitUses(ref, inputs, refs) {
  if (ref.uses) return ref.uses;
  const isFirst = refs.find(r => !r.uses) === ref;
  return { llm: !!inputs.find(i => i.use === 'llm')?.on, start: true, adapter: true, video: true,
    controls: isFirst ? Object.fromEntries(controlsOf(inputs).filter(i => !taken(refs, i.slot)).map(i => [i.slot, mapAs(i)])) : {} };
}

const ROLE = { 'init-image': 'start', adapter: 'adapter' };

// The workflow's inputs with what was changed for the loaded session: a step set to an uploaded
// picture in the run view takes one, whatever the workflow says.
export function withSessionChoices(inputs, steps) {
  return inputs.map(inp => {
    const takes = steps.flatMap(({ picture: p }, i) => {
      const on = inp.use === 'control' ? p?.controls?.some(c => c.slot === inp.slot && c.source === 'upload')
        : ROLE[p?.mode] === inp.use && ['reference', 'both'].includes(p.source);
      return on ? [i + 1] : [];
    });
    if (!takes.length) return inp;
    return { ...inp, needed: true, steps: [...new Set([...inp.steps, ...takes])].sort((a, b) => a - b) };
  });
}

// Only what this workflow and the settings can use is offered.
export const isOffered = inp => inp.available && inp.steps.length > 0 && (inp.use !== 'control' || inp.needed);

// What to call a finished map of each kind. None for tile, which takes any picture as it is.
const READY_MADE = {
  pose: 'This is already a pose skeleton, use it as the pose', depth: 'This is already a depth map, use it as it is',
  lines: 'This is already line art, use it as it is', map: 'This is already a control map, use it as it is',
};
export const readyMadeLabel = slot => READY_MADE[slot] ?? null;

const SHORT = { llm: 'LLM', start: 'Start', adapter: 'Adapter', video: 'Video' };

// What a picture really does in this workflow, in short words.
export function activeUses(ref, inputs, refs) {
  const uses = explicitUses(ref, inputs, refs);
  return inputs.filter(i => isOffered(i) && (i.use === 'control' ? uses.controls?.[i.slot] : uses[i.use]))
    .map(i => (i.use === 'control' ? i.label : SHORT[i.use]));
}
