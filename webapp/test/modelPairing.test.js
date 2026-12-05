import test from "node:test";
import assert from "node:assert/strict";

import {
  classifyImageCheckpoint,
  classifyLora,
  classifyTextEncoder,
  classifyVae,
  classifyVideoModel,
  describeVideoModel,
  filterImageLoras,
  filterImageVaes,
  filterVideoLoras,
  filterVideoVaes,
  isImageLoraCompatibleWithCheckpoint,
  isVideoLoraCompatibleWithModel,
  resolveImageSelection,
  resolveVideoSelection,
  validateImagePairing,
  validateVideoPairing
} from "../public/modelPairing.js";

test("classifies VAEs, video models, text encoders, LoRAs, and image checkpoints", () => {
  assert.equal(classifyVae("sdxl_vae_fp16_fix.safetensors"), "sdxl");
  assert.equal(classifyVae("wan_2.1_vae.safetensors"), "wan21");
  assert.equal(classifyVae("wan2.2_vae.safetensors"), "wan22");

  assert.equal(classifyVideoModel("wan2.1_t2v_1.3B_fp16.safetensors", "wan21"), "wan21");
  assert.equal(classifyVideoModel("Wan2.2-S2V-14B-Q4_K_M.gguf", "wan21"), "wan21");
  assert.equal(classifyVideoModel("wan22RemixT2VI2V_i2vHighnoiseV08_Q4_K_M.gguf", "wan21"), "wan21");
  assert.equal(classifyVideoModel("wan2.2_ti2v_5B_fp16.safetensors", "wan21"), "wan22_5b");

  assert.deepEqual(describeVideoModel("wan22RemixT2VI2V_i2vHighnoiseV08_Q4_K_M.gguf", "wan21"), {
    family: "wan21",
    version: "wan22",
    size: "14b",
    stage: "high",
    requiredVae: "wan21",
    requiredClip: "wan"
  });

  assert.equal(classifyTextEncoder("umt5_xxl_fp8_e4m3fn_scaled.safetensors"), "wan");
  assert.equal(classifyTextEncoder("t5xxl_fp8_e4m3fn_scaled.safetensors"), "ltxv");

  assert.equal(classifyImageCheckpoint("Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors"), "sdxl");
  assert.equal(classifyImageCheckpoint("RealVisXL_V5.0_fp16.safetensors"), "sdxl");
  assert.equal(classifyImageCheckpoint("sd_xl_base_1.0.safetensors"), "sdxl");
  assert.equal(classifyImageCheckpoint("DreamShaper_8_pruned.safetensors"), "sd15");

  assert.deepEqual(classifyLora("nsfw_lora_wan_14b_e15.safetensors"), {
    domain: "video",
    arch: "wan21",
    version: "wan21",
    size: "14b",
    stage: "any"
  });
  assert.deepEqual(classifyLora("NSFW-22-H-e8.safetensors"), {
    domain: "video",
    arch: "wan22",
    version: "wan22",
    size: "14b",
    stage: "high"
  });
  assert.equal(classifyLora("detail_tweaker_xl.safetensors").arch, "sdxl");
  assert.equal(classifyLora("add_detail_sd15.safetensors").arch, "sd15");
});

test("filters image and video VAEs and LoRAs into their respective domains", () => {
  const vaes = [
    { name: "sdxl_vae_fp16_fix.safetensors" },
    { name: "wan_2.1_vae.safetensors" },
    { name: "wan2.2_vae.safetensors" }
  ];
  const loras = [
    { name: "nsfw_lora_wan_14b_e15.safetensors" },
    { name: "NSFW-22-H-e8.safetensors" },
    { name: "detail_tweaker_xl.safetensors" }
  ];

  assert.deepEqual(
    filterVideoVaes(vaes, "wan21").map((v) => v.name),
    ["wan_2.1_vae.safetensors", "wan2.2_vae.safetensors"]
  );
  assert.deepEqual(
    filterImageVaes(vaes).map((v) => v.name),
    ["sdxl_vae_fp16_fix.safetensors"]
  );
  assert.deepEqual(
    filterVideoLoras(loras, "wan21").map((l) => l.name),
    ["nsfw_lora_wan_14b_e15.safetensors", "NSFW-22-H-e8.safetensors"]
  );
  assert.deepEqual(
    filterImageLoras(loras).map((l) => l.name),
    ["detail_tweaker_xl.safetensors"]
  );
});

test("resolveVideoSelection replaces incompatible SDXL VAE with Wan 2.1 VAE", () => {
  const result = resolveVideoSelection({
    engine: "wan21",
    model: "wan2.1_t2v_1.3B_fp16.safetensors",
    vae: "sdxl_vae_fp16_fix.safetensors",
    textEncoder: "t5xxl_fp8_e4m3fn_scaled.safetensors",
    changedField: "init",
    models: [{ name: "wan2.1_t2v_1.3B_fp16.safetensors" }],
    vaes: [
      { name: "sdxl_vae_fp16_fix.safetensors" },
      { name: "wan_2.1_vae.safetensors" }
    ],
    clips: [
      { name: "t5xxl_fp8_e4m3fn_scaled.safetensors" },
      { name: "umt5_xxl_fp8_e4m3fn_scaled.safetensors" }
    ]
  });

  assert.equal(result.model, "wan2.1_t2v_1.3B_fp16.safetensors");
  assert.equal(result.vae, "wan_2.1_vae.safetensors");
  assert.equal(result.textEncoder, "umt5_xxl_fp8_e4m3fn_scaled.safetensors");
});

test("resolveVideoSelection switches Wan models, VAEs, and LoRAs bidirectionally", () => {
  const models = [
    { name: "wan2.1_t2v_1.3B_fp16.safetensors" },
    { name: "wan2.1_t2v_14B_fp8_e4m3fn.safetensors" },
    { name: "wan2.2_ti2v_5B_fp16.safetensors" },
    { name: "wan22RemixT2VI2V_i2vHighnoiseV08_Q4_K_M.gguf" }
  ];
  const vaes = [
    { name: "wan_2.1_vae.safetensors" },
    { name: "wan2.2_vae.safetensors" }
  ];
  const clips = [{ name: "umt5_xxl_fp8_e4m3fn_scaled.safetensors" }];
  const loras = [
    { name: "nsfw_lora_wan_14b_e15.safetensors" },
    { name: "NSFW-22-H-e8.safetensors" }
  ];

  // Selecting Wan 2.2 5B model switches VAE to wan2.2_vae
  const fromModel = resolveVideoSelection({
    engine: "wan21",
    model: "wan2.2_ti2v_5B_fp16.safetensors",
    vae: "wan_2.1_vae.safetensors",
    textEncoder: "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
    lora: "NSFW-22-H-e8.safetensors",
    changedField: "model",
    models,
    vaes,
    clips,
    loras
  });
  assert.equal(fromModel.vae, "wan2.2_vae.safetensors");
  assert.equal(fromModel.lora, "");

  // Selecting wan_2.1_vae switches model back to Wan 2.1
  const fromVae = resolveVideoSelection({
    engine: "wan21",
    model: "wan2.2_ti2v_5B_fp16.safetensors",
    vae: "wan_2.1_vae.safetensors",
    textEncoder: "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
    changedField: "vae",
    models,
    vaes,
    clips,
    loras
  });
  assert.equal(fromVae.model, "wan2.1_t2v_1.3B_fp16.safetensors");

  // Selecting Wan 2.2 High-Noise LoRA while on Wan 2.2 5B switches model to Wan 2.2 High-Noise 14B AND cascades VAE to wan_2.1_vae
  const fromWan22Lora = resolveVideoSelection({
    engine: "wan21",
    model: "wan2.2_ti2v_5B_fp16.safetensors",
    vae: "wan2.2_vae.safetensors",
    textEncoder: "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
    lora: "NSFW-22-H-e8.safetensors",
    changedField: "lora",
    models,
    vaes,
    clips,
    loras
  });
  assert.equal(fromWan22Lora.model, "wan22RemixT2VI2V_i2vHighnoiseV08_Q4_K_M.gguf");
  assert.equal(fromWan22Lora.vae, "wan_2.1_vae.safetensors");
  assert.equal(fromWan22Lora.lora, "NSFW-22-H-e8.safetensors");

  // Selecting Wan 2.1 14B LoRA while on Wan 2.1 1.3B switches model to Wan 2.1 14B
  const fromWan21Lora = resolveVideoSelection({
    engine: "wan21",
    model: "wan2.1_t2v_1.3B_fp16.safetensors",
    vae: "wan_2.1_vae.safetensors",
    textEncoder: "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
    lora: "nsfw_lora_wan_14b_e15.safetensors",
    changedField: "lora",
    models,
    vaes,
    clips,
    loras
  });
  assert.equal(fromWan21Lora.model, "wan2.1_t2v_14B_fp8_e4m3fn.safetensors");
});

test("resolveImageSelection switches checkpoints, VAEs, and LoRAs bidirectionally", () => {
  const checkpoints = [
    { name: "DreamShaper_8_pruned.safetensors" },
    { name: "Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors" }
  ];
  const vaes = [
    { name: "sdxl_vae_fp16_fix.safetensors" },
    { name: "wan_2.1_vae.safetensors" }
  ];
  const loras = [
    { name: "detail_tweaker_xl.safetensors" },
    { name: "add_detail_sd15.safetensors" },
    { name: "nsfw_lora_wan_14b_e15.safetensors" }
  ];

  // Selecting SDXL VAE while SD 1.5 checkpoint + SD 1.5 LoRA are selected switches checkpoint to SDXL and clears incompatible SD 1.5 LoRA
  const fromVae = resolveImageSelection({
    checkpoint: "DreamShaper_8_pruned.safetensors",
    vae: "sdxl_vae_fp16_fix.safetensors",
    lora: "add_detail_sd15.safetensors",
    changedField: "vae",
    checkpoints,
    vaes,
    loras
  });
  assert.equal(fromVae.checkpoint, "Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors");
  assert.equal(fromVae.vae, "sdxl_vae_fp16_fix.safetensors");
  assert.equal(fromVae.lora, "");

  // Selecting SD 1.5 LoRA while SDXL checkpoint + SDXL VAE are selected switches checkpoint to SD 1.5 and resets VAE to Baked-in
  const fromLora = resolveImageSelection({
    checkpoint: "Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors",
    vae: "sdxl_vae_fp16_fix.safetensors",
    lora: "add_detail_sd15.safetensors",
    changedField: "lora",
    checkpoints,
    vaes,
    loras
  });
  assert.equal(fromLora.checkpoint, "DreamShaper_8_pruned.safetensors");
  assert.equal(fromLora.vae, "");
  assert.equal(fromLora.lora, "add_detail_sd15.safetensors");

  assert.equal(isImageLoraCompatibleWithCheckpoint("nsfw_lora_wan_14b_e15.safetensors", "Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors"), false);
  assert.equal(isVideoLoraCompatibleWithModel("nsfw_lora_wan_14b_e15.safetensors", "wan2.1_t2v_1.3B_fp16.safetensors", "wan21"), false);
});

test("server-side validators reject incompatible model, VAE, text encoder, and LoRA pairs", () => {
  assert.ok(validateVideoPairing({ engine: "wan21", model: "wan2.1_t2v_1.3B_fp16.safetensors", vae: "sdxl_vae_fp16_fix.safetensors" }));
  assert.ok(validateVideoPairing({ engine: "wan21", model: "wan2.2_ti2v_5B_fp16.safetensors", vae: "wan_2.1_vae.safetensors" }));
  assert.ok(validateVideoPairing({ engine: "wan21", model: "wan2.1_t2v_1.3B_fp16.safetensors", vae: "wan_2.1_vae.safetensors", textEncoder: "t5xxl_fp8_e4m3fn_scaled.safetensors" }));
  assert.ok(validateVideoPairing({ engine: "wan21", model: "wan2.1_t2v_1.3B_fp16.safetensors", vae: "wan_2.1_vae.safetensors", lora: "nsfw_lora_wan_14b_e15.safetensors" }));
  assert.ok(validateVideoPairing({ engine: "ltxv", model: "ltx-video-2b-v0.9.5.safetensors", textEncoder: "umt5_xxl_fp8_e4m3fn_scaled.safetensors" }));

  assert.equal(validateVideoPairing({ engine: "wan21", model: "wan2.1_t2v_1.3B_fp16.safetensors", vae: "wan_2.1_vae.safetensors", textEncoder: "umt5_xxl_fp8_e4m3fn_scaled.safetensors" }), null);
  assert.equal(validateVideoPairing({ engine: "wan21", model: "wan22RemixT2VI2V_i2vHighnoiseV08_Q4_K_M.gguf", vae: "wan_2.1_vae.safetensors", lora: "NSFW-22-H-e8.safetensors" }), null);

  assert.ok(validateImagePairing({ checkpoint: "Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors", vae: "wan_2.1_vae.safetensors" }));
  assert.ok(validateImagePairing({ checkpoint: "DreamShaper_8_pruned.safetensors", vae: "sdxl_vae_fp16_fix.safetensors" }));
  assert.ok(validateImagePairing({ checkpoint: "Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors", lora: "nsfw_lora_wan_14b_e15.safetensors" }));
  assert.ok(validateImagePairing({ checkpoint: "Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors", lora: "add_detail_sd15.safetensors" }));
  assert.equal(validateImagePairing({ checkpoint: "Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors", vae: "sdxl_vae_fp16_fix.safetensors", lora: "detail_tweaker_xl.safetensors" }), null);
  assert.equal(validateImagePairing({ checkpoint: "DreamShaper_8_pruned.safetensors", vae: "", lora: "" }), null);
});
