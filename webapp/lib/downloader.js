import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import EventEmitter, { once } from "node:events";

const ACTIVE_STATUSES = new Set(["starting", "downloading"]);
const RESUMABLE_STATUSES = new Set(["paused", "error"]);

export class ModelDownloader extends EventEmitter {
  constructor({ stateFile = "" } = {}) {
    super();
    this.jobs = new Map();
    this.stateFile = stateFile;
    if (this.stateFile) {
      this.loadPersistedJobs();
    }
  }

  toPublicJob(job) {
    const { controller, auth, ...rest } = job;
    const partPath = `${job.destPath}.part`;
    const canResume = RESUMABLE_STATUSES.has(job.status) && fs.existsSync(partPath);
    return { ...rest, canResume };
  }

  listJobs() {
    return Array.from(this.jobs.values()).map((job) => this.toPublicJob(job));
  }

  loadPersistedJobs() {
    try {
      if (!fs.existsSync(this.stateFile)) return;
      const raw = JSON.parse(fs.readFileSync(this.stateFile, "utf-8"));
      if (!Array.isArray(raw)) return;
      for (const saved of raw) {
        if (!saved?.id || !saved?.url || !saved?.destPath) continue;
        const partPath = `${saved.destPath}.part`;
        if (!fs.existsSync(partPath)) continue;
        const existingBytes = fs.statSync(partPath).size;
        const totalBytes = Number(saved.totalBytes || 0);
        const percent = totalBytes > 0 ? Math.min(99, Math.round((existingBytes / totalBytes) * 100)) : 0;
        const status = ACTIVE_STATUSES.has(saved.status) ? "paused" : saved.status;
        if (!RESUMABLE_STATUSES.has(status)) continue;
        this.jobs.set(saved.id, {
          id: saved.id,
          url: saved.url,
          filename: saved.filename || path.basename(saved.destPath),
          destPath: saved.destPath,
          status,
          downloadedBytes: existingBytes,
          totalBytes,
          percent,
          speedMBs: 0,
          resumed: false,
          error: status === "paused" ? null : saved.error || null,
          startedAt: saved.startedAt || new Date().toISOString(),
          controller: null,
          auth: { hfToken: "", civitaiKey: "" }
        });
      }
    } catch {
      // ignore corrupted state file
    }
  }

  persistJobs() {
    if (!this.stateFile) return;
    try {
      fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
      const serializable = Array.from(this.jobs.values())
        .filter((j) => ACTIVE_STATUSES.has(j.status) || RESUMABLE_STATUSES.has(j.status))
        .map(({ controller, auth, ...rest }) => rest);
      fs.writeFileSync(this.stateFile, JSON.stringify(serializable, null, 2), "utf-8");
    } catch {
      // ignore persistence errors
    }
  }

  startDownload({ url, targetDir, filename, hfToken = "", civitaiKey = "" }) {
    const safeName = (filename || this.inferFilename(url)).replace(/[<>:"/\\|?*]/g, "_");
    fs.mkdirSync(targetDir, { recursive: true });
    const destPath = path.join(targetDir, safeName);
    const partPath = `${destPath}.part`;

    // If an active job for the same destination already exists, return it
    for (const existing of this.jobs.values()) {
      if (existing.destPath === destPath) {
        if (ACTIVE_STATUSES.has(existing.status)) {
          return this.toPublicJob(existing);
        }
        if (RESUMABLE_STATUSES.has(existing.status)) {
          existing.url = url;
          existing.auth = {
            hfToken: hfToken || existing.auth?.hfToken || "",
            civitaiKey: civitaiKey || existing.auth?.civitaiKey || ""
          };
          return this.resume(existing.id, { hfToken, civitaiKey });
        }
      }
    }

    const existingBytes = fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;
    const id = crypto.randomUUID();
    const controller = new AbortController();
    const job = {
      id,
      url,
      filename: safeName,
      destPath,
      status: "starting",
      downloadedBytes: existingBytes,
      totalBytes: 0,
      percent: 0,
      speedMBs: 0,
      resumed: existingBytes > 0,
      error: null,
      startedAt: new Date().toISOString(),
      controller,
      auth: { hfToken, civitaiKey }
    };
    this.jobs.set(id, job);
    this.emitUpdate(job);

    this.runDownload(job, partPath, job.auth);
    return this.toPublicJob(job);
  }

  inferFilename(urlStr) {
    try {
      const u = new URL(urlStr);
      const base = path.basename(u.pathname);
      if (base && base.includes(".")) return decodeURIComponent(base);
    } catch {
      // ignore
    }
    return `model_${Date.now()}.safetensors`;
  }

  pause(id) {
    const job = this.jobs.get(id);
    if (!job || !ACTIVE_STATUSES.has(job.status)) return false;
    job.status = "paused";
    job.speedMBs = 0;
    job.error = null;
    if (job.controller) {
      job.controller.abort();
    }
    this.emitUpdate(job);
    return true;
  }

  resume(id, { hfToken = "", civitaiKey = "" } = {}) {
    const job = this.jobs.get(id);
    if (!job) return null;
    if (ACTIVE_STATUSES.has(job.status)) {
      return this.toPublicJob(job);
    }
    if (!RESUMABLE_STATUSES.has(job.status)) {
      return null;
    }

    const partPath = `${job.destPath}.part`;
    const existingBytes = fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;
    job.auth = {
      hfToken: hfToken || job.auth?.hfToken || "",
      civitaiKey: civitaiKey || job.auth?.civitaiKey || ""
    };
    job.controller = new AbortController();
    job.status = "starting";
    job.error = null;
    job.speedMBs = 0;
    job.downloadedBytes = existingBytes;
    job.resumed = existingBytes > 0;
    if (job.totalBytes > 0) {
      job.percent = Math.min(99, Math.round((existingBytes / job.totalBytes) * 100));
    }
    this.emitUpdate(job);

    this.runDownload(job, partPath, job.auth);
    return this.toPublicJob(job);
  }

  cancel(id) {
    const job = this.jobs.get(id);
    if (!job) return false;
    const wasActive = ACTIVE_STATUSES.has(job.status);
    job.status = "cancelled";
    job.speedMBs = 0;
    if (wasActive && job.controller) {
      job.controller.abort();
    } else {
      const partPath = `${job.destPath}.part`;
      if (fs.existsSync(partPath)) {
        try {
          fs.unlinkSync(partPath);
        } catch {}
      }
    }
    this.emitUpdate(job);
    return true;
  }

  emitUpdate(job) {
    this.persistJobs();
    this.emit("progress", this.toPublicJob(job));
  }

  checkFreeSpace(dirPath, requiredBytes) {
    if (!requiredBytes || requiredBytes <= 0) return;
    try {
      const stat = fs.statfsSync(dirPath);
      const freeBytes = Number(stat.bavail) * Number(stat.bsize);
      // Leave at least 512 MB safety buffer
      const neededWithBuffer = requiredBytes + 512 * 1024 * 1024;
      if (freeBytes < neededWithBuffer) {
        const freeGB = (freeBytes / 1073741824).toFixed(2);
        const reqGB = (requiredBytes / 1073741824).toFixed(2);
        throw new Error(
          `Not enough disk space in ${path.parse(dirPath).root} (${freeGB} GB free, need ${reqGB} GB). Free space or set Extra Models Folder to D:\\ComfyUI_Models in Dashboard.`
        );
      }
    } catch (err) {
      if (err.message?.startsWith("Not enough disk space")) throw err;
    }
  }

  parseContentRangeTotal(contentRange) {
    if (!contentRange) return 0;
    const match = contentRange.match(/\/(\d+)\s*$/);
    return match ? Number(match[1]) : 0;
  }

  async runDownload(job, partPath, { hfToken, civitaiKey }) {
    let fileStream = null;
    let streamError = null;
    const currentController = job.controller;
    try {
      fs.mkdirSync(path.dirname(partPath), { recursive: true });
      let existingBytes = fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;

      let fetchUrl = job.url;
      const baseHeaders = {
        "User-Agent": "AMD-ComfyUI-Studio/1.0"
      };
      if (hfToken && fetchUrl.includes("huggingface.co")) {
        baseHeaders.Authorization = `Bearer ${hfToken.trim()}`;
      }
      if (civitaiKey && fetchUrl.includes("civitai.com")) {
        const sep = fetchUrl.includes("?") ? "&" : "?";
        if (!fetchUrl.includes("token=")) {
          fetchUrl = `${fetchUrl}${sep}token=${encodeURIComponent(civitaiKey.trim())}`;
        }
      }

      const headers = { ...baseHeaders };
      if (existingBytes > 0) {
        headers.Range = `bytes=${existingBytes}-`;
      }

      let res = await fetch(fetchUrl, {
        headers,
        redirect: "follow",
        signal: currentController.signal
      });

      // Handle 416 Range Not Satisfiable (already complete or stale partial file)
      if (res.status === 416 && existingBytes > 0) {
        const remoteTotal = this.parseContentRangeTotal(res.headers.get("content-range"));
        if (remoteTotal > 0 && existingBytes === remoteTotal) {
          if (fs.existsSync(job.destPath)) fs.unlinkSync(job.destPath);
          fs.renameSync(partPath, job.destPath);
          job.downloadedBytes = remoteTotal;
          job.totalBytes = remoteTotal;
          job.percent = 100;
          job.status = "completed";
          job.speedMBs = 0;
          this.emitUpdate(job);
          return;
        }
        // Local partial file is larger/mismatched — restart cleanly from byte 0
        try {
          fs.unlinkSync(partPath);
        } catch {}
        existingBytes = 0;
        res = await fetch(fetchUrl, {
          headers: baseHeaders,
          redirect: "follow",
          signal: currentController.signal
        });
      }

      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }

      const disp = res.headers.get("content-disposition") || "";
      const match = disp.match(/filename="?([^"]+)"?/i);
      if (match && match[1] && job.filename.startsWith("model_")) {
        const clean = match[1].replace(/[<>:"/\\|?*]/g, "_");
        const nextDest = path.join(path.dirname(job.destPath), clean);
        const nextPart = `${nextDest}.part`;
        if (nextPart !== partPath && fs.existsSync(partPath) && !fs.existsSync(nextPart)) {
          fs.renameSync(partPath, nextPart);
        }
        job.filename = clean;
        job.destPath = nextDest;
        partPath = nextPart;
        existingBytes = fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;
      }

      const isPartial = res.status === 206 && existingBytes > 0;
      const contentLength = Number(res.headers.get("content-length") || 0);
      if (isPartial) {
        const rangeTotal = this.parseContentRangeTotal(res.headers.get("content-range"));
        job.totalBytes = rangeTotal || (contentLength ? existingBytes + contentLength : job.totalBytes);
        job.downloadedBytes = existingBytes;
        job.resumed = true;
      } else {
        // Server returned 200 OK (no Range support or fresh download)
        existingBytes = 0;
        job.downloadedBytes = 0;
        job.totalBytes = contentLength;
        job.resumed = false;
      }

      const remainingBytes = job.totalBytes > 0 ? Math.max(0, job.totalBytes - existingBytes) : 0;
      this.checkFreeSpace(path.dirname(partPath), remainingBytes);

      job.percent = job.totalBytes > 0 ? Math.min(99, Math.round((job.downloadedBytes / job.totalBytes) * 100)) : 0;
      job.status = "downloading";
      this.emitUpdate(job);

      fileStream = fs.createWriteStream(partPath, { flags: isPartial ? "a" : "w" });
      fileStream.on("error", (err) => {
        streamError = err;
        currentController.abort();
      });

      const reader = res.body.getReader();
      let lastTick = Date.now();
      let bytesSinceTick = 0;

      while (true) {
        if (streamError) throw streamError;
        const { done, value } = await reader.read();
        if (done) break;
        if (streamError) throw streamError;

        const ok = fileStream.write(Buffer.from(value));
        if (!ok) {
          await once(fileStream, "drain");
        }

        job.downloadedBytes += value.byteLength;
        bytesSinceTick += value.byteLength;

        const now = Date.now();
        if (now - lastTick >= 400) {
          const secs = (now - lastTick) / 1000;
          job.speedMBs = Number(((bytesSinceTick / 1048576) / secs).toFixed(2));
          job.percent = job.totalBytes > 0 ? Math.min(99, Math.round((job.downloadedBytes / job.totalBytes) * 100)) : 0;
          lastTick = now;
          bytesSinceTick = 0;
          this.emitUpdate(job);
        }
      }

      if (streamError) throw streamError;

      await new Promise((resolve, reject) => {
        fileStream.once("error", reject);
        fileStream.end(() => resolve());
      });

      if (fs.existsSync(job.destPath)) fs.unlinkSync(job.destPath);
      fs.renameSync(partPath, job.destPath);

      job.percent = 100;
      job.status = "completed";
      job.speedMBs = 0;
      this.emitUpdate(job);
    } catch (err) {
      const actualErr = streamError || err;
      if (fileStream) {
        try {
          if (job.status === "paused") {
            await new Promise((resolve) => fileStream.end(() => resolve()));
          } else {
            fileStream.destroy();
          }
        } catch {}
      }

      // Only delete the .part file when explicitly cancelled; preserve it on pause or error so it can be resumed!
      if (job.status === "cancelled") {
        await new Promise((r) => setTimeout(r, 150));
        if (fs.existsSync(partPath)) {
          try {
            fs.unlinkSync(partPath);
          } catch {}
        }
      } else if (job.status !== "paused") {
        job.status = "error";
        job.speedMBs = 0;
        job.error =
          actualErr?.code === "ENOSPC"
            ? "Disk full (ENOSPC)! Free space or set Extra Models Folder to D:\\ComfyUI_Models in Dashboard."
            : actualErr?.message || String(actualErr);
      }

      if (fs.existsSync(partPath) && job.status !== "cancelled") {
        try {
          job.downloadedBytes = fs.statSync(partPath).size;
          if (job.totalBytes > 0) {
            job.percent = Math.min(99, Math.round((job.downloadedBytes / job.totalBytes) * 100));
          }
        } catch {}
      }

      this.emitUpdate(job);
    }
  }
}
