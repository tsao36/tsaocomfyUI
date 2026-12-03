const state = {
  system: null,
  catalog: null,
  localModels: {},
  ollamaModels: [],
  downloads: new Map(),
  gallery: [],
  galleryFilter: "all",
  imgMode: "txt2img",
  uploadedImgFile: "",
  uploadedVidFile: "",
  chatHistory: [],
  activeLightboxItem: null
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
  fill("#img-lora", loras, "None", true);
  fill("#img-vae", vaes, "Baked-in VAE", true);
  fill("#vid-lora", loras, "None", true);

  // Video model list depends on engine
  updateVideoModelSelects(ckpts, diffs, clips, vaes);
}

function updateVideoModelSelects(
  ckpts = state.localModels.checkpoints || [],
  diffs = state.localModels.diffusion_models || [],
  clips = state.localModels.text_encoders || [],
  vaes = state.localModels.vae || []
) {
  const engine = $("#vid-engine").value;
  const isWan = engine === "wan21";
  const isSvd = engine === "svd";

  $("#vid-wan-extras").classList.toggle("hidden", isSvd);
  $("#vid-lora-extras").classList.toggle("hidden", !isWan);
  $("#vid-svd-extras").classList.toggle("hidden", !isSvd);
  $("#vid-prompt-wrap").classList.toggle("hidden", isSvd);
  $("#vid-neg-wrap").classList.toggle("hidden", isSvd);

  const modelEl = $("#vid-model");
  const previous = modelEl.value;
  const list = isWan
    ? diffs
    : ckpts.filter((model) => model.compatibility === (isSvd ? "svd" : "ltxv"));
  modelEl.innerHTML = list.length
    ? list.map((m) => `<option value="${m.name}">${m.name} (${m.sizeGB} GB)</option>`).join("")
    : `<option value="">No ${isWan ? "Wan diffusion models" : isSvd ? "SVD" : "LTX"} found — download in Model Hub</option>`;
  if (previous && list.some((model) => model.name === previous)) modelEl.value = previous;

  $("#vid-clip").innerHTML = clips.length
    ? clips.map((m) => `<option value="${m.name}">${m.name} (${m.sizeGB} GB)</option>`).join("")
    : `<option value="">Download UMT5-XXL FP8 in Model Hub</option>`;

  $("#vid-vae").innerHTML = vaes.length
    ? vaes.map((m) => `<option value="${m.name}">${m.name} (${m.sizeGB} GB)</option>`).join("")
    : `<option value="">Download Wan 2.1 VAE in Model Hub</option>`;
}

$("#vid-engine").addEventListener("change", () => updateVideoModelSelects());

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
$("#btn-save-cfg").addEventListener("click", () => saveConfig().catch((e) => toast(e.message, "error")));
$("#btn-clear-logs").addEventListener("click", () => ($("#comfy-console").textContent = ""));

// Image Studio
$$("[data-img-mode]").forEach((btn) =>
  btn.addEventListener("click", () => {
    state.imgMode = btn.dataset.imgMode;
    $$("[data-img-mode]").forEach((b) => b.classList.toggle("active", b === btn));
    $("#img2img-box").classList.toggle("hidden", state.imgMode !== "img2img");
  })
);

$("#img-denoise").addEventListener("input", (e) => ($("#img-denoise-val").textContent = e.target.value));

async function uploadImageFile(fileInput) {
  const file = fileInput.files?.[0];
  if (!file) return "";
  const dataUrl = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
  const res = await api("/api/comfy/upload-image", {
    method: "POST",
    body: { dataUrl, filename: file.name }
  });
  return res.filename;
}

$("#img-upload").addEventListener("change", async (e) => {
  try {
    state.uploadedImgFile = await uploadImageFile(e.target);
    toast(`Uploaded ${state.uploadedImgFile}`, "success");
  } catch (err) {
    toast(err.message, "error");
  }
});

$("#vid-upload").addEventListener("change", async (e) => {
  try {
    state.uploadedVidFile = await uploadImageFile(e.target);
    toast(`Uploaded ${state.uploadedVidFile}`, "success");
  } catch (err) {
    toast(err.message, "error");
  }
});

async function pollPromptOutput(promptId, statusEl, previewBox) {
  statusEl.textContent = "Generating with ComfyUI...";
  for (let i = 0; i < 600; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    try {
      const hist = await api(`/api/comfy/history/${promptId}`);
      const entry = hist[promptId];
      if (!entry) continue;
      if (entry.status?.status_str === "error") {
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
        statusEl.textContent = `Done (${media.length} output${media.length > 1 ? "s" : ""})`;
        previewBox.innerHTML = media
          .map((m) =>
            m.filename.endsWith(".mp4") || m.filename.endsWith(".webm")
              ? `<video src="${m.url}" controls autoplay loop muted></video>`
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
    const res = await api("/api/generate/image", { method: "POST", body });
    toast("Queued image generation!", "info");
    pollPromptOutput(res.prompt_id, $("#img-status"), $("#img-preview-box"));
  } catch (err) {
    toast(err.message, "error");
  }
});

$("#btn-gen-video").addEventListener("click", async () => {
  try {
    const body = {
      engine: $("#vid-engine").value,
      model: $("#vid-model").value,
      textEncoder: $("#vid-clip").value,
      vae: $("#vid-vae").value,
      lora: $("#vid-lora").value,
      loraStrength: Number($("#vid-lora-strength").value || 0.8),
      prompt: $("#vid-prompt").value.trim(),
      negativePrompt: $("#vid-neg").value.trim(),
      width: Number($("#vid-width").value),
      height: Number($("#vid-height").value),
      frames: Number($("#vid-frames").value),
      fps: Number($("#vid-fps").value),
      steps: Number($("#vid-steps").value),
      cfg: Number($("#vid-cfg").value),
      inputImage: state.uploadedVidFile,
      motionBucketId: Number($("#vid-motion").value)
    };
    const res = await api("/api/generate/video", { method: "POST", body });
    toast("Queued video generation!", "info");
    pollPromptOutput(res.prompt_id, $("#vid-status"), $("#vid-preview-box"));
  } catch (err) {
    toast(err.message, "error");
  }
});

const interruptComfy = () => api("/api/comfy/interrupt", { method: "POST" }).then(() => toast("Interrupted", "info"));
$("#btn-interrupt-img").addEventListener("click", interruptComfy);
$("#btn-interrupt-vid").addEventListener("click", interruptComfy);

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
  connectSSE();
  const logsData = await api("/api/comfy/logs").catch(() => ({ logs: [] }));
  for (const l of logsData.logs || []) appendLog(l);
  await Promise.all([refreshSystem(), loadCatalog(), loadLocalModels(), loadDownloads()]);
  setInterval(refreshSystem, 10000);
}

init();
