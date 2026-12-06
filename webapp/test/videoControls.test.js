import test from "node:test";
import assert from "node:assert/strict";

import {
  getVideoFrameRule,
  snapFramesForEngine,
  durationToFrames,
  framesToDuration,
  formatVideoDurationSummary,
  canResumeVideoJob,
  canStopGeneration
} from "../public/videoControls.js";

test("snapFramesForEngine respects engine frame rules and bounds", () => {
  assert.equal(getVideoFrameRule("wan21").step, 4);
  assert.equal(getVideoFrameRule("ltxv").step, 8);
  assert.equal(getVideoFrameRule("svd").step, 1);

  // Wan 2.1/2.2: 4n + 1
  assert.equal(snapFramesForEngine(33, "wan21"), 33);
  assert.equal(snapFramesForEngine(80, "wan21"), 81);
  assert.equal(snapFramesForEngine(5, "wan21"), 9);
  assert.equal(snapFramesForEngine(999, "wan21"), 241);

  // LTX-Video: 8n + 1
  assert.equal(snapFramesForEngine(25, "ltxv"), 25);
  assert.equal(snapFramesForEngine(40, "ltxv"), 41);
  assert.equal(snapFramesForEngine(3, "ltxv"), 9);

  // SVD: any integer 6..60
  assert.equal(snapFramesForEngine(14, "svd"), 14);
  assert.equal(snapFramesForEngine(25.4, "svd"), 25);
  assert.equal(snapFramesForEngine(100, "svd"), 60);
});

test("durationToFrames and framesToDuration convert between seconds and frames", () => {
  assert.equal(durationToFrames(5, 16, "wan21"), 81);
  assert.equal(durationToFrames(3, 16, "wan21"), 49);
  assert.equal(durationToFrames(2, 16, "ltxv"), 33);
  assert.equal(durationToFrames(2, 7, "svd"), 14);

  assert.equal(framesToDuration(33, 16), 2.06);
  assert.equal(framesToDuration(81, 16), 5.06);
  assert.equal(
    formatVideoDurationSummary(81, 16, "wan21"),
    "~5.06s (81 frames @ 16 fps · Wan 4n+1)"
  );
});

test("canResumeVideoJob allows resume only when a job exists and is not actively running", () => {
  const job = { engine: "wan21", model: "wan2.1_t2v_1.3B_fp16.safetensors", frames: 33, fps: 16, seed: 123 };

  assert.equal(canResumeVideoJob(null, null), false);
  assert.equal(canResumeVideoJob({}, null), false);
  assert.equal(canResumeVideoJob(job, null), true);
  assert.equal(canResumeVideoJob(job, { phase: "queued" }), false);
  assert.equal(canResumeVideoJob(job, { phase: "sampling" }), false);
  assert.equal(canResumeVideoJob(job, { phase: "decoding" }), false);
  assert.equal(canResumeVideoJob(job, { phase: "interrupted" }), true);
  assert.equal(canResumeVideoJob(job, { phase: "error" }), true);
  assert.equal(canResumeVideoJob(job, { phase: "completed" }), true);
});

test("canStopGeneration allows stopping only while a job is actively running", () => {
  assert.equal(canStopGeneration(null), false);
  assert.equal(canStopGeneration(undefined), false);
  assert.equal(canStopGeneration({}), false);
  assert.equal(canStopGeneration({ phase: "queued" }), true);
  assert.equal(canStopGeneration({ phase: "running" }), true);
  assert.equal(canStopGeneration({ phase: "sampling" }), true);
  assert.equal(canStopGeneration({ phase: "decoding" }), true);
  assert.equal(canStopGeneration({ phase: "saving" }), true);
  assert.equal(canStopGeneration({ phase: "completed" }), false);
  assert.equal(canStopGeneration({ phase: "error" }), false);
  assert.equal(canStopGeneration({ phase: "interrupted" }), false);
});
