import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import EventEmitter, { once } from "node:events";

export class ModelDownloader extends EventEmitter {
  constructor() {
    super();
    this.jobs = new Map();
  }

  listJobs() {
    return Array.from(this.jobs.values()).map(({ controller, ...rest }) => rest);
  }

  startDownload({ url, targetDir, filename, hfToken = "", civitaiKey = "" }) {
    const id = crypto.randomUUID();
    const safeName = (filename || this.inferFilename(url)).replace(/[<>:"/\\|?*]/g, "_");
    fs.mkdirSync(targetDir, { recursive: true });
    const destPath = path.join(targetDir, safeName);
    const partPath = `${destPath}.part`;

    const controller = new AbortController();
    const job = {
      id,
      url,
      filename: safeName,
      destPath,
      status: "starting",
      downloadedBytes: 0,
      totalBytes: 0,
      percent: 0,
      speedMBs: 0,
      error: null,
      startedAt: new Date().toISOString(),
      controller
    };
    this.jobs.set(id, job);
    this.emitUpdate(job);

    this.runDownload(job, partPath, { hfToken, civitaiKey });
    const { controller: _c, ...publicJob } = job;
    return publicJob;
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

  cancel(id) {
    const job = this.jobs.get(id);
    if (!job) return false;
    job.controller.abort();
    job.status = "cancelled";
    this.emitUpdate(job);
    return true;
  }

  emitUpdate(job) {
    const { controller, ...publicJob } = job;
    this.emit("progress", publicJob);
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

  async runDownload(job, partPath, { hfToken, civitaiKey }) {
    let fileStream = null;
    let streamError = null;
    try {
      let fetchUrl = job.url;
      const headers = {
        "User-Agent": "AMD-ComfyUI-Studio/1.0"
      };
      if (hfToken && fetchUrl.includes("huggingface.co")) {
        headers.Authorization = `Bearer ${hfToken.trim()}`;
      }
      if (civitaiKey && fetchUrl.includes("civitai.com")) {
        const sep = fetchUrl.includes("?") ? "&" : "?";
        if (!fetchUrl.includes("token=")) {
          fetchUrl = `${fetchUrl}${sep}token=${encodeURIComponent(civitaiKey.trim())}`;
        }
      }

      const res = await fetch(fetchUrl, {
        headers,
        redirect: "follow",
        signal: job.controller.signal
      });

      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }

      const disp = res.headers.get("content-disposition") || "";
      const match = disp.match(/filename="?([^"]+)"?/i);
      if (match && match[1] && job.filename.startsWith("model_")) {
        const clean = match[1].replace(/[<>:"/\\|?*]/g, "_");
        job.filename = clean;
        job.destPath = path.join(path.dirname(job.destPath), clean);
        partPath = `${job.destPath}.part`;
      }

      job.totalBytes = Number(res.headers.get("content-length") || 0);
      this.checkFreeSpace(path.dirname(partPath), job.totalBytes);

      job.status = "downloading";
      this.emitUpdate(job);

      fileStream = fs.createWriteStream(partPath);
      fileStream.on("error", (err) => {
        streamError = err;
        job.controller.abort();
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
          fileStream.destroy();
        } catch {}
      }
      // Give Windows a brief moment to release the file handle before unlinking
      await new Promise((r) => setTimeout(r, 150));
      if (fs.existsSync(partPath)) {
        try {
          fs.unlinkSync(partPath);
        } catch {}
      }
      if (job.status !== "cancelled") {
        job.status = "error";
        job.error =
          actualErr?.code === "ENOSPC"
            ? "Disk full (ENOSPC)! Free space or set Extra Models Folder to D:\\ComfyUI_Models in Dashboard."
            : actualErr?.message || String(actualErr);
      }
      this.emitUpdate(job);
    }
  }
}
