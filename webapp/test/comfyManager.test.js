import test from "node:test";
import assert from "node:assert/strict";

import { ComfyManager } from "../lib/comfyManager.js";

function createManager(gpuBackend) {
  const manager = new ComfyManager({
    comfyDir: "C:\\not-used",
    configPath: "C:\\not-used\\config.json"
  });
  manager.config.gpuBackend = gpuBackend;
  return manager;
}

test("explicit CUDA config isolates the NVIDIA launch environment", () => {
  const manager = createManager("cuda");
  const env = manager.buildLaunchEnv({
    CUDA_VISIBLE_DEVICES: "9",
    HIP_VISIBLE_DEVICES: "2",
    EXISTING: "kept"
  });

  assert.equal(manager.resolveGpuBackend(), "cuda");
  assert.equal(env.CUDA_VISIBLE_DEVICES, "0");
  assert.equal(env.HIP_VISIBLE_DEVICES, undefined);
  assert.equal(env.EXISTING, "kept");
  assert.equal(env.PYTHONUNBUFFERED, "1");
});

test("explicit ROCm config isolates the AMD launch environment", () => {
  const manager = createManager("rocm");
  const env = manager.buildLaunchEnv({
    CUDA_VISIBLE_DEVICES: "9",
    HIP_VISIBLE_DEVICES: "2"
  });

  assert.equal(manager.resolveGpuBackend(), "rocm");
  assert.equal(env.HIP_VISIBLE_DEVICES, "0");
  assert.equal(env.CUDA_VISIBLE_DEVICES, undefined);
});

test("default config includes Auto GPU backend", () => {
  const manager = createManager("auto");
  assert.equal(manager.defaultConfig().gpuBackend, "auto");
  assert.ok(["cuda", "rocm"].includes(manager.resolveGpuBackend()));
});

test("backend-independent ComfyUI flags remain intact", () => {
  const manager = createManager("cuda");
  manager.config = {
    ...manager.config,
    host: "0.0.0.0",
    port: 8189,
    vramMode: "lowvram",
    pytorchCrossAttention: true,
    fp16Vae: true,
    extraArgs: "--disable-auto-launch --cpu-vae"
  };

  assert.deepEqual(manager.buildArgs(), [
    "main.py",
    "--listen",
    "0.0.0.0",
    "--port",
    "8189",
    "--lowvram",
    "--use-pytorch-cross-attention",
    "--fp16-vae",
    "--disable-auto-launch",
    "--cpu-vae"
  ]);
});
