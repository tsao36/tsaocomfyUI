import EventEmitter from "node:events";

function isSamplerNode(nodeType) {
  return typeof nodeType === "string" && /sampler/i.test(nodeType);
}

export function inferWorkflowKind(workflow) {
  if (!workflow || typeof workflow !== "object") return "unknown";
  const types = Object.values(workflow)
    .map((n) => (n && typeof n.class_type === "string" ? n.class_type : ""))
    .filter(Boolean);
  if (
    types.some((t) =>
      /SaveAnimatedWEBP|SaveVideo|VideoCombine|EmptyHunyuanLatentVideo|EmptyLTXVLatentVideo|SVD_img2vid|LTXVConditioning|Wan/i.test(
        t
      )
    )
  ) {
    return "video";
  }
  if (types.length > 0) return "image";
  return "unknown";
}

export function describeNodeStage(nodeType, kind = "image") {
  if (!nodeType) return { phase: "running", label: "Processing...", basePercent: 5 };

  if (isSamplerNode(nodeType)) {
    return { phase: "sampling", label: "Sampling...", basePercent: 15 };
  }
  if (/VAEDecode/i.test(nodeType)) {
    return {
      phase: "decoding",
      label: kind === "video" ? "Decoding video frames..." : "Decoding image...",
      basePercent: 96
    };
  }
  if (/SaveImage|SaveAnimatedWEBP|SaveVideo|VideoCombine/i.test(nodeType)) {
    return { phase: "saving", label: "Saving output...", basePercent: 98 };
  }
  if (/CheckpointLoader|UNETLoader|UnetLoader/i.test(nodeType)) {
    return { phase: "running", label: "Loading model...", basePercent: 5 };
  }
  if (/CLIPLoader/i.test(nodeType)) {
    return { phase: "running", label: "Loading text encoder...", basePercent: 8 };
  }
  if (/VAELoader/i.test(nodeType)) {
    return { phase: "running", label: "Loading VAE...", basePercent: 10 };
  }
  if (/LoraLoader/i.test(nodeType)) {
    return { phase: "running", label: "Loading LoRA...", basePercent: 10 };
  }
  if (/CLIPTextEncode|Conditioning/i.test(nodeType)) {
    return { phase: "running", label: "Encoding prompt...", basePercent: 12 };
  }
  if (/LoadImage|ImageScale|VAEEncode|Empty.*Latent|ModelSampling|CFGGuidance/i.test(nodeType)) {
    return { phase: "running", label: "Preparing latent...", basePercent: 15 };
  }
  return { phase: "running", label: `Running ${nodeType}...`, basePercent: 10 };
}

export class ComfyProgressTracker extends EventEmitter {
  constructor({
    getBaseUrl,
    clientId = "amd-comfyui-studio",
    WebSocketImpl = globalThis.WebSocket,
    reconnectDelayMs = 2000
  }) {
    super();
    this.getBaseUrl = getBaseUrl;
    this.clientId = clientId;
    this.WebSocketImpl = WebSocketImpl;
    this.reconnectDelayMs = reconnectDelayMs;

    this.ws = null;
    this.wsUrl = "";
    this.closed = false;
    this.reconnectTimer = null;
    this._hasConnectedOnce = false;
    this.currentPromptId = null;
    this.prompts = new Map(); // promptId -> { kind, nodeTypes, state }
  }

  buildWsUrl() {
    const base = this.getBaseUrl().replace(/^http/i, (m) => (m.toLowerCase() === "https" ? "wss" : "ws"));
    return `${base.replace(/\/+$/, "")}/ws?clientId=${encodeURIComponent(this.clientId)}`;
  }

  ensureConnected(timeoutMs = 1500) {
    if (this.closed || !this.WebSocketImpl) return Promise.resolve(false);
    const targetUrl = this.buildWsUrl();

    if (this.ws && this.wsUrl === targetUrl && this.ws.readyState === this.WebSocketImpl.OPEN) {
      return Promise.resolve(true);
    }

    if (this.ws && this.wsUrl !== targetUrl) {
      this._teardownSocket();
    }

    return new Promise((resolve) => {
      let settled = false;
      const done = (ok) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(ok);
      };

      const timer = setTimeout(() => done(false), timeoutMs);

      if (!this.ws || this.ws.readyState >= this.WebSocketImpl.CLOSING) {
        this._openSocket(targetUrl);
      }

      const sock = this.ws;
      if (!sock) return done(false);
      if (sock.readyState === this.WebSocketImpl.OPEN) return done(true);

      const onOpen = () => {
        cleanup();
        done(true);
      };
      const onFail = () => {
        cleanup();
        done(false);
      };
      const cleanup = () => {
        sock.removeEventListener("open", onOpen);
        sock.removeEventListener("error", onFail);
        sock.removeEventListener("close", onFail);
      };

      sock.addEventListener("open", onOpen);
      sock.addEventListener("error", onFail);
      sock.addEventListener("close", onFail);
    });
  }

  _openSocket(targetUrl) {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.wsUrl = targetUrl;
    let sock;
    try {
      sock = new this.WebSocketImpl(targetUrl);
    } catch {
      this.ws = null;
      return;
    }
    this.ws = sock;

    sock.addEventListener("open", () => {
      if (this._hasConnectedOnce) {
        this.emit("reconnected");
      }
      this._hasConnectedOnce = true;
    });

    sock.addEventListener("message", (event) => {
      if (typeof event.data !== "string") return; // ignore binary preview frames
      try {
        const msg = JSON.parse(event.data);
        this.handleMessage(msg);
      } catch {
        // ignore malformed frames
      }
    });

    sock.addEventListener("close", () => {
      if (this.ws === sock) {
        this.ws = null;
      }
      if (!this.closed && this.hasActivePrompts()) {
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          if (!this.closed && this.hasActivePrompts()) {
            this.ensureConnected();
          }
        }, this.reconnectDelayMs);
      }
    });

    sock.addEventListener("error", () => {
      // handled by close event
    });
  }

  _teardownSocket() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  close() {
    this.closed = true;
    this._teardownSocket();
  }

  hasActivePrompts() {
    for (const entry of this.prompts.values()) {
      if (!["completed", "error", "interrupted"].includes(entry.state.phase)) {
        return true;
      }
    }
    return false;
  }

  getActiveStates() {
    const active = [];
    for (const entry of this.prompts.values()) {
      if (!["completed", "error", "interrupted"].includes(entry.state.phase)) {
        active.push(entry.state);
      }
    }
    return active;
  }

  interruptAllActive(stageLabel = "Interrupted") {
    const interrupted = [];
    for (const [promptId, entry] of this.prompts.entries()) {
      if (["completed", "error", "interrupted"].includes(entry.state.phase)) continue;
      const updated = this._updateAndEmit(promptId, {
        phase: "interrupted",
        nodeId: null,
        nodeType: null,
        stageLabel,
        indeterminate: false
      });
      if (updated) interrupted.push(updated);
    }
    this.currentPromptId = null;
    return interrupted;
  }

  handleComfyStopped(stageLabel = "Interrupted (ComfyUI stopped)") {
    this._teardownSocket();
    return this.interruptAllActive(stageLabel);
  }

  completePrompt(promptId) {
    const entry = this.prompts.get(promptId);
    if (!entry || ["completed", "error", "interrupted"].includes(entry.state.phase)) return null;
    if (this.currentPromptId === promptId) this.currentPromptId = null;
    return this._updateAndEmit(promptId, {
      phase: "completed",
      percent: 100,
      nodeId: null,
      nodeType: null,
      stageLabel: "Completed",
      indeterminate: false
    });
  }

  failPrompt(promptId, error = "ComfyUI workflow execution error") {
    const entry = this.prompts.get(promptId);
    if (!entry || ["completed", "error", "interrupted"].includes(entry.state.phase)) return null;
    if (this.currentPromptId === promptId) this.currentPromptId = null;
    return this._updateAndEmit(promptId, {
      phase: "error",
      stageLabel: "Generation failed",
      indeterminate: false,
      error
    });
  }

  registerPrompt(promptId, { kind = "unknown", workflow = null, queuePosition = null } = {}) {
    if (!promptId) return null;
    const nodeTypes = {};
    if (workflow && typeof workflow === "object") {
      for (const [id, node] of Object.entries(workflow)) {
        if (node && typeof node.class_type === "string") {
          nodeTypes[String(id)] = node.class_type;
        }
      }
    }

    const resolvedKind = kind && kind !== "unknown" ? kind : inferWorkflowKind(workflow);
    const existing = this.prompts.get(promptId);
    if (existing) {
      if (resolvedKind !== "unknown") existing.kind = resolvedKind;
      existing.nodeTypes = { ...existing.nodeTypes, ...nodeTypes };
      const patch = {
        kind: existing.kind,
        queuePosition: queuePosition != null ? queuePosition : existing.state.queuePosition ?? null
      };
      if (existing.state.nodeId && !existing.state.nodeType && existing.nodeTypes[existing.state.nodeId]) {
        const nodeType = existing.nodeTypes[existing.state.nodeId];
        patch.nodeType = nodeType;
        if (existing.state.phase === "running" || existing.state.phase === "sampling") {
          const stage = describeNodeStage(nodeType, existing.kind);
          if (existing.state.maxSteps > 0) {
            patch.stageLabel = isSamplerNode(nodeType)
              ? `Sampling · Step ${existing.state.step} / ${existing.state.maxSteps}`
              : `${stage.label.replace(/\.+$/, "")} · ${existing.state.step} / ${existing.state.maxSteps}`;
          } else {
            patch.stageLabel = stage.label;
          }
        }
      }
      return this._updateAndEmit(promptId, patch);
    }

    const now = Date.now();
    const state = {
      promptId,
      kind: resolvedKind,
      phase: "queued",
      percent: 0,
      step: 0,
      maxSteps: 0,
      nodeId: null,
      nodeType: null,
      stageLabel: queuePosition && queuePosition > 1 ? `Queued (#${queuePosition} in queue)...` : "Queued...",
      indeterminate: true,
      error: null,
      queuePosition: queuePosition ?? null,
      startedAt: now,
      samplingStartedAt: null,
      updatedAt: now
    };

    this.prompts.set(promptId, { kind: resolvedKind, nodeTypes, state });
    if (this.prompts.size > 50) {
      const oldestKey = this.prompts.keys().next().value;
      this.prompts.delete(oldestKey);
    }

    this.emit("progress", state);
    return state;
  }

  syncFromQueue(queueData) {
    if (!queueData || typeof queueData !== "object") return [];
    const synced = [];
    const liveIds = new Set();
    const running = Array.isArray(queueData.queue_running) ? queueData.queue_running : [];
    const pending = Array.isArray(queueData.queue_pending) ? queueData.queue_pending : [];

    for (const item of running) {
      if (!Array.isArray(item) || !item[1]) continue;
      const promptId = String(item[1]);
      liveIds.add(promptId);
      const workflow = item[2] && typeof item[2] === "object" ? item[2] : null;
      const extra = item[3] && typeof item[3] === "object" ? item[3] : {};
      const kind = inferWorkflowKind(workflow);
      const existed = this.prompts.has(promptId);
      const state = this.registerPrompt(promptId, { kind, workflow, queuePosition: 0 });
      this.currentPromptId = promptId;
      if (!existed || state.phase === "queued") {
        const startedAt = Number(extra.create_time) || state.startedAt || Date.now();
        const updated = this._updateAndEmit(promptId, {
          phase: "running",
          percent: Math.max(state.percent || 0, 5),
          stageLabel: kind === "video" ? "Generating video..." : "Processing...",
          indeterminate: true,
          queuePosition: 0,
          startedAt
        });
        synced.push(updated);
      } else {
        synced.push(state);
      }
    }

    pending.forEach((item, idx) => {
      if (!Array.isArray(item) || !item[1]) return;
      const promptId = String(item[1]);
      liveIds.add(promptId);
      const workflow = item[2] && typeof item[2] === "object" ? item[2] : null;
      const kind = inferWorkflowKind(workflow);
      const pos = running.length + idx + 1;
      const state = this.registerPrompt(promptId, { kind, workflow, queuePosition: pos });
      synced.push(state);
    });

    for (const [promptId, entry] of this.prompts.entries()) {
      if (["completed", "error", "interrupted"].includes(entry.state.phase)) continue;
      if (liveIds.has(promptId)) continue;
      if (this.currentPromptId === promptId) this.currentPromptId = null;
      this._updateAndEmit(promptId, {
        phase: "interrupted",
        nodeId: null,
        nodeType: null,
        stageLabel: "Interrupted",
        indeterminate: false
      });
    }

    return synced;
  }

  _ensureEntry(promptId) {
    if (!promptId) return null;
    let entry = this.prompts.get(promptId);
    if (!entry) {
      const now = Date.now();
      entry = {
        kind: "unknown",
        nodeTypes: {},
        state: {
          promptId,
          kind: "unknown",
          phase: "running",
          percent: 0,
          step: 0,
          maxSteps: 0,
          nodeId: null,
          nodeType: null,
          stageLabel: "Processing...",
          indeterminate: true,
          error: null,
          queuePosition: 0,
          startedAt: now,
          samplingStartedAt: null,
          updatedAt: now
        }
      };
      this.prompts.set(promptId, entry);
    }
    return entry;
  }

  _updateAndEmit(promptId, patch) {
    const entry = this._ensureEntry(promptId);
    if (!entry) return null;
    entry.state = {
      ...entry.state,
      ...patch,
      promptId,
      kind: entry.kind,
      updatedAt: Date.now()
    };
    this.emit("progress", entry.state);
    return entry.state;
  }

  handleMessage(msg) {
    if (!msg || typeof msg !== "object") return;
    const { type, data = {} } = msg;

    if (type === "execution_start") {
      const promptId = data.prompt_id;
      if (!promptId) return;
      this.currentPromptId = promptId;
      this._updateAndEmit(promptId, {
        phase: "running",
        percent: 2,
        step: 0,
        maxSteps: 0,
        stageLabel: "Starting workflow...",
        indeterminate: true,
        error: null
      });
      return;
    }

    if (type === "executing") {
      const promptId = data.prompt_id || this.currentPromptId;
      if (!promptId) return;
      const entry = this._ensureEntry(promptId);
      if (data.node === null) {
        if (this.currentPromptId === promptId) {
          this.currentPromptId = null;
        }
        if (entry.state.phase !== "error" && entry.state.phase !== "interrupted") {
          this._updateAndEmit(promptId, {
            phase: "completed",
            percent: 100,
            nodeId: null,
            nodeType: null,
            stageLabel: "Completed",
            indeterminate: false
          });
        }
        return;
      }

      const nodeId = String(data.node);
      const nodeType = entry.nodeTypes[nodeId] || null;
      const stage = describeNodeStage(nodeType, entry.kind);
      const nextPercent =
        stage.phase === "decoding" || stage.phase === "saving"
          ? Math.max(entry.state.percent || 0, stage.basePercent)
          : Math.max(entry.state.percent || 0, stage.basePercent);

      this._updateAndEmit(promptId, {
        phase: stage.phase,
        percent: stage.phase === "sampling" ? Math.min(entry.state.percent || 0, 15) : nextPercent,
        nodeId,
        nodeType,
        stageLabel: stage.label,
        indeterminate: true,
        samplingStartedAt: stage.phase === "sampling" ? Date.now() : entry.state.samplingStartedAt
      });
      return;
    }

    if (type === "progress") {
      const promptId = data.prompt_id || this.currentPromptId;
      if (!promptId) return;
      const entry = this._ensureEntry(promptId);
      const value = Number(data.value || 0);
      const max = Number(data.max || 0);
      const nodeId = data.node != null ? String(data.node) : entry.state.nodeId;
      const nodeType = (nodeId && entry.nodeTypes[nodeId]) || entry.state.nodeType;
      const percent = max > 0 ? Math.min(100, Math.max(0, Math.round((value / max) * 100))) : 0;

      let stageLabel = "Processing...";
      if (max > 0) {
        if (!nodeType || isSamplerNode(nodeType)) {
          stageLabel = `Sampling · Step ${value} / ${max}`;
        } else {
          const base = describeNodeStage(nodeType, entry.kind).label.replace(/\.+$/, "");
          stageLabel = `${base} · ${value} / ${max}`;
        }
      }

      const isSampling = !nodeType || isSamplerNode(nodeType);
      this._updateAndEmit(promptId, {
        phase: isSampling ? "sampling" : entry.state.phase,
        percent,
        step: value,
        maxSteps: max,
        nodeId,
        nodeType,
        stageLabel,
        indeterminate: max <= 0,
        samplingStartedAt: isSampling ? entry.state.samplingStartedAt || Date.now() : entry.state.samplingStartedAt
      });
      return;
    }

    if (type === "progress_state") {
      const promptId = data.prompt_id || this.currentPromptId;
      if (!promptId || !data.nodes || typeof data.nodes !== "object") return;
      const entry = this._ensureEntry(promptId);
      const nodes = Object.values(data.nodes);
      const activeNode =
        nodes.find((n) => n && n.state === "running" && Number(n.max) > 0 && isSamplerNode(entry.nodeTypes[String(n.node_id)])) ||
        nodes.find((n) => n && n.state === "running" && Number(n.max) > 0);
      if (!activeNode) return;

      this.handleMessage({
        type: "progress",
        data: {
          prompt_id: promptId,
          node: activeNode.node_id,
          value: activeNode.value,
          max: activeNode.max
        }
      });
      return;
    }

    if (type === "execution_error") {
      const promptId = data.prompt_id || this.currentPromptId;
      if (!promptId) return;
      if (this.currentPromptId === promptId) this.currentPromptId = null;
      const errMsg = data.exception_message || "ComfyUI workflow execution error";
      this._updateAndEmit(promptId, {
        phase: "error",
        stageLabel: "Generation failed",
        indeterminate: false,
        error: errMsg
      });
      return;
    }

    if (type === "execution_interrupted") {
      const promptId = data.prompt_id || this.currentPromptId;
      if (!promptId) return;
      if (this.currentPromptId === promptId) this.currentPromptId = null;
      this._updateAndEmit(promptId, {
        phase: "interrupted",
        stageLabel: "Interrupted",
        indeterminate: false
      });
    }
  }
}
