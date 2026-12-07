import {
  filterImageLoras,
  filterImageVaes,
  filterVideoLoras,
  filterVideoVaes,
  filterVideoTextEncoders,
  resolveImageSelection,
  resolveVideoSelection
} from "./modelPairing.js";
import {
  getVideoFrameRule,
  snapFramesForEngine,
  durationToFrames,
  framesToDuration,
  formatVideoDurationSummary,
  canResumeVideoJob,
  canStopGeneration,
  planSceneClips,
  formatScenePlanSummary
} from "./videoControls.js";

const LAST_VIDEO_JOB_KEY = "studio_last_video_job";

function loadSavedVideoJob() {
  try {
    const raw = localStorage.getItem(LAST_VIDEO_JOB_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveLastVideoJob(job) {
  state.lastVideoJob = job ? { ...job } : null;
  try {
    if (job) localStorage.setItem(LAST_VIDEO_JOB_KEY, JSON.stringify(job));
    else localStorage.removeItem(LAST_VIDEO_JOB_KEY);
  } catch {
    // ignore storage errors
  }
}

const state = {
  system: null,
  catalog: null,
  localModels: {},
  ollamaModels: [],
  downloads: new Map(),
  gallery: [],
  galleryFilter: "all",
  imgMode: "txt2img",
  vidMode: "single",
  sceneScript: [],
  activeSceneJob: null,
  uploadedImgFile: "",
  uploadedImgMeta: null,
  uploadedVidFile: "",
  uploadedLsVideoFile: "",
  uploadedLsAudioFile: "",
  chatHistory: [],
  activeLightboxItem: null,
  activePrompts: { image: null, video: null, lipsync: null },
  activeProgress: { image: null, video: null, lipsync: null },
  lastVideoJob: loadSavedVideoJob(),
  pollingPrompts: new Set(),
  promptTerminal: new Map()
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function toast(msg, type = "info") {
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = msg;
  $("#toast-container").appendChild(el);
  setTimeout(() => el.remove(), 4500);
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// Navigation
const TAB_TITLES = {
  dashboard: "Dashboard & Engine",
  image: "Image Studio",
  video: "Video Studio",
  lipsync: "Lip Sync Studio",
  chat: "Uncensored LLM Chat",
  models: "Model Hub",
  gallery: "Media Gallery",
  comfy: "ComfyUI Node Editor"
};

function switchTab(tab) {
  $$(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  $$(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${tab}`));
  $("#page-title").textContent = TAB_TITLES[tab] || "Studio";
  if (tab === "gallery") loadGallery();
  if (tab === "lipsync") refreshLipSyncGalleryVideos();
  if (tab === "models") { loadLocalModels(); loadDownloads(); }
  if (tab === "comfy") {
    const iframe = $("#comfy-iframe");
    const targetUrl = state.system?.comfy?.baseUrl || "http://127.0.0.1:8188";
    if (iframe.src === "about:blank" || !iframe.src.startsWith(targetUrl)) {
      iframe.src = targetUrl;
    }
  }
}

$$(".nav-btn").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));

// SSE Realtime Events
function connectSSE() {
  const es = new EventSource("/api/events");
  es.addEventListener("comfy_log", (e) => {
    const entry = JSON.parse(e.data);
    appendLog(entry);
  });
  es.addEventListener("comfy_status", (e) => {
    const st = JSON.parse(e.data);
    renderComfyStatus(st);
  });
  es.addEventListener("download_progress", (e) => {
    const job = JSON.parse(e.data);
    state.downloads.set(job.id, job);
    renderDownloads();
    if (job.status === "completed") {
      toast(`Downloaded ${job.filename}`, "success");
      loadLocalModels();
      refreshSystem();
    } else if (job.status === "error") {
      toast(`Download failed (${job.filename}): ${job.error}`, "error");
    }
  });
  es.addEventListener("generation_progress", (e) => {
    const progress = JSON.parse(e.data);
    handleGenerationProgress(progress);
  });
  es.addEventListener("scene_progress", (e) => {
    const sceneJob = JSON.parse(e.data);
    handleSceneProgress(sceneJob);
  });
}

function appendLog(entry) {
  const pre = $("#comfy-console");
  if (!pre) return;
  const line = `[${entry.stream}] ${entry.line}\n`;
  pre.textContent += line;
  pre.scrollTop = pre.scrollHeight;
}

function renderComfyStatus(st) {
  const badge = $("#sb-comfy");
  const dashVal = $("#dash-comfy-status");
  const dashMeta = $("#dash-comfy-meta");
  const startBtn = $("#btn-top-start");
  const stopBtn = $("#btn-top-stop");
  const openBtn = $("#btn-open-comfy");

  const status = st.alive ? "running" : st.status;
  if (openBtn && st.baseUrl) openBtn.href = st.baseUrl;

  if (status === "running") {
    badge.className = "badge badge-on";
    badge.textContent = "Running";
    dashVal.textContent = "Running";
    dashMeta.textContent = `${st.baseUrl} · PID ${st.pid || "external"}`;
    startBtn.classList.add("hidden");
    stopBtn.classList.remove("hidden");
  } else if (status === "starting") {
    badge.className = "badge badge-warn";
    badge.textContent = "Starting...";
    dashVal.textContent = "Starting...";
    dashMeta.textContent = "Loading ComfyUI & PyTorch...";
    startBtn.classList.add("hidden");
    stopBtn.classList.remove("hidden");
  } else {
    badge.className = "badge badge-off";
    badge.textContent = status === "error" ? "Error" : "Stopped";
    dashVal.textContent = status === "error" ? "Error" : "Stopped";
    dashMeta.textContent = st.venvInstalled ? "Ready to launch" : "Python runtime unavailable";
    startBtn.classList.remove("hidden");
    stopBtn.classList.add("hidden");
  }
}

async function refreshSystem() {
  try {
    const sys = await api("/api/system");
    state.system = sys;
    state.ollamaModels = sys.ollama?.models || [];

    $("#sb-gpu").textContent = sys.gpu.name.replace("AMD Radeon ", "").replace("NVIDIA GeForce ", "");
    $("#dash-gpu-name").textContent = sys.gpu.name;
    $("#dash-gpu-meta").textContent = `${sys.gpu.backend} · Driver ${sys.gpu.driverVersion}`;
    $("#dash-launch-meta").textContent = `Detected ${sys.gpu.name} with ${sys.gpu.backend}`;

    renderComfyStatus(sys.comfy);

    // Ollama status
    const ob = $("#sb-ollama");
    if (sys.ollama.running) {
      ob.className = "badge badge-on";
      ob.textContent = `${sys.ollama.models.length} models`;
      $("#dash-ollama-status").textContent = `Online (${sys.ollama.models.length} models)`;
      $("#dash-ollama-meta").textContent = sys.ollama.models[0]?.name || "Ready to pull uncensored LLMs";
    } else {
      ob.className = "badge badge-off";
      ob.textContent = "Offline";
      $("#dash-ollama-status").textContent = "Offline";
      $("#dash-ollama-meta").textContent = "Start Ollama desktop/service to use local LLMs";
    }

    // Disks
    const cDrive = sys.disks.find((d) => d.drive === "C:");
    if (cDrive) {
      $("#sb-disk").innerHTML = `<div class="status-row"><span>C: Free</span><span style="color:${cDrive.freeGB < 15 ? '#f59e0b' : '#4ade80'}">${cDrive.freeGB} GB</span></div>`;
    }
    $("#dash-disks").innerHTML = sys.disks
      .map(
        (d) => `
      <div class="disk-item">
        <div class="row between">
          <strong>${d.drive}</strong>
          <span class="muted">${d.freeGB} GB free / ${d.totalGB} GB</span>
        </div>
        <div class="disk-bar">
          <div class="disk-bar-fill ${d.freeGB < 15 ? "low" : ""}" style="width:${d.percentUsed}%"></div>
        </div>
      </div>`
      )
      .join("");

    // Config fields (only populate once if untouched)
    const cfg = sys.comfy.config;
    if (cfg && !$("#cfg-port").dataset.loaded) {
      $("#cfg-gpu-backend").value = cfg.gpuBackend || "auto";
      $("#cfg-vram").value = cfg.vramMode || "normalvram";
      $("#cfg-port").value = cfg.port || 8188;
      $("#cfg-pt-attn").checked = !!cfg.pytorchCrossAttention;
      $("#cfg-fp16-vae").checked = !!cfg.fp16Vae;
      $("#cfg-extra-models").value = cfg.extraModelsPath || "";
      $("#cfg-extra-args").value = cfg.extraArgs || "";
      $("#cfg-port").dataset.loaded = "1";
    }

    // Update download destination dropdowns to reflect & default to Extra Models Path when configured
    const extraPath = (cfg?.extraModelsPath || "").trim();
    const defaultModelsPath = sys.paths?.modelsRoots?.[0];
    ["#dl-dest-img", "#dl-dest-vid", "#custom-dest"].forEach((sel) => {
      const el = $(sel);
      if (!el) return;
      const defaultOpt = el.querySelector('option[value="default"]');
      if (defaultOpt && defaultModelsPath) {
        defaultOpt.textContent = `Default (${defaultModelsPath})`;
      }
      const extraOpt = el.querySelector('option[value="extra"]');
      if (extraOpt) {
        extraOpt.textContent = extraPath
          ? `Extra Models Path (${extraPath})`
          : "Extra Models Path (configured in Dashboard)";
      }
      if (extraPath && !el.dataset.userChanged) {
        el.value = "extra";
      }
    });

    populateOllamaSelect();
    renderCatalog();
  } catch (err) {
    console.error(err);
  }
}

function populateOllamaSelect() {
  const sel = $("#chat-model");
  const prev = sel.value;
  if (!state.ollamaModels.length) {
    sel.innerHTML = `<option value="">No Ollama models found</option>`;
    return;
  }
  sel.innerHTML = state.ollamaModels
    .map((m) => `<option value="${m.name}">${m.name} (${m.sizeGB} GB)</option>`)
    .join("");
  if (prev && state.ollamaModels.some((m) => m.name === prev)) {
    sel.value = prev;
  } else {
    const uncensored = state.ollamaModels.find((m) => /abliterated|dolphin|uncensored/i.test(m.name));
    if (uncensored) sel.value = uncensored.name;
  }
}

async function loadLocalModels() {
  try {
    const data = await api("/api/models/local");
    state.localModels = data.models || {};
    populateModelDropdowns();
    renderLocalModelsList();
  } catch (err) {
    console.error(err);
  }
}

function populateModelDropdowns() {
  const ckpts = state.localModels.checkpoints || [];
  const imageCkpts = ckpts.filter((model) => !model.compatibility || model.compatibility === "image");
  const diffs = state.localModels.diffusion_models || [];
  const loras = state.localModels.loras || [];
  const vaes = state.localModels.vae || [];
  const clips = state.localModels.text_encoders || [];

  const fill = (id, items, emptyLabel, allowNone = false) => {
    const el = $(id);
    const prev = el.value;
    let html = allowNone ? `<option value="">None</option>` : "";
    if (!items.length && !allowNone) {
      html = `<option value="">${emptyLabel}</option>`;
    } else {
      html += items.map((m) => `<option value="${m.name}">${m.name} (${m.sizeGB} GB)</option>`).join("");
    }
    el.innerHTML = html;
    if (prev && items.some((m) => m.name === prev)) el.value = prev;
  };

  fill("#img-checkpoint", imageCkpts, "No image checkpoints — download DreamShaper or another image model");
  fill("#img-lora", filterImageLoras(loras), "None", true);
  fill("#img-vae", filterImageVaes(vaes), "Baked-in VAE", true);
  fill("#vid-lora", filterVideoLoras(loras, $("#vid-engine").value), "None", true);
  syncImageModelPair("init", imageCkpts, vaes, loras);

  // Video model list depends on engine
  updateVideoModelSelects(ckpts, diffs, clips, vaes, "init", loras);
}

function syncImageModelPair(
  changedField = "init",
  imageCkpts = (state.localModels.checkpoints || []).filter((model) => !model.compatibility || model.compatibility === "image"),
  vaes = state.localModels.vae || [],
  loras = state.localModels.loras || []
) {
  const ckptEl = $("#img-checkpoint");
  const vaeEl = $("#img-vae");
  const loraEl = $("#img-lora");
  const resolved = resolveImageSelection({
    checkpoint: ckptEl.value,
    vae: vaeEl.value,
    lora: loraEl.value,
    changedField,
    checkpoints: imageCkpts,
    vaes,
    loras
  });
  if (ckptEl.value !== resolved.checkpoint) ckptEl.value = resolved.checkpoint;
  if (vaeEl.value !== resolved.vae) vaeEl.value = resolved.vae;
  if (loraEl.value !== resolved.lora) loraEl.value = resolved.lora;
  if (changedField !== "init" && resolved.changes.length) {
    toast(`Auto-paired: ${resolved.changes.map((c) => c.reason).join("; ")}`, "info");
  }
  if (changedField !== "init" && resolved.warnings.length) {
    toast(resolved.warnings.join(" "), "error");
  }
}

function getVideoModelsForEngine(
  engine,
  ckpts = state.localModels.checkpoints || [],
  diffs = state.localModels.diffusion_models || []
) {
  if (engine === "wan21") return diffs;
  return ckpts.filter((model) => model.compatibility === (engine === "svd" ? "svd" : "ltxv"));
}

function syncVideoModelPair(
  changedField = "init",
  ckpts = state.localModels.checkpoints || [],
  diffs = state.localModels.diffusion_models || [],
  clips = state.localModels.text_encoders || [],
  vaes = state.localModels.vae || [],
  loras = state.localModels.loras || []
) {
  const engine = $("#vid-engine").value;
  const modelEl = $("#vid-model");
  const clipEl = $("#vid-clip");
  const vaeEl = $("#vid-vae");
  const loraEl = $("#vid-lora");
  const models = getVideoModelsForEngine(engine, ckpts, diffs);
  const resolved = resolveVideoSelection({
    engine,
    model: modelEl.value,
    vae: vaeEl.value,
    textEncoder: clipEl.value,
    lora: loraEl.value,
    changedField,
    models,
    vaes,
    clips,
    loras
  });
  if (modelEl.value !== resolved.model) modelEl.value = resolved.model;
  if (clipEl.value !== resolved.textEncoder) clipEl.value = resolved.textEncoder;
  if (vaeEl.value !== resolved.vae) vaeEl.value = resolved.vae;
  if (loraEl.value !== resolved.lora) loraEl.value = resolved.lora;
  if (changedField !== "init" && resolved.changes.length) {
    toast(`Auto-paired: ${resolved.changes.map((c) => c.reason).join("; ")}`, "info");
  }
  if (changedField !== "init" && resolved.warnings.length) {
    toast(resolved.warnings.join(" "), "error");
  }
}

function updateVideoModelSelects(
  ckpts = state.localModels.checkpoints || [],
  diffs = state.localModels.diffusion_models || [],
  clips = state.localModels.text_encoders || [],
  vaes = state.localModels.vae || [],
  changedField = "engine",
  loras = state.localModels.loras || []
) {
  const engine = $("#vid-engine").value;
  const isWan = engine === "wan21";
  const isSvd = engine === "svd";
  const isScene = state.vidMode === "scene";

  $("#vid-wan-extras").classList.toggle("hidden", isSvd);
  $("#vid-vae").closest("label")?.classList.toggle("hidden", !isWan);
  $("#vid-lora-extras").classList.toggle("hidden", !isWan);
  $("#vid-svd-extras").classList.remove("hidden");
  $("#vid-motion-wrap")?.classList.toggle("hidden", !isSvd);
  const uploadLbl = $("#vid-upload-label");
  if (uploadLbl) {
    uploadLbl.textContent = isSvd
      ? isScene
        ? "Start Image (Required — SVD Clip 1 Starting Frame)"
        : "Start Image (Required — SVD Starting Frame)"
      : isScene
      ? "Start Image (Optional — Anchors Clip 1 Starting Frame)"
      : "Start Image (Optional — Image → Video Starting Frame)";
  }
  $("#vid-prompt-wrap").classList.toggle("hidden", isSvd || isScene);
  $("#vid-neg-wrap").classList.toggle("hidden", isSvd);

  const modelEl = $("#vid-model");
  const previous = modelEl.value;
  const list = getVideoModelsForEngine(engine, ckpts, diffs);
  modelEl.innerHTML = list.length
    ? list.map((m) => `<option value="${m.name}">${m.name} (${m.sizeGB} GB)</option>`).join("")
    : `<option value="">No ${isWan ? "Wan diffusion models" : isSvd ? "SVD" : "LTX"} found — download in Model Hub</option>`;
  if (previous && list.some((model) => model.name === previous)) modelEl.value = previous;

  const clipEl = $("#vid-clip");
  const prevClip = clipEl.value;
  const filteredClips = filterVideoTextEncoders(clips, engine);
  clipEl.innerHTML = filteredClips.length
    ? filteredClips.map((m) => `<option value="${m.name}">${m.name} (${m.sizeGB} GB)</option>`).join("")
    : `<option value="">Download ${isWan ? "UMT5-XXL FP8" : "T5-XXL FP8"} in Model Hub</option>`;
  if (prevClip && filteredClips.some((m) => m.name === prevClip)) clipEl.value = prevClip;

  const vaeEl = $("#vid-vae");
  const prevVae = vaeEl.value;
  const filteredVaes = filterVideoVaes(vaes, engine);
  vaeEl.innerHTML = filteredVaes.length
    ? filteredVaes.map((m) => `<option value="${m.name}">${m.name} (${m.sizeGB} GB)</option>`).join("")
    : `<option value="">Download Wan 2.1 VAE in Model Hub</option>`;
  if (prevVae && filteredVaes.some((m) => m.name === prevVae)) {
    vaeEl.value = prevVae;
  }

  const loraEl = $("#vid-lora");
  const prevLora = loraEl.value;
  const filteredLoras = filterVideoLoras(loras, engine);
  loraEl.innerHTML =
    `<option value="">None</option>` +
    filteredLoras.map((m) => `<option value="${m.name}">${m.name} (${m.sizeGB} GB)</option>`).join("");
  if (prevLora && filteredLoras.some((m) => m.name === prevLora)) {
    loraEl.value = prevLora;
  }

  syncVideoModelPair(changedField, ckpts, diffs, clips, vaes, loras);
  updateSceneModelTip();
}

$("#vid-engine").addEventListener("change", () => {
  updateVideoModelSelects(undefined, undefined, undefined, undefined, "engine");
  syncVideoDurationUI("engine");
  syncScenePlanUI();
});
$("#vid-model").addEventListener("change", () => {
  syncVideoModelPair("model");
  updateSceneModelTip();
});
$("#vid-vae").addEventListener("change", () => syncVideoModelPair("vae"));
$("#vid-clip").addEventListener("change", () => syncVideoModelPair("textEncoder"));
$("#vid-lora").addEventListener("change", () => syncVideoModelPair("lora"));
$("#img-checkpoint").addEventListener("change", () => syncImageModelPair("checkpoint"));
$("#img-vae").addEventListener("change", () => syncImageModelPair("vae"));
$("#img-lora").addEventListener("change", () => syncImageModelPair("lora"));

function syncVideoDurationUI(source = "init") {
  const engine = $("#vid-engine")?.value || "wan21";
  const framesEl = $("#vid-frames");
  const fpsEl = $("#vid-fps");
  const durEl = $("#vid-duration");
  const summaryEl = $("#vid-duration-summary");
  if (!framesEl || !fpsEl || !durEl) return;

  const rule = getVideoFrameRule(engine);
  framesEl.min = String(rule.min);
  framesEl.max = String(rule.max);
  framesEl.step = String(rule.step);

  const fps = Math.max(1, Number(fpsEl.value) || 16);
  let frames = Number(framesEl.value) || 33;

  if (source === "duration") {
    const sec = Number(durEl.value);
    if (Number.isFinite(sec) && sec > 0) {
      frames = durationToFrames(sec, fps, engine);
      framesEl.value = String(frames);
    }
  } else if (source === "engine") {
    frames = snapFramesForEngine(frames, engine);
    framesEl.value = String(frames);
    durEl.value = String(framesToDuration(frames, fps));
  } else {
    durEl.value = String(framesToDuration(frames, fps));
  }

  if (summaryEl) {
    summaryEl.textContent = formatVideoDurationSummary(frames, fps, engine);
  }
}

$("#vid-duration")?.addEventListener("input", () => syncVideoDurationUI("duration"));
$("#vid-duration")?.addEventListener("change", () => syncVideoDurationUI("frames"));
$("#vid-frames")?.addEventListener("input", () => syncVideoDurationUI("frames"));
$("#vid-frames")?.addEventListener("change", () => {
  const engine = $("#vid-engine")?.value || "wan21";
  const snapped = snapFramesForEngine($("#vid-frames").value, engine);
  $("#vid-frames").value = String(snapped);
  syncVideoDurationUI("frames");
});
$("#vid-fps")?.addEventListener("input", () => {
  syncVideoDurationUI("fps");
  syncScenePlanUI();
});
$$("[data-vid-sec]").forEach((btn) =>
  btn.addEventListener("click", () => {
    const sec = Number(btn.dataset.vidSec);
    if (!Number.isFinite(sec)) return;
    $("#vid-duration").value = String(sec);
    syncVideoDurationUI("duration");
    syncVideoDurationUI("frames");
  })
);

// ComfyUI controls
$("#btn-top-start").addEventListener("click", async () => {
  try {
    await api("/api/comfy/start", { method: "POST" });
    toast("Starting ComfyUI...", "info");
  } catch (err) {
    toast(err.message, "error");
  }
});

$("#btn-top-stop").addEventListener("click", async () => {
  try {
    await api("/api/comfy/stop", { method: "POST" });
    toast("ComfyUI stopped", "info");
  } catch (err) {
    toast(err.message, "error");
  }
});

$("#btn-restart-comfy").addEventListener("click", async () => {
  try {
    await saveConfig();
    await api("/api/comfy/restart", { method: "POST" });
    toast("Restarting ComfyUI...", "info");
  } catch (err) {
    toast(err.message, "error");
  }
});

async function saveConfig() {
  const body = {
    gpuBackend: $("#cfg-gpu-backend").value,
    vramMode: $("#cfg-vram").value,
    port: Number($("#cfg-port").value || 8188),
    pytorchCrossAttention: $("#cfg-pt-attn").checked,
    fp16Vae: $("#cfg-fp16-vae").checked,
    extraModelsPath: $("#cfg-extra-models").value.trim(),
    extraArgs: $("#cfg-extra-args").value.trim()
  };
  await api("/api/comfy/config", { method: "POST", body });
  toast("Settings saved", "success");
  loadLocalModels();
}
async function copyTextToClipboard(text, successMsg = "Copied to clipboard") {
  if (!text) return toast("Nothing to copy", "error");
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    toast(successMsg, "success");
  } catch (err) {
    toast(`Copy failed: ${err.message}`, "error");
  }
}

function buildErrorDebugLog(kind) {
  const p = state.activeProgress[kind];
  const consoleText = ($("#comfy-console")?.textContent || "").trim();
  const tailLines = consoleText ? consoleText.split(/\r?\n/).slice(-60).join("\n") : "(console empty)";
  const parts = [`[${kind.toUpperCase()} STUDIO ERROR]`];
  if (p?.error) parts.push(`Error: ${p.error}`);
  if (p?.promptId) parts.push(`Prompt ID: ${p.promptId}`);
  parts.push("", "--- ComfyUI Console (last 60 lines) ---", tailLines);
  return parts.join("\n");
}

$("#btn-save-cfg").addEventListener("click", () => saveConfig().catch((e) => toast(e.message, "error")));
$("#btn-copy-logs").addEventListener("click", () =>
  copyTextToClipboard(($("#comfy-console").textContent || "").trim(), "Console log copied")
);
$("#btn-clear-logs").addEventListener("click", () => ($("#comfy-console").textContent = ""));
$("#btn-copy-img-error").addEventListener("click", () =>
  copyTextToClipboard(buildErrorDebugLog("image"), "Image error log copied")
);
$("#btn-copy-vid-error").addEventListener("click", () =>
  copyTextToClipboard(buildErrorDebugLog("video"), "Video error log copied")
);

// Image Studio
function updateImgResizeNote(applied = false) {
  const noteEl = $("#img-resize-note");
  if (!noteEl) return;
  const [targetW, targetH] = ($("#img-preset")?.value || "1024x1024").split("x").map(Number);
  const meta = state.uploadedImgMeta;
  if (meta && meta.width && meta.height) {
    if (meta.width !== targetW || meta.height !== targetH) {
      noteEl.textContent = applied
        ? `Note: Source image (${meta.width} × ${meta.height}) has been resized (center-cropped) to ${targetW} × ${targetH}.`
        : `Note: Source image (${meta.width} × ${meta.height}) will be automatically resized (center-cropped) to ${targetW} × ${targetH} before encoding.`;
    } else {
      noteEl.textContent = `Source image matches target resolution (${targetW} × ${targetH}).`;
    }
  } else {
    noteEl.textContent = applied
      ? `Note: Source image has been resized (center-cropped) to ${targetW} × ${targetH}.`
      : `Note: Source images are automatically resized (center-cropped) to ${targetW} × ${targetH} before encoding.`;
  }
}

$$("[data-img-mode]").forEach((btn) =>
  btn.addEventListener("click", () => {
    state.imgMode = btn.dataset.imgMode;
    $$("[data-img-mode]").forEach((b) => b.classList.toggle("active", b === btn));
    $("#img2img-box").classList.toggle("hidden", state.imgMode !== "img2img");
    if (state.imgMode === "img2img") updateImgResizeNote();
  })
);

$("#img-preset")?.addEventListener("change", () => {
  if (state.imgMode === "img2img") updateImgResizeNote();
});

$("#img-denoise").addEventListener("input", (e) => ($("#img-denoise-val").textContent = e.target.value));

function readImageDimensions(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

async function uploadImageFile(fileInput) {
  const file = fileInput.files?.[0];
  if (!file) return { filename: "", meta: null };
  const dataUrl = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
  const [meta, res] = await Promise.all([
    readImageDimensions(dataUrl),
    api("/api/comfy/upload-image", {
      method: "POST",
      body: { dataUrl, filename: file.name }
    })
  ]);
  return { filename: res.filename, meta, dataUrl };
}

$("#img-upload").addEventListener("change", async (e) => {
  try {
    const { filename, meta } = await uploadImageFile(e.target);
    state.uploadedImgFile = filename;
    state.uploadedImgMeta = meta;
    updateImgResizeNote();
    const [targetW, targetH] = ($("#img-preset")?.value || "1024x1024").split("x").map(Number);
    if (meta && (meta.width !== targetW || meta.height !== targetH)) {
      toast(`Uploaded ${filename} (${meta.width}×${meta.height}) — will be resized to ${targetW}×${targetH}`, "info");
    } else {
      toast(`Uploaded ${filename}`, "success");
    }
  } catch (err) {
    toast(err.message, "error");
  }
});

function renderVideoStartImagePreview(dataUrl = "", filename = "", meta = null) {
  const wrap = $("#vid-upload-preview");
  const thumb = $("#vid-upload-thumb");
  const nameEl = $("#vid-upload-name");
  const dimsEl = $("#vid-upload-dims");
  const clearBtn = $("#btn-vid-clear-upload");
  const hasImg = Boolean(filename);
  if (wrap) wrap.classList.toggle("hidden", !hasImg);
  if (clearBtn) clearBtn.classList.toggle("hidden", !hasImg);
  if (thumb) thumb.src = hasImg ? dataUrl : "";
  if (nameEl) nameEl.textContent = filename || "";
  if (dimsEl) {
    dimsEl.textContent =
      meta && meta.width && meta.height
        ? `${meta.width} × ${meta.height} · Starting frame ready`
        : hasImg
        ? "Starting frame ready"
        : "";
  }
  if (state.sceneScript.length) {
    renderSceneScriptList(state.sceneScript);
  }
}

$("#vid-upload").addEventListener("change", async (e) => {
  try {
    const { filename, meta, dataUrl } = await uploadImageFile(e.target);
    state.uploadedVidFile = filename;
    renderVideoStartImagePreview(dataUrl, filename, meta);
    if (filename) {
      toast(`Starting frame uploaded: ${filename}`, "success");
    }
  } catch (err) {
    toast(err.message, "error");
  }
});

$("#btn-vid-clear-upload")?.addEventListener("click", () => {
  state.uploadedVidFile = "";
  const input = $("#vid-upload");
  if (input) input.value = "";
  renderVideoStartImagePreview("", "", null);
  toast("Cleared starting frame (using Text-to-Video)", "info");
});

function getStudioElements(kind) {
  const prefix = kind === "video" ? "vid" : kind === "lipsync" ? "ls" : "img";
  return {
    statusEl: $(`#${prefix}-status`),
    previewBox: $(`#${prefix}-preview-box`),
    wrapEl: $(`#${prefix}-progress-wrap`),
    dotEl: $(`#${prefix}-progress-dot`),
    labelEl: $(`#${prefix}-progress-label`),
    pctEl: $(`#${prefix}-progress-pct`),
    fillEl: $(`#${prefix}-progress-fill`),
    hintEl: $(`#${prefix}-progress-hint`),
    elapsedEl: $(`#${prefix}-progress-elapsed`),
    errorActionsEl: $(`#${prefix}-error-actions`),
    stopBtn: $(`#btn-interrupt-${prefix}`)
  };
}

function updateStopButton(kind) {
  const { stopBtn } = getStudioElements(kind);
  if (!stopBtn) return;
  const active = canStopGeneration(state.activeProgress[kind]);
  stopBtn.disabled = !active;
  stopBtn.title = active ? "Stop the current generation" : "No active generation to stop";
}

function formatDuration(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
}

function formatEtaText(progress, kind) {
  const phase = progress.phase || "running";
  if (phase === "completed") return "Output ready";
  if (phase === "error") return progress.error || "Check Dashboard Console for details";
  if (phase === "interrupted") {
    return kind === "video"
      ? "Stopped by user — click Resume to re-run with the same settings & seed"
      : "Stopped by user";
  }
  if (phase === "queued") {
    return progress.queuePosition && progress.queuePosition > 1
      ? `Waiting in queue (position #${progress.queuePosition})...`
      : "Waiting for ComfyUI worker...";
  }
  if (phase === "decoding") {
    return kind === "video"
      ? "Decoding video frames on GPU (may take a minute)..."
      : "Decoding image on GPU...";
  }
  if (phase === "saving") return "Writing output file...";
  if (phase === "sampling" && progress.step > 0 && progress.maxSteps > 0) {
    const startMs = progress.samplingStartedAt || progress.startedAt;
    if (startMs) {
      const elapsedSec = Math.max(1, (Date.now() - startMs) / 1000);
      const secPerStep = elapsedSec / progress.step;
      const remainingSteps = Math.max(0, progress.maxSteps - progress.step);
      const etaMs = remainingSteps * secPerStep * 1000;
      const pace = secPerStep >= 10 ? `${Math.round(secPerStep)}s/step` : `${secPerStep.toFixed(1)}s/step`;
      return remainingSteps > 0
        ? `Working on GPU · ~${pace} · ~${formatDuration(etaMs)} left`
        : `Finishing final step (~${pace})...`;
    }
    return "Sampling on GPU...";
  }
  return kind === "video"
    ? "Working on GPU — video models take time to load & sample"
    : "Working on GPU...";
}

let progressTickTimer = null;
function ensureProgressTicker() {
  const hasActive = ["image", "video"].some((k) => {
    const p = state.activeProgress[k];
    return p && !["completed", "error", "interrupted"].includes(p.phase);
  });
  if (hasActive && !progressTickTimer) {
    progressTickTimer = setInterval(() => {
      let stillActive = false;
      for (const k of ["image", "video"]) {
        const p = state.activeProgress[k];
        if (!p || ["completed", "error", "interrupted"].includes(p.phase)) continue;
        stillActive = true;
        const { hintEl, elapsedEl } = getStudioElements(k);
        if (elapsedEl && p.startedAt) {
          elapsedEl.textContent = `Elapsed ${formatDuration(Date.now() - p.startedAt)}`;
        }
        if (hintEl) {
          hintEl.textContent = formatEtaText(p, k);
        }
      }
      if (!stillActive && progressTickTimer) {
        clearInterval(progressTickTimer);
        progressTickTimer = null;
      }
    }, 1000);
  } else if (!hasActive && progressTickTimer) {
    clearInterval(progressTickTimer);
    progressTickTimer = null;
  }
}

function renderGenerationProgress(kind, progress) {
  const { statusEl, wrapEl, dotEl, labelEl, pctEl, fillEl, hintEl, elapsedEl, errorActionsEl } = getStudioElements(kind);
  if (!wrapEl || !fillEl) return;

  if (!progress) {
    state.activeProgress[kind] = null;
    wrapEl.classList.add("hidden");
    if (errorActionsEl) errorActionsEl.classList.add("hidden");
    updateStopButton(kind);
    if (kind === "video") updateVideoResumeButtons();
    ensureProgressTicker();
    return;
  }

  const prev = state.activeProgress[kind];
  const startedAt =
    progress.startedAt ||
    (prev && (!progress.promptId || prev.promptId === progress.promptId) ? prev.startedAt : Date.now());
  const normalized = { ...progress, startedAt };
  state.activeProgress[kind] = normalized;

  wrapEl.classList.remove("hidden");
  const pct = Math.min(100, Math.max(0, Number(normalized.percent || 0)));
  const phase = normalized.phase || "running";
  const label = normalized.stageLabel || "Generating...";
  const isTerminal = ["completed", "error", "interrupted"].includes(phase);

  labelEl.textContent = label;
  if (phase === "completed") {
    pctEl.textContent = "100%";
  } else if (phase === "error") {
    pctEl.textContent = "Failed";
  } else if (phase === "interrupted") {
    pctEl.textContent = "Stopped";
  } else if (normalized.indeterminate && pct <= 15) {
    pctEl.textContent = phase === "queued" ? "Queued" : "...";
  } else {
    pctEl.textContent = `${pct}%`;
  }

  fillEl.style.width = `${phase === "completed" ? 100 : pct}%`;
  fillEl.classList.toggle("indeterminate", !!normalized.indeterminate && !isTerminal);
  fillEl.classList.toggle("active-pulse", !normalized.indeterminate && !isTerminal);
  fillEl.classList.toggle("complete", phase === "completed");
  fillEl.classList.toggle("error", phase === "error");
  fillEl.classList.toggle("interrupted", phase === "interrupted");

  if (dotEl) {
    dotEl.classList.toggle("active", !isTerminal);
    dotEl.classList.toggle("complete", phase === "completed");
    dotEl.classList.toggle("error", phase === "error");
    dotEl.classList.toggle("interrupted", phase === "interrupted");
  }
  if (hintEl) {
    hintEl.textContent = formatEtaText(normalized, kind);
  }
  if (elapsedEl) {
    elapsedEl.textContent = `Elapsed ${formatDuration(Date.now() - startedAt)}`;
  }
  if (errorActionsEl) {
    if (kind === "video") {
      const canResume = canResumeVideoJob(state.lastVideoJob, normalized);
      const showResume = canResume && (phase === "interrupted" || phase === "error");
      const showErrorCopy = phase === "error";
      errorActionsEl.classList.toggle("hidden", !showResume && !showErrorCopy);
      $("#btn-resume-vid-inline")?.classList.toggle("hidden", !showResume);
      $("#btn-copy-vid-error")?.classList.toggle("hidden", !showErrorCopy);
    } else {
      errorActionsEl.classList.toggle("hidden", phase !== "error");
    }
  }
  updateStopButton(kind);
  if (kind === "video") {
    updateVideoResumeButtons();
  }

  if (statusEl) {
    if (phase === "completed") {
      // Final output count is set by pollPromptOutput when media renders
      if (!statusEl.textContent.startsWith("Done")) statusEl.textContent = "Finishing...";
    } else if (phase === "error") {
      statusEl.textContent = "Generation failed";
    } else if (phase === "interrupted") {
      statusEl.textContent = "Interrupted";
    } else {
      statusEl.textContent = label;
    }
  }

  ensureProgressTicker();
}

function handleGenerationProgress(progress) {
  if (!progress || !progress.promptId) return;
  let kind = progress.kind === "image" || progress.kind === "video" ? progress.kind : null;
  if (!kind) {
    if (state.activePrompts.image === progress.promptId) kind = "image";
    else if (state.activePrompts.video === progress.promptId) kind = "video";
  }
  if (!kind) return;

  // When a continuous scene pipeline is actively orchestrating video clips,
  // scene_progress owns the Video Studio progress bar and preview.
  if (kind === "video" && state.activeSceneJob && state.activeSceneJob.status === "running") {
    return;
  }

  if (
    state.activePrompts[kind] &&
    state.activePrompts[kind] !== progress.promptId &&
    !state.promptTerminal.has(state.activePrompts[kind])
  ) {
    // Ignore stale events from another prompt while an active one is tracked
    return;
  }
  state.activePrompts[kind] = progress.promptId;

  if (progress.phase === "error" || progress.phase === "interrupted") {
    state.promptTerminal.set(progress.promptId, progress.phase);
    if (progress.phase === "error" && progress.error) {
      toast(`ComfyUI error: ${progress.error}`, "error");
    }
  }

  renderGenerationProgress(kind, progress);

  // Resume output polling if this active/completed prompt came from SSE reconnect or page reload
  if (
    !["error", "interrupted"].includes(progress.phase) &&
    !state.pollingPrompts.has(progress.promptId) &&
    state.promptTerminal.get(progress.promptId) !== "completed"
  ) {
    pollPromptOutput(progress.promptId, kind);
  }
}

async function pollPromptOutput(promptId, kind) {
  if (!promptId || state.pollingPrompts.has(promptId)) return;
  state.pollingPrompts.add(promptId);
  const { statusEl, previewBox } = getStudioElements(kind);
  state.activePrompts[kind] = promptId;
  state.promptTerminal.delete(promptId);

  const maxPolls = kind === "video" || kind === "lipsync" ? 4800 : 1200; // up to 2h for video/lipsync, 30m for image
  try {
    for (let i = 0; i < maxPolls; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      if (state.activePrompts[kind] !== promptId) return;
      const terminal = state.promptTerminal.get(promptId);
      if (terminal === "error" || terminal === "interrupted") return;

      try {
        const hist = await api(`/api/comfy/history/${promptId}`);
        const entry = hist[promptId];
        if (!entry) continue;
        if (entry.status?.status_str === "error") {
          state.promptTerminal.set(promptId, "error");
          renderGenerationProgress(kind, {
            promptId,
            kind,
            phase: "error",
            percent: 100,
            stageLabel: "Generation failed",
            indeterminate: false
          });
          statusEl.textContent = "Generation failed";
          toast("ComfyUI reported a workflow error (check Dashboard Console)", "error");
          return;
        }
        const outputs = entry.outputs || {};
        const media = [];
        for (const nodeOut of Object.values(outputs)) {
          for (const key of ["images", "gifs", "videos"]) {
            if (Array.isArray(nodeOut[key])) {
              for (const f of nodeOut[key]) {
                const rel = f.subfolder ? `${f.subfolder}/${f.filename}` : f.filename;
                media.push({ filename: f.filename, url: `/media/${encodeURIComponent(rel)}` });
              }
            }
          }
        }
        if (media.length) {
          state.promptTerminal.set(promptId, "completed");
          renderGenerationProgress(kind, {
            promptId,
            kind,
            phase: "completed",
            percent: 100,
            stageLabel: "Completed",
            indeterminate: false
          });
          statusEl.textContent = `Done (${media.length} output${media.length > 1 ? "s" : ""})`;
          previewBox.innerHTML = media
            .map((m) =>
              m.filename.endsWith(".mp4") || m.filename.endsWith(".webm")
                ? `<video src="${m.url}" controls autoplay loop${kind === "lipsync" ? "" : " muted"}></video>`
                : `<img src="${m.url}" alt="${m.filename}" />`
            )
            .join("");
          toast("Generation complete!", "success");
          return;
        }
      } catch {
        // retry
      }
    }
    statusEl.textContent = "Timed out waiting for output";
  } finally {
    state.pollingPrompts.delete(promptId);
  }
}

$("#btn-gen-image").addEventListener("click", async () => {
  try {
    const [width, height] = $("#img-preset").value.split("x").map(Number);
    const seedVal = Number($("#img-seed").value);
    const body = {
      mode: state.imgMode,
      checkpoint: $("#img-checkpoint").value,
      lora: $("#img-lora").value,
      vae: $("#img-vae").value,
      prompt: $("#img-prompt").value.trim(),
      negativePrompt: $("#img-neg").value.trim(),
      width,
      height,
      steps: Number($("#img-steps").value),
      cfg: Number($("#img-cfg").value),
      batchSize: Number($("#img-batch").value),
      sampler: $("#img-sampler").value,
      scheduler: $("#img-scheduler").value,
      seed: seedVal < 0 ? Math.floor(Math.random() * 2147483647) : seedVal,
      inputImage: state.uploadedImgFile,
      denoise: Number($("#img-denoise").value)
    };
    state.activePrompts.image = null;
    renderGenerationProgress("image", {
      phase: "queued",
      percent: 0,
      stageLabel: "Submitting to ComfyUI...",
      indeterminate: true
    });
    const res = await api("/api/generate/image", { method: "POST", body });
    if (state.activePrompts.image !== res.prompt_id) {
      renderGenerationProgress("image", {
        promptId: res.prompt_id,
        kind: "image",
        phase: "queued",
        percent: 0,
        stageLabel: "Queued...",
        indeterminate: true
      });
    }
    if (res.resizedTo) {
      updateImgResizeNote(true);
      const src = state.uploadedImgMeta;
      const resizeMsg =
        src && (src.width !== res.resizedTo.width || src.height !== res.resizedTo.height)
          ? `Image resized from ${src.width}×${src.height} to ${res.resizedTo.width}×${res.resizedTo.height}.`
          : `Image resized to ${res.resizedTo.width}×${res.resizedTo.height}.`;
      toast(`Queued image generation! ${resizeMsg}`, "info");
    } else {
      toast("Queued image generation!", "info");
    }
    pollPromptOutput(res.prompt_id, "image");
  } catch (err) {
    renderGenerationProgress("image", null);
    toast(err.message, "error");
  }
});

function updateVideoResumeButtons() {
  const btn = $("#btn-resume-vid");
  if (!btn) return;
  const enabled = canResumeVideoJob(state.lastVideoJob, state.activeProgress.video);
  btn.disabled = !enabled;
  if (state.lastVideoJob) {
    const dur = formatVideoDurationSummary(
      state.lastVideoJob.frames,
      state.lastVideoJob.fps,
      state.lastVideoJob.engine
    );
    btn.title = `Resume last video job (${dur}, seed ${state.lastVideoJob.seed})`;
  } else {
    btn.title = "No previous video job to resume yet";
  }
}

async function submitVideoJob(body, { isResume = false } = {}) {
  try {
    saveLastVideoJob(body);
    state.activePrompts.video = null;
    renderGenerationProgress("video", {
      phase: "queued",
      percent: 0,
      stageLabel: isResume ? "Resuming video job..." : "Submitting to ComfyUI...",
      indeterminate: true
    });
    const res = await api("/api/generate/video", { method: "POST", body });
    if (state.activePrompts.video !== res.prompt_id) {
      renderGenerationProgress("video", {
        promptId: res.prompt_id,
        kind: "video",
        phase: "queued",
        percent: 0,
        stageLabel: isResume ? "Resumed (Queued)..." : "Queued...",
        indeterminate: true
      });
    }
    toast(isResume ? `Resumed video generation (seed ${body.seed})` : "Queued video generation!", "info");
    pollPromptOutput(res.prompt_id, "video");
  } catch (err) {
    renderGenerationProgress("video", null);
    updateVideoResumeButtons();
    toast(err.message, "error");
  }
}

$("#btn-gen-video").addEventListener("click", async () => {
  const engine = $("#vid-engine").value;
  const snappedFrames = snapFramesForEngine($("#vid-frames").value, engine);
  $("#vid-frames").value = String(snappedFrames);
  syncVideoDurationUI("frames");
  const seedInput = Number($("#vid-seed")?.value ?? -1);
  const resolvedSeed =
    Number.isFinite(seedInput) && seedInput >= 0
      ? Math.floor(seedInput)
      : Math.floor(Math.random() * 2147483647);

  const body = {
    engine,
    model: $("#vid-model").value,
    textEncoder: $("#vid-clip").value,
    vae: $("#vid-vae").value,
    lora: $("#vid-lora").value,
    loraStrength: Number($("#vid-lora-strength").value || 0.8),
    prompt: $("#vid-prompt").value.trim(),
    negativePrompt: $("#vid-neg").value.trim(),
    width: Number($("#vid-width").value),
    height: Number($("#vid-height").value),
    frames: snappedFrames,
    fps: Number($("#vid-fps").value),
    steps: Number($("#vid-steps").value),
    cfg: Number($("#vid-cfg").value),
    seed: resolvedSeed,
    inputImage: state.uploadedVidFile,
    motionBucketId: Number($("#vid-motion").value)
  };
  await submitVideoJob(body, { isResume: false });
});

async function resumeLastVideoJob() {
  if (!canResumeVideoJob(state.lastVideoJob, state.activeProgress.video)) {
    return toast("No stopped or previous video job available to resume.", "error");
  }
  await submitVideoJob(state.lastVideoJob, { isResume: true });
}

$("#btn-resume-vid")?.addEventListener("click", resumeLastVideoJob);
$("#btn-resume-vid-inline")?.addEventListener("click", resumeLastVideoJob);

const interruptComfy = (kind) => {
  if (!canStopGeneration(state.activeProgress[kind])) {
    updateStopButton(kind);
    return;
  }
  const { stopBtn } = getStudioElements(kind);
  if (stopBtn) stopBtn.disabled = true;
  return api("/api/comfy/interrupt", { method: "POST" })
    .then(() => {
      if (state.activePrompts[kind] && canStopGeneration(state.activeProgress[kind])) {
        state.promptTerminal.set(state.activePrompts[kind], "interrupted");
        renderGenerationProgress(kind, {
          promptId: state.activePrompts[kind],
          kind,
          phase: "interrupted",
          percent: 100,
          stageLabel: "Interrupted",
          indeterminate: false
        });
      } else {
        updateStopButton(kind);
      }
      toast("Interrupted", "info");
    })
    .catch((err) => {
      updateStopButton(kind);
      toast(err.message, "error");
    });
};
$("#btn-interrupt-img").addEventListener("click", () => interruptComfy("image"));
$("#btn-interrupt-vid").addEventListener("click", () => interruptComfy("video"));
$("#btn-interrupt-ls").addEventListener("click", () => interruptComfy("lipsync"));

// Continuous Scene Video Mode
function escapeHtmlScene(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function updateSceneModelTip() {
  const tipEl = $("#scene-model-tip");
  if (!tipEl) return;
  const engine = $("#vid-engine")?.value || "wan21";
  const model = $("#vid-model")?.value || "";
  const isT2VOnlyWan =
    engine === "wan21" &&
    /t2v/i.test(model) &&
    !/i2v|ti2v|5b/i.test(model);
  if (isT2VOnlyWan) {
    tipEl.innerHTML =
      "<strong>Continuity Tip:</strong> Selected model looks like a T2V-only Wan model. For the strongest last-frame → next-frame visual lock, select an I2V/TI2V model (e.g. <code>wan22RemixT2VI2V</code>, Wan I2V, Wan 2.2 5B, LTX-Video, or SVD).";
    tipEl.classList.remove("hidden");
  } else {
    tipEl.classList.add("hidden");
  }
}

function syncScenePlanUI() {
  const summaryEl = $("#scene-plan-summary");
  if (!summaryEl) return;
  const engine = $("#vid-engine")?.value || "wan21";
  const fps = Math.max(1, Number($("#vid-fps")?.value) || 16);
  const totalDuration = Number($("#scene-total-duration")?.value) || 10;
  const clipDuration = Number($("#scene-clip-duration")?.value) || 3;
  const plan = planSceneClips({ totalDuration, clipDuration, fps, engine });
  summaryEl.textContent = formatScenePlanSummary(plan, engine);
  return plan;
}

function setVideoMode(mode) {
  state.vidMode = mode === "scene" ? "scene" : "single";
  const isScene = state.vidMode === "scene";
  $$("[data-vid-mode]").forEach((b) => b.classList.toggle("active", b.dataset.vidMode === state.vidMode));
  $("#vid-scene-controls")?.classList.toggle("hidden", !isScene);
  $("#vid-scene-actions")?.classList.toggle("hidden", !isScene);
  $("#vid-single-actions")?.classList.toggle("hidden", isScene);
  $("#vid-single-duration-field")?.classList.toggle("hidden", isScene);
  $("#vid-single-duration-bar")?.classList.toggle("hidden", isScene);
  $("#vid-single-frames-field")?.classList.toggle("hidden", isScene);
  updateVideoModelSelects(undefined, undefined, undefined, undefined, "init");
  if (isScene) {
    syncScenePlanUI();
    updateSceneModelTip();
  }
}

$$("[data-vid-mode]").forEach((btn) =>
  btn.addEventListener("click", () => setVideoMode(btn.dataset.vidMode))
);

$("#scene-total-duration")?.addEventListener("input", syncScenePlanUI);
$("#scene-clip-duration")?.addEventListener("input", syncScenePlanUI);
$$("[data-scene-sec]").forEach((btn) =>
  btn.addEventListener("click", () => {
    const sec = Number(btn.dataset.sceneSec);
    if (!Number.isFinite(sec)) return;
    $("#scene-total-duration").value = String(sec);
    syncScenePlanUI();
  })
);

function renderSceneScriptList(clips = state.sceneScript) {
  const listEl = $("#scene-script-list");
  const clearBtn = $("#btn-scene-clear-script");
  const headingEl = $("#scene-script-heading");
  if (!listEl) return;
  if (!Array.isArray(clips) || clips.length === 0) {
    clearBtn?.classList.add("hidden");
    if (headingEl) headingEl.textContent = "Scene Script (Last Frame → Next Start Frame)";
    listEl.innerHTML = `<div class="muted scene-script-empty">Click <strong>✨ Generate Script</strong> to preview &amp; edit each clip, or click <strong>🎬 Generate Continuous Scene</strong> below to auto-script, render continuous clips, and stitch them automatically.</div>`;
    return;
  }
  clearBtn?.classList.remove("hidden");
  if (headingEl) headingEl.textContent = `Scene Script · ${clips.length} clips (Last Frame → Next Start Frame)`;
  const isRunning = Boolean(state.activeSceneJob && state.activeSceneJob.status === "running");

  listEl.innerHTML = clips
    .map((clip, idx) => {
      const st = clip.status || "pending";
      const badgeClass =
        st === "completed" ? "badge-on" : st === "running" ? "badge-warn" : st === "error" ? "badge-off" : "";
      const statusLabel =
        st === "completed" ? "Done" : st === "running" ? "Generating..." : st === "error" ? "Failed" : "Ready";
      const bridgeText =
        idx === 0
          ? state.uploadedVidFile
            ? `Anchored to uploaded start image`
            : `Opening shot`
          : `↳ Starts from Clip ${idx} last frame`;

      return `
        <div class="scene-clip-card ${st}" data-clip-idx="${idx}">
          <div class="scene-clip-header">
            <span class="scene-clip-title">Clip ${idx + 1}: ${escapeHtmlScene(clip.title || `Beat ${idx + 1}`)}</span>
            <span class="badge ${badgeClass}">${statusLabel}</span>
          </div>
          <div class="scene-clip-bridge">${escapeHtmlScene(bridgeText)}</div>
          <textarea data-scene-clip-prompt="${idx}" ${isRunning ? "disabled" : ""} rows="2">${escapeHtmlScene(clip.prompt || "")}</textarea>
        </div>
      `;
    })
    .join("");

  listEl.querySelectorAll("[data-scene-clip-prompt]").forEach((ta) => {
    ta.addEventListener("input", (e) => {
      const i = Number(e.target.dataset.sceneClipPrompt);
      if (state.sceneScript[i]) {
        state.sceneScript[i].prompt = e.target.value;
      }
    });
  });
}

$("#btn-scene-clear-script")?.addEventListener("click", () => {
  if (state.activeSceneJob?.status === "running") return;
  state.sceneScript = [];
  renderSceneScriptList();
});

$("#btn-scene-script")?.addEventListener("click", async () => {
  const scene = $("#scene-idea")?.value.trim() || "";
  if (!scene) {
    return toast("Enter an intended scene description first.", "error");
  }
  const btn = $("#btn-scene-script");
  const orig = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Scripting...";
  try {
    const engine = $("#vid-engine").value;
    const fps = Number($("#vid-fps").value) || 16;
    const totalDuration = Number($("#scene-total-duration").value) || 10;
    const clipDuration = Number($("#scene-clip-duration").value) || 3;
    const res = await api("/api/ollama/scene-script", {
      method: "POST",
      body: {
        model: $("#chat-model")?.value || "",
        scene,
        totalDuration,
        clipDuration,
        fps,
        engine,
        negativePrompt: $("#vid-neg").value.trim()
      }
    });
    state.sceneScript = (res.clips || []).map((c) => ({ ...c, status: "pending" }));
    renderSceneScriptList(state.sceneScript);
    if (res.negative_prompt && !$("#vid-neg").value.trim()) {
      $("#vid-neg").value = res.negative_prompt;
    }
    toast(
      res.source === "ollama"
        ? `Generated ${state.sceneScript.length}-clip continuous script via ${res.model}`
        : `Generated ${state.sceneScript.length}-clip continuous script (built-in planner — start Ollama for richer LLM scripts)`,
      "success"
    );
  } catch (err) {
    toast(err.message, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
});

function renderSceneClipsStrip(job) {
  const stripEl = $("#scene-clips-strip");
  if (!stripEl) return;
  const completed = (job?.clips || []).filter((c) => c.outputUrl);
  if (!completed.length) {
    stripEl.classList.add("hidden");
    stripEl.innerHTML = "";
    return;
  }
  stripEl.classList.remove("hidden");
  stripEl.innerHTML = `
    <div class="scene-clips-strip-title">Continuous Clips (${completed.length}/${job.totalClips}) · Last Frame → Next Start Frame</div>
    <div class="scene-clips-grid">
      ${completed
        .map((c) => {
          const isVideoTag = /\.(mp4|webm)(\?|$)/i.test(c.outputUrl);
          const mediaHtml = isVideoTag
            ? `<video src="${c.outputUrl}" muted loop autoplay playsinline></video>`
            : `<img src="${c.outputUrl}" alt="Clip ${c.index}" />`;
          return `
            <div class="scene-thumb-card">
              ${mediaHtml}
              <div class="scene-thumb-meta">
                <span>Clip ${c.index}</span>
                <span>${c.lastFrameFile ? "→ Bridged" : "Final"}</span>
              </div>
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

function handleSceneProgress(job) {
  if (!job) return;
  const prevStatus = state.activeSceneJob?.status;
  state.activeSceneJob = job;

  const isRunning = job.status === "running";
  const genBtn = $("#btn-gen-scene");
  const stopBtn = $("#btn-stop-scene");
  if (genBtn) genBtn.disabled = isRunning;
  if (stopBtn) {
    stopBtn.disabled = !isRunning;
    stopBtn.title = isRunning ? "Stop continuous scene generation" : "No active scene generation to stop";
  }

  if (Array.isArray(job.clips) && job.clips.length) {
    state.sceneScript = job.clips.map((c) => ({ ...c }));
    renderSceneScriptList(state.sceneScript);
  }

  // Map scene job state into the Video Output progress bar
  const mappedPhase =
    job.status === "completed"
      ? "completed"
      : job.status === "error"
      ? "error"
      : job.status === "interrupted"
      ? "interrupted"
      : job.phase === "stitching"
      ? "saving"
      : "running";

  renderGenerationProgress("video", {
    promptId: `scene_${job.id}`,
    kind: "video",
    phase: mappedPhase,
    percent: Number(job.percent || 0),
    stageLabel: job.stageLabel || "Generating continuous scene...",
    indeterminate: mappedPhase === "running" && Number(job.percent || 0) <= 5,
    startedAt: job.startedAt,
    error: job.error || ""
  });

  renderSceneClipsStrip(job);

  const previewBox = $("#vid-preview-box");
  const statusEl = $("#vid-status");

  if (job.status === "completed" && job.finalVideo?.url) {
    if (statusEl) statusEl.textContent = `Done (${job.totalClips} clips stitched)`;
    if (previewBox) {
      previewBox.innerHTML = `
        <div style="width:100%;display:flex;flex-direction:column;align-items:center;">
          <video src="${job.finalVideo.url}" controls autoplay loop style="max-width:100%;max-height:460px;border-radius:8px;"></video>
          <div class="scene-final-bar">
            <span class="muted">${escapeHtmlScene(job.finalVideo.filename)} · ${job.totalClips} continuous clips stitched</span>
            <a href="${job.finalVideo.url}" download="${escapeHtmlScene(job.finalVideo.filename)}" class="btn btn-secondary btn-sm">⬇ Download Stitched MP4</a>
          </div>
        </div>
      `;
    }
    if (prevStatus === "running") {
      toast(`Continuous scene complete! ${job.totalClips} clips stitched into ${job.finalVideo.filename}`, "success");
    }
  } else if (job.status === "error" && prevStatus === "running") {
    toast(`Scene generation failed: ${job.error || "Unknown error"}`, "error");
  } else if (job.status === "running") {
    // Show latest completed clip in preview while waiting for final stitch
    const latestDone = [...(job.clips || [])].reverse().find((c) => c.outputUrl);
    if (latestDone && previewBox && !previewBox.dataset.shownClip?.includes(latestDone.outputUrl)) {
      previewBox.dataset.shownClip = latestDone.outputUrl;
      const isVid = /\.(mp4|webm)(\?|$)/i.test(latestDone.outputUrl);
      previewBox.innerHTML = isVid
        ? `<video src="${latestDone.outputUrl}" controls autoplay loop muted></video>`
        : `<img src="${latestDone.outputUrl}" alt="Clip ${latestDone.index}" />`;
    }
  }
}

$("#btn-gen-scene")?.addEventListener("click", async () => {
  try {
    const engine = $("#vid-engine").value;
    const scene = $("#scene-idea").value.trim();
    const hasScript = state.sceneScript.length > 0 && state.sceneScript.some((c) => c.prompt?.trim());
    if (!scene && !hasScript && engine !== "svd") {
      return toast("Please describe your intended scene first.", "error");
    }
    const seedInput = Number($("#vid-seed")?.value ?? -1);
    const resolvedSeed =
      Number.isFinite(seedInput) && seedInput >= 0
        ? Math.floor(seedInput)
        : Math.floor(Math.random() * 2147483647);

    const previewBox = $("#vid-preview-box");
    if (previewBox) delete previewBox.dataset.shownClip;

    const body = {
      scene,
      totalDuration: Number($("#scene-total-duration").value) || 10,
      clipDuration: Number($("#scene-clip-duration").value) || 3,
      engine,
      model: $("#vid-model").value,
      textEncoder: $("#vid-clip").value,
      vae: $("#vid-vae").value,
      lora: $("#vid-lora").value,
      loraStrength: Number($("#vid-lora-strength").value || 0.8),
      negativePrompt: $("#vid-neg").value.trim(),
      width: Number($("#vid-width").value),
      height: Number($("#vid-height").value),
      fps: Number($("#vid-fps").value),
      steps: Number($("#vid-steps").value),
      cfg: Number($("#vid-cfg").value),
      seed: resolvedSeed,
      inputImage: state.uploadedVidFile,
      motionBucketId: Number($("#vid-motion").value),
      ollamaModel: $("#chat-model")?.value || "",
      clips: hasScript
        ? state.sceneScript.map((c, idx) => ({
            index: idx + 1,
            title: c.title || `Clip ${idx + 1}`,
            prompt: c.prompt || scene,
            transition_note: c.transition_note || ""
          }))
        : null
    };

    const res = await api("/api/generate/video-scene", { method: "POST", body });
    if (res.job) {
      handleSceneProgress(res.job);
    }
    toast("Started continuous scene generation!", "info");
  } catch (err) {
    toast(err.message, "error");
  }
});

$("#btn-stop-scene")?.addEventListener("click", async () => {
  try {
    await api("/api/generate/video-scene/cancel", { method: "POST" });
    toast("Stopping continuous scene generation...", "info");
  } catch (err) {
    toast(err.message, "error");
  }
});

// Lip Sync Studio helpers
async function uploadMediaFile(fileInput) {
  const file = fileInput.files?.[0];
  if (!file) return "";
  const dataUrl = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
  const res = await api("/api/comfy/upload-media", {
    method: "POST",
    body: { dataUrl, filename: file.name }
  });
  return res.filename;
}

async function refreshLipSyncGalleryVideos() {
  try {
    const res = await api("/api/gallery");
    const videos = (res.items || []).filter((it) => it.type === "video");
    const sel = $("#ls-gallery-video");
    if (!sel) return;
    const prev = sel.value;
    sel.innerHTML = `<option value="">-- Or upload a video file below --</option>` +
      videos.map((v) => `<option value="${v.relPath}">${v.filename}</option>`).join("");
    if (prev && videos.some((v) => v.relPath === prev)) sel.value = prev;
  } catch {
    // ignore
  }
}

$("#btn-ls-refresh-gallery")?.addEventListener("click", refreshLipSyncGalleryVideos);

$("#ls-engine")?.addEventListener("change", (e) => {
  const isMuse = e.target.value === "musetalk";
  $("#ls-latentsync-opts").classList.toggle("hidden", isMuse);
  $("#ls-musetalk-opts").classList.toggle("hidden", !isMuse);
});

$("#ls-video-upload")?.addEventListener("change", async (e) => {
  try {
    toast("Uploading video...", "info");
    state.uploadedLsVideoFile = await uploadMediaFile(e.target);
    if (state.uploadedLsVideoFile) {
      $("#ls-gallery-video").value = "";
      toast(`Video ready: ${state.uploadedLsVideoFile}`, "success");
    }
  } catch (err) {
    toast(err.message, "error");
  }
});

$("#ls-audio-upload")?.addEventListener("change", async (e) => {
  try {
    toast("Uploading audio...", "info");
    state.uploadedLsAudioFile = await uploadMediaFile(e.target);
    if (state.uploadedLsAudioFile) {
      toast(`Audio ready: ${state.uploadedLsAudioFile}`, "success");
    }
  } catch (err) {
    toast(err.message, "error");
  }
});

$("#btn-copy-ls-error")?.addEventListener("click", () =>
  copyTextToClipboard(buildErrorDebugLog("lipsync"), "Lip Sync error log copied")
);

$("#btn-gen-lipsync")?.addEventListener("click", async () => {
  try {
    let inputVideo = state.uploadedLsVideoFile;
    const galleryRelPath = $("#ls-gallery-video").value;
    if (galleryRelPath) {
      toast("Preparing gallery video...", "info");
      const prep = await api("/api/comfy/upload-media", {
        method: "POST",
        body: { galleryRelPath }
      });
      inputVideo = prep.filename;
    }
    if (!inputVideo) {
      return toast("Select a Gallery video or upload a video file first.", "error");
    }
    if (!state.uploadedLsAudioFile) {
      return toast("Upload a voice/audio file (.wav, .mp3, etc.) first.", "error");
    }

    const seedInput = Number($("#ls-seed").value);
    const body = {
      engine: $("#ls-engine").value,
      inputVideo,
      inputAudio: state.uploadedLsAudioFile,
      lipsExpression: Number($("#ls-expression").value || 1.5),
      inferenceSteps: Number($("#ls-steps").value || 20),
      seed: seedInput < 0 ? Math.floor(Math.random() * 2147483647) : seedInput,
      lengthMode: $("#ls-length-mode").value,
      fps: Number($("#ls-fps").value || 25),
      batchSize: Number($("#ls-batch").value || 8),
      bboxShift: Number($("#ls-bbox-shift").value || 0)
    };

    state.activePrompts.lipsync = null;
    renderGenerationProgress("lipsync", {
      phase: "queued",
      percent: 0,
      stageLabel: "Submitting lip-sync workflow...",
      indeterminate: true
    });
    const res = await api("/api/generate/lipsync", { method: "POST", body });
    if (state.activePrompts.lipsync !== res.prompt_id) {
      renderGenerationProgress("lipsync", {
        promptId: res.prompt_id,
        kind: "lipsync",
        phase: "queued",
        percent: 0,
        stageLabel: "Queued...",
        indeterminate: true
      });
    }
    toast("Queued lip-sync generation!", "info");
    pollPromptOutput(res.prompt_id, "lipsync");
  } catch (err) {
    renderGenerationProgress("lipsync", null);
    toast(err.message, "error");
  }
});

// Uncensored LLM Prompt Enhancer
async function enhancePrompt(target, promptSel, negSel, btn) {
  const idea = $(promptSel).value.trim();
  const model = $("#chat-model").value;
  if (!model) return toast("No Ollama model available. Pull one in Model Hub.", "error");
  if (!idea) return toast("Type a short idea in the prompt box first!", "error");
  btn.disabled = true;
  const orig = btn.textContent;
  btn.textContent = "Enhancing...";
  try {
    const res = await api("/api/ollama/enhance-prompt", {
      method: "POST",
      body: { model, idea, target }
    });
    $(promptSel).value = res.prompt;
    if (res.negative_prompt) $(negSel).value = res.negative_prompt;
    toast(`Enhanced with ${model}`, "success");
  } catch (err) {
    toast(err.message, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
}

$("#btn-img-enhance").addEventListener("click", (e) => enhancePrompt("image", "#img-prompt", "#img-neg", e.target));
$("#btn-vid-enhance").addEventListener("click", (e) => enhancePrompt("video", "#vid-prompt", "#vid-neg", e.target));

// Uncensored LLM Chat
function addChatBubble(role, text = "") {
  const div = document.createElement("div");
  div.className = `chat-msg ${role}`;
  div.innerHTML = `<div class="chat-role">${role === "user" ? "You" : $("#chat-model").value || "LLM"}</div><div class="chat-body"></div>`;
  div.querySelector(".chat-body").textContent = text;
  if (role === "assistant") {
    const acts = document.createElement("div");
    acts.className = "chat-actions";
    acts.innerHTML = `
      <button class="btn btn-ghost btn-xs send-img">→ Image Prompt</button>
      <button class="btn btn-ghost btn-xs send-vid">→ Video Prompt</button>`;
    acts.querySelector(".send-img").addEventListener("click", () => {
      $("#img-prompt").value = div.querySelector(".chat-body").textContent;
      switchTab("image");
    });
    acts.querySelector(".send-vid").addEventListener("click", () => {
      $("#vid-prompt").value = div.querySelector(".chat-body").textContent;
      switchTab("video");
    });
    div.appendChild(acts);
  }
  const box = $("#chat-messages");
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
  return div.querySelector(".chat-body");
}

async function sendChat() {
  const text = $("#chat-input").value.trim();
  const model = $("#chat-model").value;
  if (!text) return;
  if (!model) return toast("Select or pull an Ollama model first.", "error");

  $("#chat-input").value = "";
  addChatBubble("user", text);
  state.chatHistory.push({ role: "user", content: text });

  const bodyEl = addChatBubble("assistant", "...");
  const messages = [
    { role: "system", content: $("#chat-system").value.trim() },
    ...state.chatHistory
  ];

  let fullReply = "";
  try {
    const res = await fetch("/api/ollama/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, messages })
    });
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    bodyEl.textContent = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const parts = buf.split("\n\n");
      buf = parts.pop() || "";
      for (const part of parts) {
        if (!part.startsWith("data:")) continue;
        try {
          const json = JSON.parse(part.slice(5).trim());
          if (json.message?.content) {
            fullReply += json.message.content;
            bodyEl.textContent = fullReply;
            $("#chat-messages").scrollTop = $("#chat-messages").scrollHeight;
          }
        } catch {
          // ignore partial
        }
      }
    }
    state.chatHistory.push({ role: "assistant", content: fullReply });
  } catch (err) {
    bodyEl.textContent = `Error: ${err.message}`;
  }
}

$("#btn-chat-send").addEventListener("click", sendChat);
$("#chat-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    sendChat();
  }
});
$("#btn-chat-clear").addEventListener("click", () => {
  state.chatHistory = [];
  $("#chat-messages").innerHTML = "";
});

// Model Hub
$$("[data-hub-tab]").forEach((btn) =>
  btn.addEventListener("click", () => {
    const t = btn.dataset.hubTab;
    $$("[data-hub-tab]").forEach((b) => b.classList.toggle("active", b === btn));
    $$(".hub-view").forEach((v) => v.classList.toggle("hidden", v.id !== `hub-${t}`));
  })
);

async function loadCatalog() {
  state.catalog = await api("/api/models/catalog");
  renderCatalog();
}

function renderCatalog() {
  if (!state.catalog) return;
  const installedOllama = new Set(state.ollamaModels.map((m) => m.name));

  $("#catalog-llms").innerHTML = state.catalog.llms
    .map((m) => {
      const isInstalled = installedOllama.has(m.id) || installedOllama.has(`${m.id}:latest`);
      return `
      <div class="model-card">
        <div>
          <span class="model-tag">${m.tag}</span>
          <div class="model-title">${m.name}</div>
          <div class="model-specs">Size: ${m.size} · VRAM: ${m.vram} · <code>${m.id}</code></div>
          <div class="model-desc">${m.description}</div>
        </div>
        <div class="row gap-8">
          ${
            isInstalled
              ? `<span class="badge badge-on">✓ Installed</span>
                 <button class="btn btn-danger btn-sm" data-del-ollama="${m.id}">Delete</button>`
              : `<button class="btn btn-primary btn-sm" data-pull-ollama="${m.id}">⬇ Pull Model</button>`
          }
        </div>
      </div>`;
    })
    .join("");

  const renderComfyCards = (items, containerId, destSelectId) => {
    const installedNames = new Set(
      Object.values(state.localModels)
        .flat()
        .map((f) => f.name.toLowerCase())
    );
    $(containerId).innerHTML = items
      .map((m) => {
        const installed = installedNames.has(m.filename.toLowerCase());
        return `
        <div class="model-card">
          <div>
            <span class="model-tag">${m.tag}</span>
            <div class="model-title">${m.name}</div>
            <div class="model-specs">Size: ${m.size} · VRAM: ${m.vram} · Folder: <code>${m.folder}</code></div>
            <div class="model-desc">${m.description}</div>
          </div>
          <div class="row gap-8 center">
            ${
              installed
                ? `<span class="badge badge-on">✓ Installed</span>`
                : `<button class="btn btn-primary btn-sm" data-dl-url="${m.url}" data-dl-folder="${m.folder}" data-dl-name="${m.filename}" data-dl-dest="${destSelectId}">⬇ Download (${m.size})</button>`
            }
          </div>
        </div>`;
      })
      .join("");
  };

  renderComfyCards(state.catalog.image, "#catalog-image", "#dl-dest-img");
  renderComfyCards(state.catalog.video, "#catalog-video", "#dl-dest-vid");

  $$("[data-pull-ollama]").forEach((b) => b.addEventListener("click", () => pullOllamaModel(b.dataset.pullOllama)));
  $$("[data-del-ollama]").forEach((b) =>
    b.addEventListener("click", async () => {
      if (!confirm(`Delete Ollama model ${b.dataset.delOllama}?`)) return;
      await api("/api/ollama/delete", { method: "POST", body: { name: b.dataset.delOllama } });
      toast(`Deleted ${b.dataset.delOllama}`, "info");
      refreshSystem();
    })
  );
  $$("[data-dl-url]").forEach((b) =>
    b.addEventListener("click", () =>
      startModelDownload({
        url: b.dataset.dlUrl,
        folder: b.dataset.dlFolder,
        filename: b.dataset.dlName,
        destination: $(b.dataset.dlDest).value
      })
    )
  );
}

async function pullOllamaModel(name) {
  const statusEl = $("#ollama-pull-status");
  statusEl.textContent = `Pulling ${name}...`;
  toast(`Starting Ollama pull: ${name}`, "info");
  try {
    const res = await fetch("/api/ollama/pull", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name })
    });
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const parts = buf.split("\n\n");
      buf = parts.pop() || "";
      for (const part of parts) {
        if (!part.startsWith("data:")) continue;
        try {
          const j = JSON.parse(part.slice(5).trim());
          const pct = j.total ? ` (${Math.round((j.completed / j.total) * 100)}%)` : "";
          statusEl.textContent = `${name}: ${j.status || ""}${pct}`;
        } catch {}
      }
    }
    toast(`Pulled ${name}!`, "success");
    statusEl.textContent = `Completed: ${name}`;
    refreshSystem();
  } catch (err) {
    statusEl.textContent = `Error: ${err.message}`;
    toast(err.message, "error");
  }
}

$("#btn-ollama-pull").addEventListener("click", () => {
  const name = $("#ollama-custom-pull").value.trim();
  if (name) pullOllamaModel(name);
});

async function startModelDownload(payload) {
  try {
    const res = await api("/api/models/download", { method: "POST", body: payload });
    state.downloads.set(res.job.id, res.job);
    renderDownloads();
    toast(`Downloading ${res.job.filename}...`, "info");
  } catch (err) {
    toast(err.message, "error");
  }
}

$("#btn-custom-download").addEventListener("click", () => {
  startModelDownload({
    url: $("#custom-url").value.trim(),
    folder: $("#custom-folder").value,
    filename: $("#custom-filename").value.trim(),
    destination: $("#custom-dest").value,
    hfToken: $("#custom-hf-token").value.trim(),
    civitaiKey: $("#custom-civitai-key").value.trim()
  });
});

async function loadDownloads() {
  const data = await api("/api/models/downloads");
  for (const j of data.jobs || []) state.downloads.set(j.id, j);
  renderDownloads();
}

function renderDownloads() {
  const jobs = Array.from(state.downloads.values()).reverse();
  const panel = $("#downloads-panel");
  if (!jobs.length) {
    panel.classList.add("hidden");
    return;
  }
  panel.classList.remove("hidden");
  $("#downloads-list").innerHTML = jobs
    .map((j) => {
      const mbDone = (j.downloadedBytes / 1048576).toFixed(1);
      const mbTot = j.totalBytes ? `${(j.totalBytes / 1048576).toFixed(1)} MB` : "?";
      const isActive = j.status === "downloading" || j.status === "starting";
      const isResumable = j.status === "paused" || j.status === "error";
      const statusLabel = j.resumed && isActive ? `${j.status} (resumed)` : j.status;
      return `
      <div class="dl-item">
        <div class="row between center">
          <strong>${j.filename}</strong>
          <div class="row gap-8 center">
            <span class="muted">${statusLabel} · ${mbDone} / ${mbTot} ${j.speedMBs ? `(${j.speedMBs} MB/s)` : ""}</span>
            ${isActive ? `<button class="btn btn-xs" data-pause-dl="${j.id}">⏸ Pause</button>` : ""}
            ${isResumable ? `<button class="btn btn-primary btn-xs" data-resume-dl="${j.id}">▶ Resume</button>` : ""}
            ${isActive || isResumable ? `<button class="btn btn-danger btn-xs" data-cancel-dl="${j.id}">Cancel</button>` : ""}
          </div>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${j.percent}%"></div></div>
        ${j.error ? `<div class="muted" style="color:#fca5a5">${j.error}</div>` : ""}
      </div>`;
    })
    .join("");
  $$("[data-pause-dl]").forEach((b) =>
    b.addEventListener("click", async () => {
      await api(`/api/models/downloads/${b.dataset.pauseDl}/pause`, { method: "POST" });
      toast("Download paused", "info");
    })
  );
  $$("[data-resume-dl]").forEach((b) =>
    b.addEventListener("click", async () => {
      try {
        const res = await api(`/api/models/downloads/${b.dataset.resumeDl}/resume`, { method: "POST" });
        if (res.job) {
          state.downloads.set(res.job.id, res.job);
          renderDownloads();
        }
        toast(`Resuming ${res.job?.filename || "download"}...`, "info");
      } catch (err) {
        toast(err.message, "error");
      }
    })
  );
  $$("[data-cancel-dl]").forEach((b) =>
    b.addEventListener("click", () => api(`/api/models/downloads/${b.dataset.cancelDl}/cancel`, { method: "POST" }))
  );
}

function renderLocalModelsList() {
  const entries = Object.entries(state.localModels).filter(([, arr]) => arr.length > 0);
  if (!entries.length) {
    $("#local-models-list").innerHTML = `<div class="card empty-state">No ComfyUI models installed yet. Download one from the Image or Video Models tabs!</div>`;
    return;
  }
  $("#local-models-list").innerHTML = entries
    .map(
      ([folder, items]) => `
    <div class="card mb-12">
      <h3>${folder} (${items.length})</h3>
      ${items
        .map(
          (m) => `
        <div class="row between center mt-8" style="padding:8px 0;border-top:1px solid var(--border)">
          <div>
            <strong>${m.name}</strong>
            <div class="muted">${m.sizeGB} GB · ${m.path}</div>
          </div>
          <button class="btn btn-danger btn-xs" data-del-model="${encodeURIComponent(m.path)}">Delete</button>
        </div>`
        )
        .join("")}
    </div>`
    )
    .join("");

  $$("[data-del-model]").forEach((b) =>
    b.addEventListener("click", async () => {
      const p = decodeURIComponent(b.dataset.delModel);
      if (!confirm(`Delete model file?\n${p}`)) return;
      await api("/api/models/delete", { method: "POST", body: { path: p } });
      toast("Model deleted", "info");
      loadLocalModels();
      refreshSystem();
    })
  );
}

$("#btn-refresh-models").addEventListener("click", () => {
  loadLocalModels();
  refreshSystem();
});

// Gallery
async function loadGallery() {
  const data = await api("/api/gallery");
  state.gallery = data.items || [];
  renderGallery();
}

function renderGallery() {
  const items = state.gallery.filter((i) => state.galleryFilter === "all" || i.type === state.galleryFilter);
  if (!items.length) {
    $("#gallery-grid").innerHTML = `<div class="card empty-state span-2">No generated images or videos yet.</div>`;
    return;
  }
  $("#gallery-grid").innerHTML = items
    .map(
      (item, idx) => `
    <div class="gal-item" data-gal-idx="${idx}">
      ${
        item.ext === ".mp4" || item.ext === ".webm"
          ? `<video class="gal-thumb" src="${item.url}" muted loop></video>`
          : `<img class="gal-thumb" src="${item.url}" loading="lazy" alt="${item.filename}" />`
      }
      <div class="gal-meta">
        <span>${item.filename.slice(0, 22)}</span>
        <span>${item.type.toUpperCase()}</span>
      </div>
    </div>`
    )
    .join("");

  $$("[data-gal-idx]").forEach((el) =>
    el.addEventListener("click", () => openLightbox(items[Number(el.dataset.galIdx)]))
  );
}

$$("[data-gal-filter]").forEach((btn) =>
  btn.addEventListener("click", () => {
    state.galleryFilter = btn.dataset.galFilter;
    $$("[data-gal-filter]").forEach((b) => b.classList.toggle("active", b === btn));
    renderGallery();
  })
);
$("#btn-refresh-gallery").addEventListener("click", loadGallery);

function openLightbox(item) {
  state.activeLightboxItem = item;
  $("#lightbox-name").textContent = item.filename;
  $("#lightbox-dl").href = item.url;
  $("#lightbox-dl").download = item.filename;
  $("#lightbox-content").innerHTML =
    item.ext === ".mp4" || item.ext === ".webm"
      ? `<video src="${item.url}" controls autoplay loop></video>`
      : `<img src="${item.url}" alt="${item.filename}" />`;
  $("#lightbox").classList.remove("hidden");
}

$("#lightbox-close").addEventListener("click", () => $("#lightbox").classList.add("hidden"));
$("#lightbox-del").addEventListener("click", async () => {
  if (!state.activeLightboxItem) return;
  if (!confirm(`Delete ${state.activeLightboxItem.filename}?`)) return;
  await api("/api/gallery/delete", { method: "POST", body: { relPath: state.activeLightboxItem.relPath } });
  $("#lightbox").classList.add("hidden");
  toast("Deleted from gallery", "info");
  loadGallery();
});

// Boot
async function init() {
  syncVideoDurationUI("init");
  syncScenePlanUI();
  updateVideoResumeButtons();
  updateStopButton("image");
  updateStopButton("video");
  updateStopButton("lipsync");
  connectSSE();
  const logsData = await api("/api/comfy/logs").catch(() => ({ logs: [] }));
  for (const l of logsData.logs || []) appendLog(l);
  await Promise.all([refreshSystem(), loadCatalog(), loadLocalModels(), loadDownloads()]);
  setInterval(refreshSystem, 10000);
}

init();
