import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { classifyCheckpoint, scanLocalModels } from "../lib/systemInfo.js";

test("classifyCheckpoint separates image and video checkpoints", () => {
  assert.equal(classifyCheckpoint("DreamShaper_8_pruned.safetensors"), "image");
  assert.equal(classifyCheckpoint("realisticVisionV60B1_v51VAE.safetensors"), "image");
  assert.equal(classifyCheckpoint("svd_xt_1_1.safetensors"), "svd");
  assert.equal(classifyCheckpoint("ltx-video-2b-v0.9.5.safetensors"), "ltxv");
  assert.equal(classifyCheckpoint("wan2.1_t2v_1.3B_fp16.safetensors"), "wan21");
});

test("scanLocalModels annotates checkpoint compatibility", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "studio-models-"));
  const checkpoints = path.join(root, "checkpoints");
  fs.mkdirSync(checkpoints, { recursive: true });
  fs.writeFileSync(path.join(checkpoints, "DreamShaper.safetensors"), "image");
  fs.writeFileSync(path.join(checkpoints, "svd_xt_1_1.safetensors"), "video");
  fs.writeFileSync(path.join(checkpoints, "ignored.safetensors.part"), "partial");

  try {
    const models = scanLocalModels([root]).checkpoints;
    assert.deepEqual(
      models.map(({ name, compatibility }) => ({ name, compatibility })).sort((a, b) => a.name.localeCompare(b.name)),
      [
        { name: "DreamShaper.safetensors", compatibility: "image" },
        { name: "svd_xt_1_1.safetensors", compatibility: "svd" }
      ]
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
