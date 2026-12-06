import test from "node:test";
import assert from "node:assert/strict";

import { buildImageWorkflow, buildVideoWorkflow } from "../lib/workflowBuilder.js";

test("buildImageWorkflow creates a complete txt2img graph", () => {
  const workflow = buildImageWorkflow({
    checkpoint: "DreamShaper.safetensors",
    prompt: "moonlit forest",
    negativePrompt: "blurry",
    width: "512",
    height: "768",
    steps: "12",
    cfg: "6.5",
    seed: "42",
    batchSize: "2"
  });

  assert.equal(workflow["1"].inputs.ckpt_name, "DreamShaper.safetensors");
  assert.equal(workflow["2"].inputs.text, "moonlit forest");
  assert.equal(workflow["3"].inputs.text, "blurry");
  assert.deepEqual(workflow["4"], {
    class_type: "EmptyLatentImage",
    inputs: { width: 512, height: 768, batch_size: 2 }
  });
  assert.deepEqual(workflow["5"].inputs, {
    seed: 42,
    steps: 12,
    cfg: 6.5,
    sampler_name: "dpmpp_2m",
    scheduler: "karras",
    denoise: 1,
    model: ["1", 0],
    positive: ["2", 0],
    negative: ["3", 0],
    latent_image: ["4", 0]
  });
  assert.equal(workflow["6"].class_type, "VAEDecodeTiled");
  assert.deepEqual(workflow["7"].inputs.images, ["6", 0]);
});

test("buildImageWorkflow rewires optional VAE and LoRA inputs", () => {
  const workflow = buildImageWorkflow({
    checkpoint: "base.safetensors",
    vae: "fixed.vae.safetensors",
    lora: "portrait.safetensors",
    loraStrength: "0.65"
  });

  assert.equal(workflow["8"].inputs.vae_name, "fixed.vae.safetensors");
  assert.deepEqual(workflow["6"].inputs.vae, ["8", 0]);
  assert.equal(workflow["9"].inputs.lora_name, "portrait.safetensors");
  assert.equal(workflow["9"].inputs.strength_model, 0.65);
  assert.equal(workflow["9"].inputs.strength_clip, 0.65);
  assert.deepEqual(workflow["2"].inputs.clip, ["9", 1]);
  assert.deepEqual(workflow["3"].inputs.clip, ["9", 1]);
  assert.deepEqual(workflow["5"].inputs.model, ["9", 0]);
});

test("buildImageWorkflow configures img2img scaling and tiled VAE encoding", () => {
  const workflow = buildImageWorkflow({
    checkpoint: "base.safetensors",
    mode: "img2img",
    inputImage: "input.png",
    width: "832",
    height: "1216",
    denoise: "0.42"
  });

  assert.deepEqual(workflow["10"], {
    class_type: "LoadImage",
    inputs: { image: "input.png" }
  });
  assert.deepEqual(workflow["11"], {
    class_type: "ImageScale",
    inputs: {
      image: ["10", 0],
      upscale_method: "lanczos",
      width: 832,
      height: 1216,
      crop: "center"
    }
  });
  assert.deepEqual(workflow["4"], {
    class_type: "VAEEncodeTiled",
    inputs: {
      pixels: ["11", 0],
      vae: ["1", 2],
      tile_size: 512,
      overlap: 64,
      temporal_size: 64,
      temporal_overlap: 8
    }
  });
  assert.equal(workflow["6"].class_type, "VAEDecodeTiled");
  assert.equal(workflow["5"].inputs.denoise, 0.42);
});

test("buildVideoWorkflow builds the SVD image-to-video graph", () => {
  const workflow = buildVideoWorkflow({
    engine: "svd",
    model: "svd_xt_1_1.safetensors",
    inputImage: "source.png",
    width: "512",
    height: "512",
    frames: "14",
    fps: "7",
    motionBucketId: "96",
    steps: "8",
    cfg: "2.5"
  });

  assert.equal(workflow["1"].class_type, "ImageOnlyCheckpointLoader");
  assert.deepEqual(workflow["2"].inputs, { image: "source.png" });
  assert.equal(workflow["3"].inputs.video_frames, 14);
  assert.equal(workflow["3"].inputs.motion_bucket_id, 96);
  assert.equal(workflow["3"].inputs.fps, 7);
  assert.equal(workflow["5"].inputs.steps, 8);
  assert.equal(workflow["5"].inputs.cfg, 2.5);
  assert.equal(workflow["7"].class_type, "SaveAnimatedWEBP");
});

test("buildVideoWorkflow builds the LTX text-to-video graph", () => {
  const workflow = buildVideoWorkflow({
    engine: "ltxv",
    model: "ltx.safetensors",
    textEncoder: "ltx.text.safetensors",
    prompt: "camera pans right",
    frames: "9",
    fps: "8"
  });

  assert.equal(workflow["2"].inputs.clip_name, "ltx.text.safetensors");
  assert.equal(workflow["2"].inputs.type, "ltxv");
  assert.equal(workflow["5"].class_type, "LTXVConditioning");
  assert.equal(workflow["6"].inputs.length, 9);
  assert.equal(workflow["5"].inputs.frame_rate, 8);
  assert.equal(workflow["9"].inputs.filename_prefix, "studio_vid_ltx");
});

test("buildVideoWorkflow defaults to the Wan graph", () => {
  const workflow = buildVideoWorkflow({
    engine: "unknown",
    model: "wan.unet.safetensors",
    textEncoder: "umt5.safetensors",
    vae: "wan.vae.safetensors",
    width: "640",
    height: "360",
    frames: "17"
  });

  assert.equal(workflow["1"].class_type, "UNETLoader");
  assert.equal(workflow["1"].inputs.unet_name, "wan.unet.safetensors");
  assert.equal(workflow["2"].inputs.type, "wan");
  assert.equal(workflow["3"].inputs.vae_name, "wan.vae.safetensors");
  assert.deepEqual(workflow["6"].inputs, {
    width: 640,
    height: 360,
    length: 17,
    batch_size: 1
  });
  assert.deepEqual(workflow["9"].inputs.vae, ["3", 0]);
  assert.equal(workflow["10"].inputs.filename_prefix, "studio_vid_wan");
});

test("buildVideoWorkflow wires optional Video LoRA into Wan graph", () => {
  const workflow = buildVideoWorkflow({
    engine: "wan21",
    model: "wan2.1_t2v_14B_fp8_e4m3fn.safetensors",
    textEncoder: "umt5.safetensors",
    vae: "wan_2.1_vae.safetensors",
    lora: "nsfw_lora_wan_14b_e15.safetensors",
    loraStrength: "0.75"
  });

  assert.deepEqual(workflow["11"], {
    class_type: "LoraLoaderModelOnly",
    inputs: {
      lora_name: "nsfw_lora_wan_14b_e15.safetensors",
      strength_model: 0.75,
      model: ["1", 0]
    }
  });
  assert.deepEqual(workflow["7"].inputs.model, ["11", 0]);
});

test("buildVideoWorkflow switches to GGUF loaders for .gguf Wan models", () => {
  const workflow = buildVideoWorkflow({
    engine: "wan21",
    model: "wan22RemixT2VI2V_i2vHighnoiseV08_Q4_K_M.gguf",
    textEncoder: "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
    vae: "wan_2.1_vae.safetensors"
  });

  assert.deepEqual(workflow["1"], {
    class_type: "UnetLoaderGGUF",
    inputs: {
      unet_name: "wan22RemixT2VI2V_i2vHighnoiseV08_Q4_K_M.gguf"
    }
  });
  assert.equal(workflow["2"].class_type, "CLIPLoader");

  const ggufClipWorkflow = buildVideoWorkflow({
    engine: "wan21",
    model: "wan22.gguf",
    textEncoder: "umt5-Q4_K_M.GGUF",
    vae: "wan_2.1_vae.safetensors"
  });
  assert.equal(ggufClipWorkflow["2"].class_type, "CLIPLoaderGGUF");
});
