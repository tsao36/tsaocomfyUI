import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { ComfyManager } from "./lib/comfyManager.js";
import { ModelDownloader } from "./lib/downloader.js";
import { OllamaClient } from "./lib/ollamaClient.js";
import { MODEL_CATALOG } from "./lib/modelCatalog.js";
import { getDiskUsage, getGpuInfo, scanLocalModels, classifyCheckpoint, MODEL_FOLDERS } from "./lib/systemInfo.js";
import { buildImageWorkflow, buildVideoWorkflow, buildLipSyncWorkflow } from "./lib/workflowBuilder.js";
import { ComfyProgressTracker } from "./lib/comfyProgress.js";
import { ScenePipelineManager } from "./lib/scenePipeline.js";
import { validateImagePairing, validateVideoPairing } from "./public/modelPairing.js";
import { planSceneClips } from "./public/videoControls.js";

const execFileAsync = promisify(execFile);

const existingNoProxy = process.env.NO_PROXY || process.env.no_proxy || "";
const loopbackNoProxy = "127.0.0.1,localhost";
process.env.NO_PROXY = existingNoProxy ? `${existingNoProxy},${loopbackNoProxy}` : loopbackNoProxy;
process.env.no_proxy = process.env.NO_PROXY;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const COMFY_DIR = path.join(ROOT_DIR, "comfyui");
const PUBLIC_DIR = path.join(__dirname, "public");
const CONFIG_PATH = path.join(__dirname, "data", "config.json");
const DOWNLOADS_STATE_PATH = path.join(__dirname, "data", "downloads.json");
const PORT = Number(process.env.PORT || 3000);

const comfy = new ComfyManager({ comfyDir: COMFY_DIR, configPath: CONFIG_PATH });
const comfyProgress = new ComfyProgressTracker({
  getBaseUrl: () => comfy.baseUrl,
  clientId: "amd-comfyui-studio"
});
const downloader = new ModelDownloader({ stateFile: DOWNLOADS_STATE_PATH });
const ollama = new OllamaClient();

async function waitForComfyPrompt(promptId, onProgress = () => {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let pollTimer = null;

    const cleanup = () => {
      comfyProgress.off("progress", onWsProgress);
      if (pollTimer) clearInterval(pollTimer);
    };

    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) reject(err);
      else resolve(value);
    };

    const onWsProgress = (p) => {
      if (!p || p.promptId !== promptId) return;
      try {
        onProgress(p);
      } catch {
        // ignore callback errors
      }
      if (p.phase === "error") {
        finish(new Error(p.error || "ComfyUI reported a workflow error"));
      } else if (p.phase === "interrupted") {
        finish(new Error("Interrupted by user"));
      }
    };

    comfyProgress.on("progress", onWsProgress);

    let polls = 0;
    const maxPolls = 4800; // up to 2 hours per clip
    const pollOnce = async () => {
      if (settled) return;
      polls += 1;
      if (polls > maxPolls) {
        return finish(new Error("Timed out waiting for ComfyUI clip output"));
      }
      try {
        const histRes = await fetch(`${comfy.baseUrl}/history/${encodeURIComponent(promptId)}`, {
          signal: AbortSignal.timeout(4000)
        });
        if (!histRes.ok) return;
        const hist = await histRes.json();
        const entry = hist && hist[promptId];
        if (!entry) return;
        if (entry.status?.status_str === "error") {
          return finish(new Error("ComfyUI reported a workflow error (check Dashboard Console)"));
        }
        const outputs = entry.outputs || {};
        for (const nodeOut of Object.values(outputs)) {
          for (const key of ["videos", "gifs", "images"]) {
            if (Array.isArray(nodeOut[key]) && nodeOut[key].length > 0) {
              const f = nodeOut[key][0];
              const relPath = f.subfolder ? `${f.subfolder}/${f.filename}` : f.filename;
              return finish(null, { filename: f.filename, relPath });
            }
          }
        }
      } catch {
        // retry on transient errors
      }
    };

    pollTimer = setInterval(pollOnce, 1500);
  });
}

const scenePipeline = new ScenePipelineManager({
  comfyDir: COMFY_DIR,
  getPythonPath: () => comfy.pythonExe,
  submitWorkflow: (workflow, kind) => submitToComfy(workflow, kind),
  waitForPrompt: (promptId, onProgress) => waitForComfyPrompt(promptId, onProgress),
  interruptComfy: async () => {
    const health = await comfy.checkHealth();
    if (health.alive) {
      await fetch(`${comfy.baseUrl}/interrupt`, { method: "POST" });
    }
  },
  generateScript: (opts) => ollama.generateSceneScript(opts)
});

const sseClients = new Set();

function broadcastSSE(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

async function syncComfyQueue() {
  try {
    const health = await comfy.checkHealth();
    if (!health.alive) {
      if (comfyProgress.hasActivePrompts()) {
        comfyProgress.handleComfyStopped("Interrupted (ComfyUI offline)");
      }
      return;
    }
    await comfyProgress.ensureConnected();
    const res = await fetch(`${comfy.baseUrl}/queue`, { signal: AbortSignal.timeout(2000) });
    if (res.ok) {
      const queueData = await res.json();
      const liveIds = new Set(
        [
          ...(Array.isArray(queueData.queue_running) ? queueData.queue_running : []),
          ...(Array.isArray(queueData.queue_pending) ? queueData.queue_pending : [])
        ]
          .filter((item) => Array.isArray(item) && item[1])
          .map((item) => String(item[1]))
      );
      for (const active of comfyProgress.getActiveStates()) {
        if (liveIds.has(active.promptId)) continue;
        try {
          const histRes = await fetch(`${comfy.baseUrl}/history/${encodeURIComponent(active.promptId)}`, {
            signal: AbortSignal.timeout(2000)
          });
          if (histRes.ok) {
            const hist = await histRes.json();
            const entry = hist && hist[active.promptId];
            if (entry) {
              if (entry.status?.status_str === "error") {
                comfyProgress.failPrompt(active.promptId);
              } else {
                comfyProgress.completePrompt(active.promptId);
              }
            }
          }
        } catch {
          // fall through so syncFromQueue marks vanished prompt as interrupted
        }
      }
      comfyProgress.syncFromQueue(queueData);
    }
  } catch {
    // ignore transient queue sync errors
  }
}

comfy.on("log", (entry) => broadcastSSE("comfy_log", entry));
comfy.on("status", (state) => {
  broadcastSSE("comfy_status", state);
  if (state.status === "running") {
    syncComfyQueue();
  } else if (state.status === "stopped" || state.status === "error") {
    comfyProgress.handleComfyStopped(
      state.status === "error" ? "Interrupted (ComfyUI crashed)" : "Interrupted (ComfyUI stopped)"
    );
  }
});
comfyProgress.on("reconnected", () => {
  syncComfyQueue();
});
comfyProgress.on("progress", (progress) => broadcastSSE("generation_progress", progress));
scenePipeline.on("progress", (sceneState) => broadcastSSE("scene_progress", sceneState));
downloader.on("progress", (job) => broadcastSSE("download_progress", job));

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".webm": "video/webm"
};

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

async function readJsonBody(req, maxBytes = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf-8");
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function listGalleryFiles() {
  const outDir = path.join(COMFY_DIR, "output");
  if (!fs.existsSync(outDir)) return [];
  const exts = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".mp4", ".webm"]);
  const items = [];
  const walk = (dir, relBase = "") => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(full, rel);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!exts.has(ext)) continue;
        try {
          const st = fs.statSync(full);
          const isVideo =
            ext === ".mp4" ||
            ext === ".webm" ||
            (ext === ".webp" && entry.name.toLowerCase().includes("vid")) ||
            ext === ".gif";
          items.push({
            filename: entry.name,
            relPath: rel,
            url: `/media/${encodeURIComponent(rel)}`,
            type: isVideo ? "video" : "image",
            ext,
            sizeBytes: st.size,
            createdAt: st.mtime.toISOString(),
            mtimeMs: st.mtimeMs
          });
        } catch {
          // ignore
        }
      }
    }
  };
  walk(outDir);
  items.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return items;
}

async function submitToComfy(workflow, kind = "unknown") {
  const health = await comfy.checkHealth();
  if (!health.alive) {
    throw new Error("ComfyUI is not running. Start ComfyUI from the Dashboard first.");
  }
  await comfyProgress.ensureConnected();
  const clientId = comfyProgress.clientId;
  const res = await fetch(`${comfy.baseUrl}/prompt`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: workflow, client_id: clientId })
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    const errMsg = data.error?.message || data.node_errors ? JSON.stringify(data) : `ComfyUI HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  if (data.prompt_id) {
    comfyProgress.registerPrompt(data.prompt_id, { kind, workflow });
  }
  return data;
}

function serveStatic(req, res, pathname) {
  let filePath = path.join(PUBLIC_DIR, pathname === "/" ? "index.html" : pathname);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(PUBLIC_DIR, "index.html");
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
  fs.createReadStream(filePath).pipe(res);
}

function serveMedia(req, res, encodedRel) {
  const rel = decodeURIComponent(encodedRel);
  const outDir = path.join(COMFY_DIR, "output");
  const fullPath = path.resolve(outDir, rel);
  if (!fullPath.startsWith(outDir) || !fs.existsSync(fullPath)) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  const stat = fs.statSync(fullPath);
  const ext = path.extname(fullPath).toLowerCase();
  const contentType = MIME[ext] || "application/octet-stream";
  const range = req.headers.range;

  if (range) {
    const parts = range.replace(/bytes=/, "").split("-");
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
    res.writeHead(206, {
      "Content-Range": `bytes ${start}-${end}/${stat.size}`,
      "Accept-Ranges": "bytes",
      "Content-Length": end - start + 1,
      "Content-Type": contentType
    });
    fs.createReadStream(fullPath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      "Content-Length": stat.size,
      "Content-Type": contentType
    });
    fs.createReadStream(fullPath).pipe(res);
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = url.pathname;

  try {
    // SSE stream
    if (req.method === "GET" && pathname === "/api/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive"
      });
      res.write(`event: comfy_status\ndata: ${JSON.stringify(comfy.getState())}\n\n`);
      await syncComfyQueue();
      for (const active of comfyProgress.getActiveStates()) {
        res.write(`event: generation_progress\ndata: ${JSON.stringify(active)}\n\n`);
      }
      const activeScene = scenePipeline.getState();
      if (activeScene) {
        res.write(`event: scene_progress\ndata: ${JSON.stringify(activeScene)}\n\n`);
      }
      sseClients.add(res);
      req.on("close", () => sseClients.delete(res));
      return;
    }

    // Media serving
    if (req.method === "GET" && pathname.startsWith("/media/")) {
      return serveMedia(req, res, pathname.slice("/media/".length));
    }

    // System overview
    if (req.method === "GET" && pathname === "/api/system") {
      const [disks, gpu, health, ollamaStatus] = await Promise.all([
        getDiskUsage(),
        getGpuInfo(),
        comfy.checkHealth(),
        ollama.getStatus()
      ]);
      return sendJson(res, 200, {
        disks,
        gpu,
        comfy: { ...comfy.getState(), alive: health.alive, stats: health.stats },
        ollama: ollamaStatus,
        paths: {
          root: ROOT_DIR,
          comfyDir: COMFY_DIR,
          modelsRoots: comfy.modelsRoots
        }
      });
    }

    // ComfyUI Engine Controls
    if (req.method === "GET" && pathname === "/api/comfy/logs") {
      return sendJson(res, 200, { logs: comfy.logs });
    }
    if (req.method === "POST" && pathname === "/api/comfy/start") {
      const state = await comfy.start();
      return sendJson(res, 200, state);
    }
    if (req.method === "POST" && pathname === "/api/comfy/stop") {
      const state = await comfy.stop();
      return sendJson(res, 200, state);
    }
    if (req.method === "POST" && pathname === "/api/comfy/restart") {
      const state = await comfy.restart();
      return sendJson(res, 200, state);
    }
    if (req.method === "POST" && pathname === "/api/comfy/config") {
      const body = await readJsonBody(req);
      const updated = comfy.saveConfig(body);
      return sendJson(res, 200, { config: updated, modelsRoots: comfy.modelsRoots });
    }
    if (req.method === "GET" && pathname === "/api/comfy/queue") {
      const health = await comfy.checkHealth();
      if (!health.alive) return sendJson(res, 200, { queue_running: [], queue_pending: [] });
      const r = await fetch(`${comfy.baseUrl}/queue`);
      return sendJson(res, 200, await r.json());
    }
    if (req.method === "POST" && pathname === "/api/comfy/interrupt") {
      const health = await comfy.checkHealth();
      if (health.alive) {
        await fetch(`${comfy.baseUrl}/interrupt`, { method: "POST" });
      }
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === "GET" && pathname.startsWith("/api/comfy/history/")) {
      const promptId = pathname.slice("/api/comfy/history/".length);
      const health = await comfy.checkHealth();
      if (!health.alive) return sendJson(res, 503, { error: "ComfyUI offline" });
      const r = await fetch(`${comfy.baseUrl}/history/${encodeURIComponent(promptId)}`);
      const data = await r.json();
      return sendJson(res, 200, data);
    }
    if (req.method === "POST" && pathname === "/api/comfy/upload-image") {
      const body = await readJsonBody(req);
      const { dataUrl, filename = `upload_${Date.now()}.png` } = body;
      if (!dataUrl || !dataUrl.includes(",")) {
        return sendJson(res, 400, { error: "Invalid image dataUrl" });
      }
      const base64 = dataUrl.split(",")[1];
      const buf = Buffer.from(base64, "base64");
      const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "_");
      const inputDir = path.join(COMFY_DIR, "input");
      fs.mkdirSync(inputDir, { recursive: true });
      fs.writeFileSync(path.join(inputDir, safeName), buf);
      return sendJson(res, 200, { filename: safeName });
    }
    if (req.method === "POST" && pathname === "/api/comfy/upload-media") {
      const body = await readJsonBody(req, 200 * 1024 * 1024);
      const inputDir = path.join(COMFY_DIR, "input");
      fs.mkdirSync(inputDir, { recursive: true });

      if (body.galleryRelPath) {
        const outDir = path.join(COMFY_DIR, "output");
        const srcPath = path.resolve(outDir, body.galleryRelPath);
        if (!srcPath.startsWith(outDir) || !fs.existsSync(srcPath)) {
          return sendJson(res, 404, { error: "Selected gallery video not found" });
        }
        const ext = path.extname(srcPath).toLowerCase();
        const base = path.basename(srcPath, ext).replace(/[^a-zA-Z0-9._-]/g, "_");
        if (ext === ".webp" || ext === ".gif") {
          const mp4Name = `studio_in_${base}_${Date.now()}.mp4`;
          const dstPath = path.join(inputDir, mp4Name);
          await execFileAsync("ffmpeg", [
            "-y",
            "-i", srcPath,
            "-movflags", "faststart",
            "-pix_fmt", "yuv420p",
            "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
            dstPath
          ]);
          return sendJson(res, 200, { filename: mp4Name });
        }
        const safeName = `studio_in_${base}_${Date.now()}${ext}`;
        fs.copyFileSync(srcPath, path.join(inputDir, safeName));
        return sendJson(res, 200, { filename: safeName });
      }

      const { dataUrl, filename = `upload_${Date.now()}.bin` } = body;
      if (!dataUrl || !dataUrl.includes(",")) {
        return sendJson(res, 400, { error: "Invalid media dataUrl" });
      }
      const base64 = dataUrl.split(",")[1];
      const buf = Buffer.from(base64, "base64");
      const safeName = `${Date.now()}_${filename.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
      const dstPath = path.join(inputDir, safeName);
      fs.writeFileSync(dstPath, buf);

      const ext = path.extname(safeName).toLowerCase();
      if (ext === ".webp" || ext === ".gif") {
        const mp4Name = `${path.basename(safeName, ext)}.mp4`;
        const mp4Path = path.join(inputDir, mp4Name);
        await execFileAsync("ffmpeg", [
          "-y",
          "-i", dstPath,
          "-movflags", "faststart",
          "-pix_fmt", "yuv420p",
          "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
          mp4Path
        ]);
        return sendJson(res, 200, { filename: mp4Name });
      }
      return sendJson(res, 200, { filename: safeName });
    }

    // Generation endpoints
    if (req.method === "POST" && pathname === "/api/generate/image") {
      const body = await readJsonBody(req);
      if (!body.checkpoint) {
        return sendJson(res, 400, { error: "Please select an image checkpoint first (download DreamShaper or another image model in Model Hub if empty)." });
      }
      const compatibility = classifyCheckpoint(body.checkpoint);
      if (compatibility !== "image") {
        return sendJson(res, 400, {
          error: `“${body.checkpoint}” is a ${compatibility.toUpperCase()} video model and cannot be used for text-to-image. Select an image checkpoint such as DreamShaper.`
        });
      }
      const pairingError = validateImagePairing(body);
      if (pairingError) {
        return sendJson(res, 400, { error: pairingError });
      }
      const workflow = buildImageWorkflow(body);
      const submitted = await submitToComfy(workflow, "image");
      const resizedTo =
        body.mode === "img2img" && body.inputImage
          ? { width: Number(body.width || 1024), height: Number(body.height || 1024) }
          : null;
      return sendJson(res, 200, { ...submitted, workflow, resizedTo });
    }

    if (req.method === "POST" && pathname === "/api/generate/video") {
      const body = await readJsonBody(req);
      if (!body.model) {
        return sendJson(res, 400, { error: "Please select a video model first (download Wan 2.1, LTX-Video, or SVD in Model Hub)." });
      }
      if (body.engine === "svd" && !body.inputImage) {
        return sendJson(res, 400, { error: "Stable Video Diffusion requires a Start Image. Upload a starting frame first." });
      }
      const pairingError = validateVideoPairing(body);
      if (pairingError) {
        return sendJson(res, 400, { error: pairingError });
      }
      const workflow = buildVideoWorkflow(body);
      const submitted = await submitToComfy(workflow, "video");
      return sendJson(res, 200, { ...submitted, workflow });
    }

    if (req.method === "POST" && pathname === "/api/generate/video-scene") {
      const body = await readJsonBody(req);
      if (!body.model) {
        return sendJson(res, 400, { error: "Please select a video model first (download Wan 2.1, LTX-Video, or SVD in Model Hub)." });
      }
      const pairingError = validateVideoPairing(body);
      if (pairingError) {
        return sendJson(res, 400, { error: pairingError });
      }
      const health = await comfy.checkHealth();
      if (!health.alive) {
        return sendJson(res, 503, { error: "ComfyUI is not running. Start ComfyUI from the Dashboard first." });
      }
      const job = await scenePipeline.startScene(body);
      return sendJson(res, 200, { job });
    }

    if (req.method === "GET" && pathname === "/api/generate/video-scene/status") {
      return sendJson(res, 200, { job: scenePipeline.getState() });
    }

    if (req.method === "POST" && pathname === "/api/generate/video-scene/cancel") {
      const cancelled = await scenePipeline.cancel();
      return sendJson(res, 200, { cancelled });
    }

    if (req.method === "POST" && pathname === "/api/generate/lipsync") {
      const body = await readJsonBody(req);
      if (!body.inputVideo) {
        return sendJson(res, 400, { error: "Please upload a video or select one from your Gallery first." });
      }
      if (!body.inputAudio) {
        return sendJson(res, 400, { error: "Please upload an audio file (.wav, .mp3, .m4a, etc.) first." });
      }
      const workflow = buildLipSyncWorkflow(body);
      const submitted = await submitToComfy(workflow, "lipsync");
      return sendJson(res, 200, { ...submitted, workflow });
    }

    // Model Hub & Downloads
    if (req.method === "GET" && pathname === "/api/models/catalog") {
      return sendJson(res, 200, MODEL_CATALOG);
    }
    if (req.method === "GET" && pathname === "/api/models/local") {
      const local = scanLocalModels(comfy.modelsRoots);
      return sendJson(res, 200, { models: local, roots: comfy.modelsRoots });
    }
    if (req.method === "GET" && pathname === "/api/models/downloads") {
      return sendJson(res, 200, { jobs: downloader.listJobs() });
    }
    if (req.method === "POST" && pathname === "/api/models/download") {
      const body = await readJsonBody(req);
      const { url, folder = "checkpoints", filename = "", destination = "default", hfToken = "", civitaiKey = "" } = body;
      if (!url || !/^https?:\/\//i.test(url)) {
        return sendJson(res, 400, { error: "Valid http/https download URL is required" });
      }
      if (!MODEL_FOLDERS.includes(folder)) {
        return sendJson(res, 400, { error: `Invalid model folder: ${folder}` });
      }
      let baseRoot = path.join(COMFY_DIR, "models");
      if (destination === "extra" && comfy.config.extraModelsPath?.trim()) {
        baseRoot = comfy.config.extraModelsPath.trim();
      }
      const targetDir = path.join(baseRoot, folder);
      const job = downloader.startDownload({ url, targetDir, filename, hfToken, civitaiKey });
      return sendJson(res, 200, { job });
    }
    if (req.method === "POST" && pathname.startsWith("/api/models/downloads/") && pathname.endsWith("/pause")) {
      const id = pathname.slice("/api/models/downloads/".length, -"/pause".length);
      return sendJson(res, 200, { paused: downloader.pause(id) });
    }
    if (req.method === "POST" && pathname.startsWith("/api/models/downloads/") && pathname.endsWith("/resume")) {
      const id = pathname.slice("/api/models/downloads/".length, -"/resume".length);
      const body = await readJsonBody(req);
      const job = downloader.resume(id, {
        hfToken: body.hfToken || "",
        civitaiKey: body.civitaiKey || ""
      });
      if (!job) {
        return sendJson(res, 404, { error: "Resumable download job not found" });
      }
      return sendJson(res, 200, { job });
    }
    if (req.method === "POST" && pathname.startsWith("/api/models/downloads/") && pathname.endsWith("/cancel")) {
      const id = pathname.slice("/api/models/downloads/".length, -"/cancel".length);
      return sendJson(res, 200, { cancelled: downloader.cancel(id) });
    }
    if (req.method === "POST" && pathname === "/api/models/delete") {
      const body = await readJsonBody(req);
      const targetPath = path.resolve(body.path || "");
      const allowed = comfy.modelsRoots.some((r) => targetPath.startsWith(path.resolve(r)));
      if (!allowed || !fs.existsSync(targetPath)) {
        return sendJson(res, 400, { error: "Invalid or missing model file path" });
      }
      fs.unlinkSync(targetPath);
      return sendJson(res, 200, { deleted: targetPath });
    }

    // Ollama Uncensored LLM endpoints
    if (req.method === "GET" && pathname === "/api/ollama/status") {
      return sendJson(res, 200, await ollama.getStatus());
    }
    if (req.method === "POST" && pathname === "/api/ollama/chat") {
      const body = await readJsonBody(req);
      return await ollama.streamChat(body, res);
    }
    if (req.method === "POST" && pathname === "/api/ollama/pull") {
      const body = await readJsonBody(req);
      if (!body.name) return sendJson(res, 400, { error: "Model name required" });
      return await ollama.streamPull(body.name, res);
    }
    if (req.method === "POST" && pathname === "/api/ollama/delete") {
      const body = await readJsonBody(req);
      return sendJson(res, 200, await ollama.deleteModel(body.name));
    }
    if (req.method === "POST" && pathname === "/api/ollama/enhance-prompt") {
      const body = await readJsonBody(req);
      const result = await ollama.enhancePrompt(body);
      return sendJson(res, 200, result);
    }
    if (req.method === "POST" && pathname === "/api/ollama/scene-script") {
      const body = await readJsonBody(req);
      const plan = planSceneClips({
        totalDuration: body.totalDuration,
        clipDuration: body.clipDuration,
        fps: body.fps,
        engine: body.engine
      });
      const result = await ollama.generateSceneScript({
        model: body.model || "",
        scene: body.scene || "",
        clipCount: body.clipCount || plan.clipCount,
        clipDurationSec: plan.actualClipDuration,
        totalDurationSec: plan.actualTotalDuration,
        negativePrompt: body.negativePrompt
      });
      return sendJson(res, 200, { ...result, plan });
    }

    // Gallery endpoints
    if (req.method === "GET" && pathname === "/api/gallery") {
      return sendJson(res, 200, { items: listGalleryFiles() });
    }
    if (req.method === "POST" && pathname === "/api/gallery/delete") {
      const body = await readJsonBody(req);
      const outDir = path.join(COMFY_DIR, "output");
      const fullPath = path.resolve(outDir, body.relPath || "");
      if (!fullPath.startsWith(outDir) || !fs.existsSync(fullPath)) {
        return sendJson(res, 400, { error: "File not found" });
      }
      fs.unlinkSync(fullPath);
      return sendJson(res, 200, { deleted: body.relPath });
    }

    // Static frontend
    if (req.method === "GET") {
      return serveStatic(req, res, pathname);
    }

    sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    console.error("[API ERROR]", pathname, err);
    if (!res.headersSent) {
      sendJson(res, 500, { error: err.message || "Internal server error" });
    }
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`ComfyUI Studio WebApp running at http://127.0.0.1:${PORT}`);
  syncComfyQueue();
});
