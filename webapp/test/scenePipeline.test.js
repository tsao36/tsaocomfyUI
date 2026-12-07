import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { buildVideoWorkflow } from "../lib/workflowBuilder.js";
import { planSceneClips, formatScenePlanSummary } from "../public/videoControls.js";
import { buildFallbackSceneScript, normalizeSceneScript, OllamaClient } from "../lib/ollamaClient.js";
import { buildStitchArgs, extractLastFrame, stitchVideoClips } from "../lib/videoStitcher.js";
import { ScenePipelineManager } from "../lib/scenePipeline.js";

const execFileAsync = promisify(execFile);

test("planSceneClips computes engine-snapped clip counts and stitched duration", () => {
  const wanPlan = planSceneClips({ totalDuration: 10, clipDuration: 3, fps: 16, engine: "wan21" });
  assert.equal(wanPlan.framesPerClip, 49); // 4n+1 closest to 48
  assert.equal(wanPlan.clipCount, 3);
  assert.equal(wanPlan.totalStitchedFrames, 49 + 2 * 48);
  assert.match(formatScenePlanSummary(wanPlan, "wan21"), /3 continuous clips/);

  const ltxPlan = planSceneClips({ totalDuration: 12, clipDuration: 3, fps: 16, engine: "ltxv" });
  assert.equal((ltxPlan.framesPerClip - 1) % 8, 0);
  assert.ok(ltxPlan.clipCount >= 2);

  // 180 seconds at 3s/clip should plan ~59-60 clips (not capped at 12!)
  const longPlan = planSceneClips({ totalDuration: 180, clipDuration: 3, fps: 16, engine: "wan21" });
  assert.ok(longPlan.clipCount >= 58 && longPlan.clipCount <= 60, `Expected ~59 clips, got ${longPlan.clipCount}`);
  assert.ok(longPlan.actualTotalDuration >= 175 && longPlan.actualTotalDuration <= 185);
});

test("buildVideoWorkflow wires start-image conditioning for Wan, Wan 2.2 5B, and LTXV", () => {
  const wanI2v = buildVideoWorkflow({
    engine: "wan21",
    model: "wan22RemixT2VI2V_i2vHighnoiseV08_Q4_K_M.gguf",
    textEncoder: "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
    vae: "wan_2.1_vae.safetensors",
    inputImage: "clip1_last.png",
    filenamePrefix: "studio_scene_test_c02"
  });
  assert.equal(wanI2v["12"].class_type, "LoadImage");
  assert.equal(wanI2v["12"].inputs.image, "clip1_last.png");
  assert.equal(wanI2v["6"].class_type, "WanImageToVideo");
  assert.deepEqual(wanI2v["6"].inputs.start_image, ["12", 0]);
  assert.deepEqual(wanI2v["8"].inputs.positive, ["6", 0]);
  assert.deepEqual(wanI2v["8"].inputs.negative, ["6", 1]);
  assert.deepEqual(wanI2v["8"].inputs.latent_image, ["6", 2]);
  assert.equal(wanI2v["10"].inputs.filename_prefix, "studio_scene_test_c02");

  const wan5b = buildVideoWorkflow({
    engine: "wan21",
    model: "wan2.2_ti2v_5B_fp16.safetensors",
    textEncoder: "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
    vae: "wan2.2_vae.safetensors",
    inputImage: "clip1_last.png"
  });
  assert.equal(wan5b["6"].class_type, "Wan22ImageToVideoLatent");
  assert.deepEqual(wan5b["6"].inputs.start_image, ["12", 0]);
  assert.deepEqual(wan5b["8"].inputs.latent_image, ["6", 0]);

  const ltxI2v = buildVideoWorkflow({
    engine: "ltxv",
    model: "ltx-video-2b-v0.9.5.safetensors",
    textEncoder: "t5xxl_fp8_e4m3fn.safetensors",
    inputImage: "clip1_last.png",
    filenamePrefix: "studio_scene_ltx_c02"
  });
  assert.equal(ltxI2v["10"].class_type, "LoadImage");
  assert.equal(ltxI2v["6"].class_type, "LTXVImgToVideo");
  assert.deepEqual(ltxI2v["6"].inputs.image, ["10", 0]);
  assert.deepEqual(ltxI2v["7"].inputs.positive, ["6", 0]);
  assert.deepEqual(ltxI2v["7"].inputs.negative, ["6", 1]);
  assert.deepEqual(ltxI2v["7"].inputs.latent_image, ["6", 2]);
  assert.equal(ltxI2v["9"].inputs.filename_prefix, "studio_scene_ltx_c02");
});

test("normalizeSceneScript and fallback produce exact continuous clip counts", () => {
  const fb = buildFallbackSceneScript({ scene: "A boat sailing at sunset", clipCount: 4, clipDurationSec: 3 });
  assert.equal(fb.clips.length, 4);
  assert.equal(fb.clips[0].index, 1);
  assert.equal(fb.clips[3].index, 4);

  const normalized = normalizeSceneScript(
    {
      title: "Sunset Voyage",
      clips: [{ index: 1, title: "Launch", prompt: "Wide shot of boat leaving dock" }]
    },
    { scene: "A boat sailing at sunset", clipCount: 3, clipDurationSec: 3 }
  );
  assert.equal(normalized.title, "Sunset Voyage");
  assert.equal(normalized.clips.length, 3);
  assert.equal(normalized.clips[0].prompt, "Wide shot of boat leaving dock");
  assert.ok(normalized.clips[1].prompt.includes("A boat sailing at sunset"));
});

test("OllamaClient.generateSceneScript falls back cleanly when Ollama is offline", async () => {
  const client = new OllamaClient("http://127.0.0.1:1");
  const script = await client.generateSceneScript({
    scene: "A cat jumps onto a windowsill",
    clipCount: 60,
    clipDurationSec: 3,
    totalDurationSec: 180
  });
  assert.equal(script.source, "fallback");
  assert.equal(script.clips.length, 60);
  assert.equal(script.clips[59].index, 60);
});

test("buildStitchArgs trims duplicate bridge frame on clip 2..N", () => {
  const args = buildStitchArgs({
    clipPaths: ["c1.webp", "c2.webp", "c3.webp"],
    outputPath: "final.mp4",
    fps: 16,
    dropDuplicateBridgeFrames: true
  });
  const filterIdx = args.indexOf("-filter_complex");
  assert.ok(filterIdx >= 0);
  const filter = args[filterIdx + 1];
  assert.ok(!filter.includes("[0:v]trim=start_frame=1"));
  assert.ok(filter.includes("[1:v]trim=start_frame=1"));
  assert.ok(filter.includes("[2:v]trim=start_frame=1"));
  assert.ok(filter.includes("concat=n=3:v=1:a=0[outv]"));
});

test("ScenePipelineManager chains last frame -> next start frame and stitches all clips", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "scene-pipe-"));
  const outDir = path.join(tmpDir, "output");
  const inDir = path.join(tmpDir, "input");
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(inDir, { recursive: true });

  const submittedWorkflows = [];
  const extractedPairs = [];
  let stitchedCall = null;

  const manager = new ScenePipelineManager({
    comfyDir: tmpDir,
    generateScript: async ({ scene, clipCount }) => ({
      title: "Test Scene",
      negative_prompt: "blurry",
      clips: Array.from({ length: clipCount }, (_, i) => ({
        index: i + 1,
        title: `Beat ${i + 1}`,
        prompt: `${scene} — beat ${i + 1}`,
        transition_note: `Flow ${i + 1}`
      }))
    }),
    submitWorkflow: async (workflow) => {
      submittedWorkflows.push(workflow);
      return { prompt_id: `prompt-${submittedWorkflows.length}` };
    },
    waitForPrompt: async (promptId, onProgress) => {
      onProgress({ percent: 50, stageLabel: "Sampling 10/20" });
      const filename = `${promptId}.webp`;
      fs.writeFileSync(path.join(outDir, filename), "fake-webp");
      return { filename, relPath: filename };
    },
    extractFrame: async ({ inputPath, outputPath }) => {
      extractedPairs.push({ inputPath, outputPath });
      fs.writeFileSync(outputPath, "fake-png");
      return outputPath;
    },
    stitchClips: async ({ clipPaths, outputPath, fps, dropDuplicateBridgeFrames }) => {
      stitchedCall = { clipPaths, outputPath, fps, dropDuplicateBridgeFrames };
      fs.writeFileSync(outputPath, "fake-mp4");
      return outputPath;
    }
  });

  const completed = new Promise((resolve, reject) => {
    manager.on("progress", (st) => {
      if (st.status === "completed") resolve(st);
      if (st.status === "error") reject(new Error(st.error));
    });
  });

  await manager.startScene({
    scene: "A drone flying over snowy mountains",
    totalDuration: 9,
    clipDuration: 3,
    fps: 16,
    engine: "wan21",
    model: "wan22RemixT2VI2V_i2vHighnoiseV08_Q4_K_M.gguf",
    vae: "wan_2.1_vae.safetensors",
    textEncoder: "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
    seed: 100
  });

  const finalState = await completed;
  assert.equal(finalState.status, "completed");
  assert.equal(finalState.totalClips, 3);
  assert.equal(submittedWorkflows.length, 3);

  // Clip 1 has no start image (T2V)
  assert.equal(submittedWorkflows[0]["6"].class_type, "EmptyHunyuanLatentVideo");
  assert.equal(submittedWorkflows[0]["8"].inputs.seed, 100);

  // Clip 2 starts from Clip 1's extracted last frame
  assert.equal(submittedWorkflows[1]["6"].class_type, "WanImageToVideo");
  assert.equal(submittedWorkflows[1]["12"].inputs.image, path.basename(extractedPairs[0].outputPath));
  assert.equal(submittedWorkflows[1]["8"].inputs.seed, 101);

  // Clip 3 starts from Clip 2's extracted last frame
  assert.equal(submittedWorkflows[2]["6"].class_type, "WanImageToVideo");
  assert.equal(submittedWorkflows[2]["12"].inputs.image, path.basename(extractedPairs[1].outputPath));
  assert.equal(submittedWorkflows[2]["8"].inputs.seed, 102);

  // Stitching received all 3 clips in order and dropped duplicate bridge frames
  assert.equal(extractedPairs.length, 2);
  assert.equal(stitchedCall.clipPaths.length, 3);
  assert.equal(stitchedCall.dropDuplicateBridgeFrames, true);
  assert.ok(finalState.finalVideo.filename.endsWith(".mp4"));

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("videoStitcher extracts exact last frame from animated WebP and stitches into MP4", async () => {
  const pythonPath = path.resolve(process.cwd(), "..", "comfyui", "venv", "Scripts", "python.exe");
  if (!fs.existsSync(pythonPath)) return; // skip if local venv not present

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stitch-real-"));
  const clip1 = path.join(tmpDir, "clip1.webp");
  const clip2 = path.join(tmpDir, "clip2.webp");
  const lastFramePng = path.join(tmpDir, "clip1_last.png");
  const stitchedMp4 = path.join(tmpDir, "stitched.mp4");

  // Create two 4-frame animated WebPs where clip1's last frame is pure blue (0,0,255)
  const makeWebpPy = `
import sys
from PIL import Image
c1, c2 = sys.argv[1], sys.argv[2]
f1 = [Image.new('RGB', (64, 64), c) for c in [(255,0,0),(255,128,0),(0,255,0),(0,0,255)]]
f1[0].save(c1, save_all=True, append_images=f1[1:], duration=62, loop=0)
f2 = [Image.new('RGB', (64, 64), c) for c in [(0,0,255),(128,0,255),(255,0,255),(255,255,255)]]
f2[0].save(c2, save_all=True, append_images=f2[1:], duration=62, loop=0)
`;
  await execFileAsync(pythonPath, ["-c", makeWebpPy, clip1, clip2], { windowsHide: true });

  await extractLastFrame({ inputPath: clip1, outputPath: lastFramePng, pythonPath });
  assert.ok(fs.existsSync(lastFramePng));

  // Verify the extracted frame is indeed the last frame (blue, not red!)
  const { stdout: rgbOut } = await execFileAsync(
    pythonPath,
    ["-c", "import sys; from PIL import Image; p = Image.open(sys.argv[1]).getpixel((32,32)); print(f'{p[0]},{p[1]},{p[2]}')", lastFramePng],
    { windowsHide: true }
  );
  const [r, g, b] = rgbOut.trim().split(",").map(Number);
  assert.ok(b > 200 && r < 50 && g < 50, `Expected last frame to be blue, got RGB(${r},${g},${b})`);

  // Stitch clip1 + clip2 into an MP4
  await stitchVideoClips({
    clipPaths: [clip1, clip2],
    outputPath: stitchedMp4,
    fps: 16,
    dropDuplicateBridgeFrames: true
  });
  assert.ok(fs.existsSync(stitchedMp4));
  assert.ok(fs.statSync(stitchedMp4).size > 500);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
