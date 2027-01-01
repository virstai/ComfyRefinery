<template>
  <div id="model-editor">
    <hr>
    <h3>{{ modelId ? `Edit: ${model?.label || modelId}` : 'New model' }}</h3>

    <label>Name / label
      <input type="text" v-model="form.label" placeholder="My Flux Dev">
    </label>

    <label>Architecture
      <div style="display:flex; align-items:center; gap:6px;">
        <select v-model="form.architecture" style="flex:1;">
          <option value="">— select —</option>
          <option v-for="(meta, key) in archMeta" :key="key" :value="key">{{ meta.label || key }}</option>
        </select>
        <button
          v-if="form.architecture"
          type="button"
          class="icon-btn"
          style="flex-shrink:0;"
          title="Setup guide for this architecture"
          @click="showHelp = true"
        >?</button>
      </div>
    </label>
    <p v-if="!multiGpu" class="hint">Device placement: install <code>ComfyUI-MultiGPU</code> in ComfyUI to load the text encoder / VAEs on another GPU or in system RAM and keep this card for the main model.</p>
    <p v-else-if="devices.length < 2" class="hint">Device placement is available (ComfyUI-MultiGPU found), but ComfyUI only sees {{ devices.map(d => d.id).join(', ') || 'no GPU' }} — expose more cards to its process (HIP_VISIBLE_DEVICES / CUDA_VISIBLE_DEVICES or --cuda-device) to place components on them. CPU placement works regardless.</p>
    <p v-if="filteredKinds.length || showAllFiles" class="hint">
      <template v-if="!showAllFiles">File lists filtered to those tagged for <strong>{{ arch }}</strong> on the System page ({{ filteredKinds.map(k => k).join(', ') }}). <a href="#" @click.prevent="showAllFiles = true">Show all files</a></template>
      <template v-else>Showing all files. <a href="#" @click.prevent="showAllFiles = false">Filter by {{ arch }} tags</a></template>
    </p>
    <p v-if="archNotes" class="hint">{{ archNotes }}</p>

    <!-- Checkpoint (non-split) -->
    <div v-if="showCheckpoint">
      <label>Checkpoint
        <div class="loader-row">
          <select v-model="form.checkpoint">
            <option value="">— select —</option>
            <optgroup v-if="assets.comfyui?.checkpoints?.length" label="Checkpoints">
              <option v-for="c in files('checkpoints')" :key="c" :value="c">{{ c }}</option>
            </optgroup>
            <optgroup v-if="assets.comfyui?.unets?.length" label="UNet (diffusion_models)">
              <option v-for="u in files('unets')" :key="u" :value="u">{{ u }}</option>
            </optgroup>
          </select>
          <select v-if="multiGpu" v-model="form.devices.unet" class="device-select" title="Device this component loads on (needs ComfyUI-MultiGPU)">
            <option v-for="d in deviceOptions" :key="d.id" :value="d.id">{{ d.label }}</option>
          </select>
        </div>
      </label>
      <span v-if="canToggleSplit" class="hint">Optional — leave blank if using split loading below</span>
    </div>

    <!-- Split-load toggle (split-or-checkpoint archs only) -->
    <div v-if="canToggleSplit">
      <label class="checkbox-label">
        <input type="checkbox" v-model="form.splitLoad"> Use split loading (separate UNet + CLIP + VAE files)
      </label>
    </div>

    <!-- UNet (primary — or high-noise expert for Wan 2.2 MoE) -->
    <label v-if="showSplitField && hasField('unetName')">{{ fieldLabel('unetName') || (hasField('unetName2') ? 'High-noise UNet file' : 'UNet file') }}
      <div class="loader-row">
        <select v-model="form.unetName">
          <option value="">— select —</option>
          <option v-for="u in files('unets')" :key="u" :value="u">{{ u }}</option>
        </select>
        <select v-if="multiGpu" v-model="form.devices.unet" class="device-select" title="Device this component loads on (needs ComfyUI-MultiGPU)">
          <option v-for="d in deviceOptions" :key="d.id" :value="d.id">{{ d.label }}</option>
        </select>
      </div>
    </label>
    <p v-if="showSplitField && fieldHint('unetName')" class="hint">{{ fieldHint('unetName') }}</p>

    <!-- UNet 2 (low-noise expert for Wan 2.2 MoE) -->
    <label v-if="showSplitField && hasField('unetName2')">Low-noise UNet file
      <select v-model="form.unetName2">
        <option value="">— none —</option>
        <option v-for="u in files('unets')" :key="u" :value="u">{{ u }}</option>
      </select>
    </label>
    <p v-if="showSplitField && fieldHint('unetName2')" class="hint">{{ fieldHint('unetName2') }}</p>

    <!-- Reference-to-video UNet (MiniMax H3 Ref2VA) -->
    <label v-if="showSplitField && hasField('refUnetName')">{{ fieldLabel('refUnetName') || 'Reference UNet file' }} <span class="hint">(optional)</span>
      <select v-model="form.refUnetName">
        <option value="">— none —</option>
        <option v-for="u in files('unets')" :key="u" :value="u">{{ u }}</option>
      </select>
    </label>
    <p v-if="showSplitField && hasField('refUnetName') && fieldHint('refUnetName')" class="hint">{{ fieldHint('refUnetName') }}</p>

    <!-- Enum fields (e.g. model quantization) rendered after UNet fields -->
    <label v-if="showSplitField && fieldOptions('modelQuantization')">{{ fieldLabel('modelQuantization') || 'Model quantization' }}
      <select v-model="form.modelQuantization">
        <option value="">— select —</option>
        <option v-for="opt in fieldOptions('modelQuantization')" :key="opt" :value="opt">{{ opt }}</option>
      </select>
    </label>

    <!-- CLIP-L (Flux / Anima) -->
    <label v-if="showSplitField && hasField('clipL')">{{ fieldLabel('clipL') || 'CLIP-L file' }}
      <div class="loader-row">
        <select v-model="form.clipL">
          <option value="">— select —</option>
          <option v-for="c in files('clips')" :key="c" :value="c">{{ c }}</option>
        </select>
        <select v-if="multiGpu" v-model="form.devices.clip" class="device-select" title="Device this component loads on (needs ComfyUI-MultiGPU)">
          <option v-for="d in deviceOptions" :key="d.id" :value="d.id">{{ d.label }}</option>
        </select>
      </div>
    </label>

    <p v-if="showSplitField && hasField('clipL') && fieldHint('clipL')" class="hint">{{ fieldHint('clipL') }}</p>

    <!-- T5-XXL (Flux only) -->
    <label v-if="showSplitField && hasField('t5xxl')">T5-XXL file
      <select v-model="form.t5xxl">
        <option value="">— select —</option>
        <option v-for="c in files('clips')" :key="c" :value="c">{{ c }}</option>
      </select>
    </label>

    <!-- Single text encoder: T5 for Chroma, Mistral 3 / Qwen 3 for Flux 2, Gemma for LTX -->
    <label v-if="(showSplitField || hasFieldAlways('clipName')) && hasField('clipName')">Text encoder file
      <div class="loader-row">
        <select v-model="form.clipName">
          <option value="">— select —</option>
          <option v-for="c in files('clips')" :key="c" :value="c">{{ c }}</option>
        </select>
        <select v-if="multiGpu" v-model="form.devices.clip" class="device-select" title="Device this component loads on (needs ComfyUI-MultiGPU)">
          <option v-for="d in deviceOptions" :key="d.id" :value="d.id">{{ d.label }}</option>
        </select>
      </div>
    </label>
    <p v-if="(showSplitField || hasFieldAlways('clipName')) && hasField('clipName') && fieldHint('clipName')" class="hint">{{ fieldHint('clipName') }}</p>

    <!-- Distilled guidance / turbo LoRA (LTX-2.3, MiniMax H3) -->
    <label v-if="hasField('distilledLoraName')">{{ fieldLabel('distilledLoraName') || 'Distilled guidance LoRA' }} <span class="hint">(optional)</span>
      <select v-model="form.distilledLoraName">
        <option value="">— none —</option>
        <option v-for="l in assets.comfyui?.loras ?? []" :key="l" :value="l">{{ l }}</option>
      </select>
    </label>
    <p v-if="hasField('distilledLoraName') && fieldHint('distilledLoraName')" class="hint">{{ fieldHint('distilledLoraName') }}</p>

    <!-- Second turbo LoRA for the low-noise expert (Wan 2.2 MoE) -->
    <label v-if="hasField('distilledLoraName2')">{{ fieldLabel('distilledLoraName2') || 'Low-noise turbo LoRA' }} <span class="hint">(optional)</span>
      <select v-model="form.distilledLoraName2">
        <option value="">— none —</option>
        <option v-for="l in assets.comfyui?.loras ?? []" :key="l" :value="l">{{ l }}</option>
      </select>
    </label>

    <!-- Edit / reference LoRA for reference images (MOSS-Image, Krea 2) -->
    <label v-if="hasField('editLoraName')">{{ fieldLabel('editLoraName') || 'Edit LoRA' }} <span class="hint">(optional)</span>
      <select v-model="form.editLoraName">
        <option value="">— none —</option>
        <option v-for="l in assets.comfyui?.loras ?? []" :key="l" :value="l">{{ l }}</option>
      </select>
    </label>
    <p v-if="hasField('editLoraName') && fieldHint('editLoraName')" class="hint">{{ fieldHint('editLoraName') }}</p>

    <!-- Skip-layer guidance (MOSS-Image) -->
    <div v-if="hasField('slg')">
      <label class="checkbox-label">
        <input type="checkbox" v-model="form.slg"> Skip-layer guidance <span class="hint">(negative branch skips layer 22 for the first half of sampling — the official setting; off looks more realistic but can collapse detail or over-saturate anime styles)</span>
      </label>
    </div>

    <!-- Spatial latent upscaler → two-stage sampling (LTX-2.3) -->
    <label v-if="hasField('upscaleModel')">{{ fieldLabel('upscaleModel') || 'Latent upscaler' }} <span class="hint">(optional)</span>
      <select v-model="form.upscaleModel">
        <option value="">— none (single stage at full size) —</option>
        <option v-for="u in assets.comfyui?.latentUpscaleModels ?? []" :key="u" :value="u">{{ u }}</option>
      </select>
      <span v-if="!(assets.comfyui?.latentUpscaleModels ?? []).length" class="hint">No latent upscalers found in ComfyUI (models/latent_upscale_models/).</span>
    </label>
    <p v-if="hasField('upscaleModel') && fieldHint('upscaleModel')" class="hint">{{ fieldHint('upscaleModel') }}</p>

    <!-- Sampling recipe (LTX-2.3: distilled vs full) -->
    <label v-if="fieldOptions('samplingMode')">{{ fieldLabel('samplingMode') || 'Sampling mode' }}
      <select v-model="form.samplingMode">
        <option value="">— automatic —</option>
        <option v-for="opt in fieldOptions('samplingMode')" :key="opt" :value="opt">{{ opt }}</option>
      </select>
    </label>
    <p v-if="fieldOptions('samplingMode') && fieldHint('samplingMode')" class="hint">{{ fieldHint('samplingMode') }}</p>

    <!-- Reference-mode turbo LoRA (MiniMax H3 Ref2VA) -->
    <label v-if="hasField('refDistilledLoraName')">{{ fieldLabel('refDistilledLoraName') || 'Reference turbo LoRA' }} <span class="hint">(optional)</span>
      <select v-model="form.refDistilledLoraName">
        <option value="">— none —</option>
        <option v-for="l in assets.comfyui?.loras ?? []" :key="l" :value="l">{{ l }}</option>
      </select>
    </label>
    <p v-if="hasField('refDistilledLoraName') && fieldHint('refDistilledLoraName')" class="hint">{{ fieldHint('refDistilledLoraName') }}</p>

    <!-- Audio generation toggle (LTX-AV) -->
    <div v-if="hasField('enableAudio')">
      <label class="checkbox-label">
        <input type="checkbox" v-model="form.enableAudio"> Generate audio alongside video
      </label>
      <p v-if="fieldHint('enableAudio')" class="hint">{{ fieldHint('enableAudio') }}</p>
    </div>

    <!-- VAE (split archs) -->
    <label v-if="showSplitField && hasField('vaeName')">{{ fieldLabel('vaeName') || 'VAE file' }}
      <div class="loader-row">
        <select v-model="form.vaeName">
          <option value="">— select —</option>
          <option v-for="v in files('vaes')" :key="v" :value="v">{{ v }}</option>
        </select>
        <select v-if="multiGpu" v-model="form.devices.vae" class="device-select" title="Device this component loads on (needs ComfyUI-MultiGPU)">
          <option v-for="d in deviceOptions" :key="d.id" :value="d.id">{{ d.label }}</option>
        </select>
      </div>
    </label>
    <p v-if="showSplitField && hasField('vaeName') && fieldHint('vaeName')" class="hint">{{ fieldHint('vaeName') }}</p>

    <!-- Audio VAE (MiniMax H3: split archs; LTX-2.3: 'always', optional external file) -->
    <label v-if="(showSplitField || hasFieldAlways('audioVaeName')) && hasField('audioVaeName')">{{ fieldLabel('audioVaeName') || 'Audio VAE file' }} <span class="hint">(optional)</span>
      <div class="loader-row">
        <select v-model="form.audioVaeName">
          <option value="">— none —</option>
          <option v-for="v in files('vaes')" :key="v" :value="v">{{ v }}</option>
        </select>
        <select v-if="multiGpu" v-model="form.devices.audioVae" class="device-select" title="Device this component loads on (needs ComfyUI-MultiGPU)">
          <option v-for="d in deviceOptions" :key="d.id" :value="d.id">{{ d.label }}</option>
        </select>
      </div>
    </label>
    <p v-if="(showSplitField || hasFieldAlways('audioVaeName')) && hasField('audioVaeName') && fieldHint('audioVaeName')" class="hint">{{ fieldHint('audioVaeName') }}</p>

    <!-- VAE precision enum (e.g. WanVideo) -->
    <label v-if="showSplitField && fieldOptions('vaePrecision')">{{ fieldLabel('vaePrecision') || 'VAE precision' }}
      <select v-model="form.vaePrecision">
        <option value="">— select —</option>
        <option v-for="opt in fieldOptions('vaePrecision')" :key="opt" :value="opt">{{ opt }}</option>
      </select>
    </label>

    <!-- External VAE override (checkpoint archs) -->
    <p v-if="showCheckpoint && hasField('vae') && fieldHint('vae')" class="hint" style="margin-bottom:2px">{{ fieldHint('vae') }}</p>
    <label v-if="showCheckpoint && hasField('vae')">External VAE <span class="hint">(optional — overrides baked-in)</span>
      <div class="loader-row">
        <select v-model="form.vae">
          <option value="">— use checkpoint VAE —</option>
          <option v-for="v in files('vaes')" :key="v" :value="v">{{ v }}</option>
        </select>
        <select v-if="multiGpu" v-model="form.devices.vae" class="device-select" title="Device this component loads on (needs ComfyUI-MultiGPU)">
          <option v-for="d in deviceOptions" :key="d.id" :value="d.id">{{ d.label }}</option>
        </select>
      </div>
    </label>

    <!-- SDXL refiner -->
    <div v-if="hasField('refiner')">
      <label class="checkbox-label">
        <input type="checkbox" v-model="form.useRefiner"> Use SDXL refiner
      </label>
      <div v-if="form.useRefiner" class="indent">
        <label>Refiner checkpoint
          <select v-model="form.refinerCheckpoint">
            <option value="">— select —</option>
            <optgroup v-if="assets.comfyui?.checkpoints?.length" label="Checkpoints">
              <option v-for="c in files('checkpoints')" :key="c" :value="c">{{ c }}</option>
            </optgroup>
          </select>
        </label>
      </div>
    </div>

    <!-- Reference adapter (IPAdapter for sd15/sdxl/anima, Redux for flux/flux2) -->
    <div v-if="adapterModelType">
      <hr>
      <strong>Reference adapter</strong>
      <span class="hint"> — used when a workflow step is set to "adapter" mode for multiple references</span>
      <label style="margin-top:8px">Adapter model
        <select v-model="form.adapterModel">
          <option value="">— none —</option>
          <option v-for="m in adapterModelList" :key="m" :value="m">{{ m }}</option>
        </select>
        <span v-if="!adapterModelList.length" class="hint">
          {{ adapterModelType === 'ipa' ? 'No IPAdapter models found (requires IPAdapter custom nodes).' : 'No Redux/style models found in ComfyUI.' }}
        </span>
      </label>
      <label v-if="hasField('clipVisionModel')">CLIP Vision model
        <div class="loader-row">
          <select v-model="form.clipVisionModel">
            <option value="">— none —</option>
            <option v-for="m in files('clipVisionModels')" :key="m" :value="m">{{ m }}</option>
          </select>
          <select v-if="multiGpu" v-model="form.devices.clipVision" class="device-select" title="Device this component loads on (needs ComfyUI-MultiGPU)">
            <option v-for="d in deviceOptions" :key="d.id" :value="d.id">{{ d.label }}</option>
          </select>
        </div>
      </label>
      <label v-if="hasField('adapterWeight')">Adapter weight <span class="hint">(0–1, distributed across all refs)</span>
        <input type="number" v-model.number="form.adapterWeight" min="0" max="1" step="0.05" placeholder="0.6">
      </label>
    </div>

    <!-- CLIP Vision without a reference adapter (HunyuanVideo I2V) -->
    <label v-if="!adapterModelType && hasField('clipVisionModel')">CLIP Vision model <span class="hint">(image-to-video)</span>
      <select v-model="form.clipVisionModel">
        <option value="">— none —</option>
        <option v-for="m in files('clipVisionModels')" :key="m" :value="m">{{ m }}</option>
      </select>
    </label>

    <!-- ControlNet (pose) -->
    <div v-if="hasField('controlNetModel')">
      <hr>
      <strong>Pose ControlNet</strong>
      <span class="hint"> — takes the pose from a draft the app renders by itself. Turn it on with Pose mode in a workflow step.</span>
      <label style="margin-top:8px">Pose ControlNet model
        <div class="loader-row">
          <select v-model="form.controlNetModel">
            <option value="">— none —</option>
            <option v-for="m in files(cnKind)" :key="m" :value="m">{{ m }}</option>
          </select>
          <select v-if="multiGpu && cnKind === 'controlNets'" v-model="form.devices.controlNet" class="device-select" title="Device this component loads on (needs ComfyUI-MultiGPU)">
            <option v-for="d in deviceOptions" :key="d.id" :value="d.id">{{ d.label }}</option>
          </select>
        </div>
        <span v-if="!(assets.comfyui?.[cnKind] ?? []).length" class="hint">
          No ControlNet models found in ComfyUI's {{ cnKind === 'modelPatches' ? 'models/model_patches' : 'models/controlnet' }} folder.
        </span>
      </label>
      <p v-if="fieldHint('controlNetModel')" class="hint">{{ fieldHint('controlNetModel') }}</p>
    </div>

    <!-- Tile ControlNet (sd15/sdxl) -->
    <div v-if="hasField('tileControlNetModel')">
      <hr>
      <strong>Tile ControlNet</strong>
      <span class="hint"> — used when a workflow step uses tile mode for chain input or reference guidance</span>
      <label style="margin-top:8px">Tile ControlNet model
        <select v-model="form.tileControlNetModel">
          <option value="">— none —</option>
          <option v-for="m in files('controlNets')" :key="m" :value="m">{{ m }}</option>
        </select>
        <span v-if="!(assets.comfyui?.controlNets ?? []).length" class="hint">
          No ControlNet models found in ComfyUI's models/controlnet folder.
        </span>
      </label>
    </div>

    <!-- Structural ControlNet (sd15/sdxl/anima) -->
    <div v-if="hasField('structuralControlNetModel')">
      <hr>
      <strong>Structural ControlNet</strong>
      <span class="hint"> — copies the layout of your own picture (or the previous step's result); the prompt decides what is drawn. Turn it on in a workflow step: Image inputs → Mode → Structural ControlNet.</span>
      <label style="margin-top:8px">Structural ControlNet model
        <select v-model="form.structuralControlNetModel">
          <option value="">— none —</option>
          <option v-for="m in files(cnKind)" :key="m" :value="m">{{ m }}</option>
        </select>
      </label>
      <label v-if="form.structuralControlNetModel" style="margin-top:8px">Preprocessor
        <select v-model="form.structuralControlNetPreprocessor">
          <option value="depth">Depth (MiDaS) — matches depth CN models</option>
          <option value="softedge">Soft edges (HED) — matches softedge CN models</option>
          <option value="lineart_realistic">Lineart realistic — matches lineart CN models</option>
          <option value="lineart_anime">Lineart anime — matches lineart CN models</option>
          <option value="canny">Canny edges — matches canny CN models</option>
          <option value="scribble">Scribble — matches scribble CN models</option>
          <option value="pose">Pose (DWPose) — matches OpenPose CN models</option>
          <option value="none">None — the image already is a control map</option>
        </select>
      </label>
      <p v-if="fieldHint('structuralControlNetModel')" class="hint">{{ fieldHint('structuralControlNetModel') }}</p>
      <p v-else class="hint">
        Pick a depth or softedge CN trained for this checkpoint. For Illustrious XL:
        <strong>illustriousXLv0.1_depth_midas_fp16</strong> (stronger spatial layout) or
        <strong>illustriousXLv0.1_Softedge_fp16</strong> (looser, more style freedom).
        The preprocessor must match the CN model — depth CN → MiDaS, softedge CN → HED.
        Use a CN trained for the same base model — mismatched ones (e.g. windsingai tile) cause washed-out output.
        See <em>docs/arch/sdxl.md</em> for download links.
      </p>
    </div>

    <!-- Skill section -->
    <div v-if="modelId && skillData" class="skill-section">
      <hr>

      <div class="skill-header">
        <h3>Model Skill</h3>
        <label v-if="learningOn" class="skill-lock">
          <input type="checkbox" :checked="skillLocked" @change="toggleLock">
          <span :class="{ 'skill-lock-active': skillLocked }">{{ skillLocked ? 'Locked' : 'Lock updates' }}</span>
        </label>
      </div>
      <p class="hint" style="margin:0 0 8px">The prompt-writing guide the LLM follows for this model.</p>

      <div class="skill-status"><strong>In use:</strong> {{ skillStatus }}</div>
      <div v-if="config.promptRefinement === false" class="hint" style="margin-bottom:6px">
        Prompt refinement is off in Settings, so your prompts are sent exactly as you write them and this guide does not change them.
      </div>
      <div v-if="skillText" class="skill-text">{{ skillText }}</div>
      <div class="hint">{{ skillProgress }}</div>

      <template v-if="learningOn">
        <div v-if="!skillLocked" class="skill-correction">
          <textarea
            v-model="correctionNote"
            rows="3"
            placeholder="Tell the LLM what to change in this guide, e.g. always describe the lighting"
            :disabled="refreshing"
          ></textarea>
          <button class="small primary" :disabled="refreshing || !canRefresh" @click="doRefreshSkill">
            {{ refreshing ? 'Updating…' : 'Update skill now' }}
          </button>
          <div v-if="refreshMessage" class="hint">{{ refreshMessage }}</div>
          <div v-else-if="!canRefresh" class="hint">Write a note to update it now.</div>
        </div>

        <template v-if="activeVersion && activeAttempts > 0">
          <h3 style="margin-top:14px">Results with this skill</h3>
          <div class="ln-header">
            <span class="ln-rate">{{ activeVersion.outcomes.accepts }}/{{ activeAttempts }} accepted</span>
            <div class="ln-bar"><div class="ln-fill" :style="{ width: outcomeRate + '%' }"></div></div>
            <span class="ln-pct">{{ outcomeRate }}%</span>
          </div>
        </template>

        <template v-if="learnedVersions.length > 0">
          <h3 style="margin-top:14px">Versions</h3>
          <div v-if="defaultSkill" class="ver-row ver-default" :class="{ 'ver-active': usingDefault }">
            <div class="ver-meta">
              <span class="ver-date">Built-in default</span>
              <span v-if="usingDefault" class="ver-source">in use</span>
            </div>
            <div class="ver-preview">{{ defaultSkill.slice(0, 90) + (defaultSkill.length > 90 ? '…' : '') }}</div>
            <div class="ver-actions">
              <button class="small secondary" :disabled="usingDefault" @click="doResetToDefault">Use</button>
            </div>
          </div>
          <div v-for="ver in learnedVersions" :key="ver.id" class="ver-row" :class="{ 'ver-active': ver.id === activeVersionId }">
            <div class="ver-meta">
              <span class="ver-date">Learned {{ formatDate(ver.createdAt) }}</span>
              <span v-if="ver.id === activeVersionId" class="ver-source">in use</span>
              <span class="ver-source">{{ sourceLabel(ver.source) }}</span>
              <span class="ver-rate" :style="{ color: versionRateColor(ver) }">{{ versionRateText(ver) }}</span>
            </div>
            <div class="ver-preview">{{ ver.skill.slice(0, 90) + (ver.skill.length > 90 ? '…' : '') }}</div>
            <div class="ver-actions">
              <button class="small secondary" :disabled="ver.id === activeVersionId" @click="doActivateVersion(ver.id)">Use</button>
              <button class="small danger"    :disabled="ver.id === activeVersionId" @click="doDeleteVersion(ver.id)">×</button>
            </div>
          </div>
        </template>
      </template>
    </div>

    <!-- Notes section -->
    <div v-if="modelId" class="skill-section">
      <hr>
      <h3>Notes</h3>
      <p v-if="!localNotes.length" class="hint">No notes yet — discoveries will appear here after sessions.</p>
      <div v-for="note in localNotes" :key="note.id" class="note-row">
        <label class="note-toggle">
          <input type="checkbox" :checked="note.enabled" @change="toggleNote(note.id)">
          <span v-if="note.type === 'enforce'" class="note-text">{{ note.text }}</span>
          <span v-else class="note-text"><strong>Blacklist:</strong> {{ (note.words ?? []).join(', ') }}</span>
        </label>
        <span v-if="note.auto" class="note-auto">auto</span>
        <button class="small danger" @click="deleteNote(note.id)">×</button>
      </div>
      <div class="note-add">
        <select v-model="addNoteType" class="note-add-select">
          <option value="enforce">Style enforcement</option>
          <option value="blacklist">Blacklist words</option>
        </select>
        <input
          v-model="addNoteText"
          class="note-add-input"
          :placeholder="addNoteType === 'enforce' ? 'e.g. Adapt photorealistic requests to anime style' : 'comma-separated words'"
          @keydown.enter="addNote"
        >
        <button class="small primary" @click="addNote">Add</button>
      </div>
    </div>

    <div class="panel-actions">
      <button class="primary"               @click="save">Save model</button>
      <button class="secondary"             @click="$emit('cancel')">Cancel</button>
      <button v-if="modelId" class="danger" @click="remove">Delete</button>
    </div>

    <ArchHelpModal
      v-if="showHelp"
      :arch="form.architecture"
      :arch-label="archLabel"
      @close="showHelp = false"
    />
  </div>
</template>

<script setup>
import { reactive, computed, watch, ref } from 'vue';
import { saveModel, deleteModel, loadSkill, saveNotes, refreshSkill as apiRefreshSkill, activateSkillVersion, deleteSkillVersion, setSkillLocked, resetSkillToDefault } from '../stores/config.js';
import ArchHelpModal from './ArchHelpModal.vue';

const props = defineProps({
  modelId:  { type: String, default: null },
  model:    { type: Object, default: null },
  archMeta: { type: Object, default: () => ({}) },
  assets:   { type: Object, default: () => ({}) },
  config:   { type: Object, default: () => ({}) },
});
const emit = defineEmits(['saved', 'deleted', 'cancel']);

// ── Skill / notes state ────────────────────────────────────────────────────────

const skillData      = ref(null);
const localNotes     = ref([]);
const addNoteType    = ref('enforce');
const addNoteText    = ref('');
const correctionNote = ref('');
const refreshing     = ref(false);
const refreshMessage = ref('');

const REFRESH_MESSAGES = {
  locked:   'Not updated: the skill is locked.',
  too_few:  'Not updated: there are not enough results yet. Write a note to update it now.',
  reverted: 'The last version did worse than the one before it, so the earlier one is back in use and locked.',
};

watch(() => props.modelId, async id => {
  skillData.value  = null;
  localNotes.value = [];
  correctionNote.value = '';
  refreshMessage.value = '';
  if (id) {
    skillData.value  = await loadSkill(id).catch(() => null);
    localNotes.value = (skillData.value?.notes ?? []).map(n => ({ ...n }));
  }
}, { immediate: true });

const activeVersionId = computed(() => skillData.value?.activeVersionId ?? null);
const activeVersion   = computed(() => (skillData.value?.versions ?? []).find(v => v.id === activeVersionId.value) ?? null);
const learningOn      = computed(() => props.config.skillRefinement !== false);
const defaultSkill    = computed(() => skillData.value?.defaultSkill ?? null);
// A version without text only counts results for the built-in default.
const usingDefault    = computed(() => !learningOn.value || !activeVersion.value?.skill);
const skillText       = computed(() => usingDefault.value ? defaultSkill.value : activeVersion.value.skill);
const activeAttempts  = computed(() => { const o = activeVersion.value?.outcomes; return o ? o.accepts + o.rejects : 0; });
const minAttempts     = computed(() => skillData.value?.minAttempts ?? 10);
const skillLocked     = computed(() => skillData.value?.skillLocked ?? false);
const learnedVersions = computed(() => (skillData.value?.versions ?? []).filter(v => v.skill).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)));
const canRefresh      = computed(() => !!correctionNote.value.trim() || activeAttempts.value >= minAttempts.value);

const savedArchLabel = computed(() => props.archMeta[props.model?.architecture]?.label || props.model?.architecture);

const skillStatus = computed(() => {
  if (!usingDefault.value) return `learned skill from ${formatDate(activeVersion.value.createdAt)}`;
  return defaultSkill.value ? `built-in default for ${savedArchLabel.value}` : 'none, there is no built-in default for this architecture';
});

const skillProgress = computed(() => {
  if (!learningOn.value) return '"Learn from results" is off in Settings, so the built-in default is always used.';
  if (skillLocked.value) return 'Locked: it stays as it is until you unlock it.';
  if (skillData.value?.autoLearns === false) return 'Video models do not learn on their own. Write a note below to change the guide.';
  if (activeAttempts.value >= minAttempts.value) return 'Enough results collected: it updates after the next session.';
  return `${activeAttempts.value} of ${minAttempts.value} images until the first automatic update.`
    .replace('first', usingDefault.value ? 'first' : 'next');
});

const SOURCE_LABELS = { auto: 'automatic', manual: 'from your note', legacy: 'older version' };
function sourceLabel(source) { return SOURCE_LABELS[source] ?? source; }

const outcomeRate     = computed(() => {
  if (!activeAttempts.value) return 0;
  return Math.round((activeVersion.value.outcomes.accepts / activeAttempts.value) * 100);
});

function versionRateText(ver) {
  const total = ver.outcomes.accepts + ver.outcomes.rejects;
  if (!total) return 'no data';
  return `${ver.outcomes.accepts}/${total} (${Math.round(ver.outcomes.accepts / total * 100)}%)`;
}

function versionRateColor(ver) {
  const total = ver.outcomes.accepts + ver.outcomes.rejects;
  if (!total) return 'var(--muted)';
  const rate = ver.outcomes.accepts / total;
  if (rate >= 0.60) return 'var(--accent)';
  if (rate >= 0.30) return '#e6a817';
  return 'var(--danger, #e05)';
}

function formatDate(iso) {
  const d = new Date(iso);
  return `${d.toLocaleDateString()} ${d.toLocaleTimeString()}`;
}

function genId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2);
}

async function toggleLock() {
  const data = await setSkillLocked(props.modelId, !skillLocked.value);
  skillData.value = data;
}

async function doActivateVersion(versionId) {
  const data = await activateSkillVersion(props.modelId, versionId);
  skillData.value = data;
}

async function doDeleteVersion(versionId) {
  if (!confirm('Delete this skill version?')) return;
  const data = await deleteSkillVersion(props.modelId, versionId);
  skillData.value = data;
}

async function doResetToDefault() {
  const data = await resetSkillToDefault(props.modelId);
  skillData.value = data;
}

async function doRefreshSkill() {
  if (refreshing.value || skillLocked.value) return;
  refreshing.value = true;
  refreshMessage.value = '';
  try {
    const { refresh } = await apiRefreshSkill(props.modelId, correctionNote.value.trim());
    if (refresh?.updated) correctionNote.value = '';
    refreshMessage.value = refresh?.updated ? 'Skill updated.' : (REFRESH_MESSAGES[refresh?.reason] ?? '');
    // Reload via loadSkill to pick up updated skill text AND auto-notes written to model config.
    skillData.value  = await loadSkill(props.modelId).catch(() => skillData.value);
    localNotes.value = (skillData.value?.notes ?? []).map(n => ({ ...n }));
  } catch (err) {
    alert(`Skill refresh failed: ${err.message}`);
  } finally {
    refreshing.value = false;
  }
}

async function persistNotes() {
  await saveNotes(props.modelId, localNotes.value);
  skillData.value  = await loadSkill(props.modelId).catch(() => skillData.value);
}

async function toggleNote(id) {
  const note = localNotes.value.find(n => n.id === id);
  if (note) { note.enabled = !note.enabled; await persistNotes(); }
}

async function deleteNote(id) {
  localNotes.value = localNotes.value.filter(n => n.id !== id);
  await persistNotes();
}

async function addNote() {
  const text = addNoteText.value.trim();
  if (!text) return;
  if (addNoteType.value === 'enforce') {
    localNotes.value.push({ id: genId(), type: 'enforce', enabled: true, auto: false, text });
  } else {
    for (const word of text.split(',').map(w => w.trim()).filter(Boolean)) {
      localNotes.value.push({ id: genId(), type: 'blacklist', words: [word], enabled: true, auto: false });
    }
  }
  addNoteText.value = '';
  await persistNotes();
}

// ── Model form state ───────────────────────────────────────────────────────────

const form = reactive({
  label: '', architecture: '', splitLoad: false,
  checkpoint: '', unetName: '', unetName2: '', clipL: '', t5xxl: '', clipName: '', vaeName: '',
  vae: '', useRefiner: false, refinerCheckpoint: '',
  adapterModel: '', clipVisionModel: '', adapterWeight: '', controlNetModel: '', tileControlNetModel: '', structuralControlNetModel: '', structuralControlNetPreprocessor: 'depth',
  modelQuantization: '', vaePrecision: '',
  distilledLoraName: '', distilledLoraName2: '', enableAudio: false, upscaleModel: '', samplingMode: '', editLoraName: '', slg: true,
  refUnetName: '', audioVaeName: '', refDistilledLoraName: '',
  devices: blankDevices(),
});

// Per-component placement (ComfyUI-MultiGPU). 'auto' = native loader.
function blankDevices() {
  return { unet: 'auto', clip: 'auto', vae: 'auto', audioVae: 'auto', clipVision: 'auto', controlNet: 'auto' };
}
// Model-file pickers: once any file of a kind is tagged for this architecture
// (System page), only tagged files are listed — plus the current value so a
// saved choice never vanishes. "Show all" lifts the filter for this editor.
const showAllFiles = ref(false);
const fileTags = computed(() => props.config?.fileArchTags ?? {});
function files(kind) {
  const all = props.assets?.comfyui?.[kind] ?? [];
  if (showAllFiles.value || !arch.value) return all;
  const tagged = all.filter(f => (fileTags.value[`${kind}:${f}`] ?? []).includes(arch.value));
  if (!tagged.length) return all;
  const current = Object.values(form).filter(v => typeof v === 'string' && all.includes(v) && !tagged.includes(v));
  return [...tagged, ...current];
}
const filteredKinds = computed(() => !showAllFiles.value && arch.value
  ? ['checkpoints', 'unets', 'clips', 'vaes', 'clipVisionModels', 'controlNets', 'modelPatches'].filter(k => (props.assets?.comfyui?.[k] ?? []).some(f => (fileTags.value[`${k}:${f}`] ?? []).includes(arch.value)))
  : []);

const multiGpu = computed(() => !!props.assets?.comfyui?.multiGpu);
const devices  = computed(() => props.assets?.comfyui?.devices ?? []);
const deviceOptions = computed(() => [
  { id: 'auto', label: 'Auto' },
  { id: 'cpu',  label: 'CPU · system RAM' },
  ...devices.value.map(d => ({ id: d.id, label: `${d.id} · ${d.name}${d.vramTotal ? ` (${Math.round(d.vramTotal / 2 ** 30)} GB)` : ''}` })),
]);

watch(() => props.model, m => {
  if (!m) { Object.keys(form).forEach(k => { form[k] = k === 'splitLoad' || k === 'useRefiner' ? false : k === 'slg' ? true : k === 'devices' ? blankDevices() : ''; }); return; }
  form.devices           = { ...blankDevices(), ...(m.devices ?? {}) };
  form.label             = m.label             ?? '';
  form.architecture      = m.architecture      ?? '';
  form.splitLoad         = !!(m.unetName || props.archMeta[m.architecture]?.loadingMode === 'split');
  form.checkpoint        = m.checkpoint        ?? '';
  form.unetName          = m.unetName          ?? '';
  form.unetName2         = m.unetName2         ?? '';
  form.modelQuantization = m.modelQuantization ?? '';
  form.vaePrecision      = m.vaePrecision      ?? '';
  form.clipL             = m.clipL             ?? '';
  form.t5xxl             = m.t5xxl             ?? '';
  form.clipName          = m.clipName          ?? '';
  form.vaeName           = m.vaeName           ?? '';
  form.vae               = m.vae               ?? '';
  form.upscaleModel      = m.upscaleModel      ?? '';
  form.samplingMode      = m.samplingMode      ?? '';
  form.useRefiner        = !!m.refinerCheckpoint;
  form.refinerCheckpoint = m.refinerCheckpoint ?? '';
  form.adapterModel              = m.adapterModel              ?? '';
  form.controlNetModel           = m.controlNetModel           ?? '';
  form.tileControlNetModel       = m.tileControlNetModel       ?? '';
  form.structuralControlNetModel       = m.structuralControlNetModel       ?? '';
  form.structuralControlNetPreprocessor = m.structuralControlNetPreprocessor ?? 'depth';
  form.clipVisionModel           = m.clipVisionModel           ?? '';
  form.adapterWeight             = m.adapterWeight             ?? '';
  form.distilledLoraName         = m.distilledLoraName         ?? '';
  form.enableAudio               = !!m.enableAudio;
  form.editLoraName              = m.editLoraName              ?? '';
  form.distilledLoraName2        = m.distilledLoraName2        ?? '';
  form.slg                       = m.slg !== false;
  form.refUnetName               = m.refUnetName               ?? '';
  form.audioVaeName              = m.audioVaeName              ?? '';
  form.refDistilledLoraName      = m.refDistilledLoraName      ?? '';
}, { immediate: true });

const arch           = computed(() => form.architecture);
const archLabel  = computed(() => props.archMeta[arch.value]?.label || arch.value);
const showHelp   = ref(false);
const loadingMode    = computed(() => props.archMeta[arch.value]?.loadingMode ?? '');
const isForcedSplit  = computed(() => loadingMode.value === 'split');
const canToggleSplit = computed(() => loadingMode.value === 'split-or-checkpoint');
const isSplit        = computed(() => isForcedSplit.value || (canToggleSplit.value && form.splitLoad));
const showCheckpoint = computed(() => !isSplit.value && loadingMode.value !== '');
const showSplitField = computed(() => isSplit.value);
const archNotes      = computed(() => props.archMeta[arch.value]?.notes ?? null);

// 'ipa' for sd15/sdxl, 'redux' for flux/flux2, falsy for others
const adapterModelType = computed(() => props.archMeta[arch.value]?.fields?.adapterModel || null);
const adapterModelList = computed(() => {
  if (adapterModelType.value === 'ipa')   return props.assets?.comfyui?.ipAdapterModels ?? [];
  if (adapterModelType.value === 'redux') return props.assets?.comfyui?.reduxModels ?? [];
  return [];
});

// Asset list the arch's ControlNet weights come from (Anima LLLite files are model patches).
const cnKind = computed(() => props.archMeta[arch.value]?.fields?.controlNetModel === 'model_patch' ? 'modelPatches' : 'controlNets');

function hasField(name) {
  return !!(props.archMeta[arch.value]?.fields?.[name]);
}

// True when a field is declared 'always' — shown in both checkpoint and split modes.
function hasFieldAlways(name) {
  return props.archMeta[arch.value]?.fields?.[name] === 'always';
}

function fieldHint(name) {
  const hint = props.archMeta[arch.value]?.fieldHints?.[name];
  return typeof hint === 'string' ? hint : null;
}

function fieldOptions(name) {
  const val = props.archMeta[arch.value]?.fields?.[name];
  return Array.isArray(val) ? val : null;
}

function fieldLabel(name) {
  return props.archMeta[arch.value]?.fieldLabels?.[name] ?? null;
}

async function save() {
  if (!form.label.trim()) return alert('Enter a name for this model.');
  if (!form.architecture)  return alert('Select an architecture.');

  const data = {
    label:             form.label.trim(),
    architecture:      form.architecture,
    checkpoint:        (!isSplit.value && form.checkpoint)  ? form.checkpoint  : null,
    unetName:          (isSplit.value  && form.unetName)    ? form.unetName    : null,
    unetName2:         (isSplit.value  && form.unetName2)        ? form.unetName2        : null,
    modelQuantization: (isSplit.value  && form.modelQuantization) ? form.modelQuantization : null,
    vaePrecision:      (isSplit.value  && form.vaePrecision)      ? form.vaePrecision      : null,
    vaeName:           (isSplit.value  && form.vaeName)     ? form.vaeName     : null,
    clipL:             (isSplit.value  && form.clipL)       ? form.clipL       : null,
    t5xxl:             (isSplit.value  && form.t5xxl)       ? form.t5xxl       : null,
    clipName:          ((isSplit.value || hasFieldAlways('clipName')) && form.clipName) ? form.clipName : null,
    distilledLoraName: hasField('distilledLoraName') ? (form.distilledLoraName || null) : null,
    enableAudio:       hasField('enableAudio') ? form.enableAudio : null,
    distilledLoraName2: hasField('distilledLoraName2') ? (form.distilledLoraName2 || null) : null,
    upscaleModel:      hasField('upscaleModel') ? (form.upscaleModel || null) : null,
    samplingMode:      fieldOptions('samplingMode') ? (form.samplingMode || null) : null,
    editLoraName:      hasField('editLoraName') ? (form.editLoraName || null) : null,
    slg:               hasField('slg') ? form.slg : null,
    refUnetName:          (isSplit.value && hasField('refUnetName'))  ? (form.refUnetName  || null) : null,
    audioVaeName:         ((isSplit.value || hasFieldAlways('audioVaeName')) && hasField('audioVaeName')) ? (form.audioVaeName || null) : null,
    refDistilledLoraName: hasField('refDistilledLoraName') ? (form.refDistilledLoraName || null) : null,
    devices:              { ...form.devices },   // server drops 'auto' entries
    vae:               form.vae              || null,
    refinerCheckpoint: (form.useRefiner && form.refinerCheckpoint) ? form.refinerCheckpoint : null,
    adapterModel:              form.adapterModel              || null,
    controlNetModel:           form.controlNetModel           || null,
    tileControlNetModel:       form.tileControlNetModel       || null,
    structuralControlNetModel:       form.structuralControlNetModel       || null,
    structuralControlNetPreprocessor: form.structuralControlNetModel ? (form.structuralControlNetPreprocessor || 'depth') : null,
    clipVisionModel:           form.clipVisionModel           || null,
    adapterWeight:     form.adapterWeight !== '' ? Number(form.adapterWeight) : null,
  };

  await saveModel(props.modelId, data);
  emit('saved');
}

async function remove() {
  if (!confirm(`Delete "${props.model?.label}"?`)) return;
  await deleteModel(props.modelId);
  emit('deleted');
}
</script>
