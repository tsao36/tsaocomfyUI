import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { ModelDownloader } from "../lib/downloader.js";

function waitForStatus(downloader, jobId, targetStatuses, timeoutMs = 5000) {
  const allowed = new Set(Array.isArray(targetStatuses) ? targetStatuses : [targetStatuses]);
  return new Promise((resolve, reject) => {
    const existing = downloader.listJobs().find((j) => j.id === jobId);
    if (existing && allowed.has(existing.status)) return resolve(existing);

    const timer = setTimeout(() => {
      downloader.off("progress", onProgress);
      reject(new Error(`Timed out waiting for status ${[...allowed].join("|")}`));
    }, timeoutMs);

    function onProgress(job) {
      if (job.id === jobId && allowed.has(job.status)) {
        clearTimeout(timer);
        downloader.off("progress", onProgress);
        resolve(job);
      }
    }
    downloader.on("progress", onProgress);
  });
}

test("resumes an existing .part file using HTTP 206 Range requests", async () => {
  const payload = Buffer.from("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz".repeat(200));
  const receivedRanges = [];

  const server = http.createServer((req, res) => {
    const range = req.headers.range;
    receivedRanges.push(range || null);
    if (range) {
      const m = range.match(/bytes=(\d+)-/);
      const start = Number(m[1]);
      const slice = payload.subarray(start);
      res.writeHead(206, {
        "Content-Length": String(slice.length),
        "Content-Range": `bytes ${start}-${payload.length - 1}/${payload.length}`
      });
      res.end(slice);
      return;
    }
    res.writeHead(200, { "Content-Length": String(payload.length) });
    res.end(payload);
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dl-resume-"));
  try {
    const { port } = server.address();
    const partPath = path.join(tmpDir, "test_model.safetensors.part");
    const firstHalf = payload.subarray(0, 4096);
    fs.writeFileSync(partPath, firstHalf);

    const downloader = new ModelDownloader();
    const job = downloader.startDownload({
      url: `http://127.0.0.1:${port}/test_model.safetensors`,
      targetDir: tmpDir,
      filename: "test_model.safetensors"
    });

    const done = await waitForStatus(downloader, job.id, "completed");
    assert.equal(receivedRanges[0], "bytes=4096-");
    assert.equal(done.downloadedBytes, payload.length);
    assert.equal(done.totalBytes, payload.length);
    assert.equal(done.percent, 100);
    assert.equal(fs.existsSync(partPath), false);
    assert.deepEqual(fs.readFileSync(path.join(tmpDir, "test_model.safetensors")), payload);
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("preserves .part on network error and completes cleanly on resume", async () => {
  const payload = Buffer.alloc(64 * 1024, 0x42);
  let requestCount = 0;

  const server = http.createServer((req, res) => {
    requestCount += 1;
    if (requestCount === 1) {
      res.writeHead(200, { "Content-Length": String(payload.length) });
      res.write(payload.subarray(0, 16 * 1024));
      // Simulate mid-stream connection drop
      setTimeout(() => req.socket.destroy(), 20);
      return;
    }
    const m = (req.headers.range || "").match(/bytes=(\d+)-/);
    const start = m ? Number(m[1]) : 0;
    const slice = payload.subarray(start);
    res.writeHead(206, {
      "Content-Length": String(slice.length),
      "Content-Range": `bytes ${start}-${payload.length - 1}/${payload.length}`
    });
    res.end(slice);
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dl-err-"));
  try {
    const { port } = server.address();
    const stateFile = path.join(tmpDir, "downloads.json");
    const downloader = new ModelDownloader({ stateFile });
    const job = downloader.startDownload({
      url: `http://127.0.0.1:${port}/video.safetensors`,
      targetDir: tmpDir,
      filename: "video.safetensors"
    });

    const failed = await waitForStatus(downloader, job.id, "error");
    assert.equal(failed.canResume, true);
    const partPath = path.join(tmpDir, "video.safetensors.part");
    assert.equal(fs.existsSync(partPath), true);
    assert.ok(fs.statSync(partPath).size > 0);

    // Simulate app restart by creating a new ModelDownloader loading persisted state
    const restarted = new ModelDownloader({ stateFile });
    const restoredJobs = restarted.listJobs();
    assert.equal(restoredJobs.length, 1);
    assert.equal(restoredJobs[0].canResume, true);

    const resumed = restarted.resume(restoredJobs[0].id);
    assert.ok(resumed);
    const done = await waitForStatus(restarted, restoredJobs[0].id, "completed");
    assert.equal(done.percent, 100);
    assert.deepEqual(fs.readFileSync(path.join(tmpDir, "video.safetensors")), payload);
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("falls back to full download when server ignores Range header (200 OK)", async () => {
  const payload = Buffer.from("full-response-body-without-range-support".repeat(100));

  const server = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Length": String(payload.length) });
    res.end(payload);
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dl-norange-"));
  try {
    const { port } = server.address();
    fs.writeFileSync(path.join(tmpDir, "fallback.safetensors.part"), Buffer.from("stale-prefix"));

    const downloader = new ModelDownloader();
    const job = downloader.startDownload({
      url: `http://127.0.0.1:${port}/fallback.safetensors`,
      targetDir: tmpDir,
      filename: "fallback.safetensors"
    });

    const done = await waitForStatus(downloader, job.id, "completed");
    assert.equal(done.resumed, false);
    assert.deepEqual(fs.readFileSync(path.join(tmpDir, "fallback.safetensors")), payload);
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("cancel removes preserved .part file from a paused job", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dl-cancel-"));
  try {
    const stateFile = path.join(tmpDir, "downloads.json");
    const destPath = path.join(tmpDir, "paused.safetensors");
    const partPath = `${destPath}.part`;
    fs.writeFileSync(partPath, Buffer.alloc(1024, 1));
    fs.writeFileSync(
      stateFile,
      JSON.stringify([
        {
          id: "job-1",
          url: "http://127.0.0.1:9999/paused.safetensors",
          filename: "paused.safetensors",
          destPath,
          status: "paused",
          downloadedBytes: 1024,
          totalBytes: 4096,
          percent: 25
        }
      ])
    );

    const downloader = new ModelDownloader({ stateFile });
    assert.equal(downloader.listJobs().length, 1);
    assert.equal(downloader.cancel("job-1"), true);
    assert.equal(fs.existsSync(partPath), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
