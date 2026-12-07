import EventEmitter from "node:events";
import path from "node:path";
import crypto from "node:crypto";
import { buildVideoWorkflow } from "./workflowBuilder.js";
import { extractLastFrame, stitchVideoClips } from "./videoStitcher.js";
import { planSceneClips, snapFramesForEngine } from "../public/videoControls.js";

export class ScenePipelineManager extends EventEmitter {
  constructor({
    comfyDir,
    getPythonPath = () => "",
    submitWorkflow,
    waitForPrompt,
    interruptComfy = async () => {},
    generateScript,
    extractFrame = extractLastFrame,
    stitchClips = stitchVideoClips
  }) {
    super();
    this.comfyDir = comfyDir;
    this.getPythonPath = getPythonPath;
    this.submitWorkflow = submitWorkflow;
    this.waitForPrompt = waitForPrompt;
    this.interruptComfy = interruptComfy;
    this.generateScript = generateScript;
    this.extractFrame = extractFrame;
    this.stitchClips = stitchClips;
    this.currentJob = null;
    this._cancelRequested = false;
  }

  getState() {
    if (!this.currentJob) return null;
    return JSON.parse(JSON.stringify(this.currentJob));
  }

  isRunning() {
    return Boolean(this.currentJob && this.currentJob.status === "running");
  }

  _emitProgress() {
    if (!this.currentJob) return;
    this.currentJob.updatedAt = Date.now();
    this.emit("progress", this.getState());
  }

  async cancel() {
    if (!this.isRunning()) return false;
    this._cancelRequested = true;
    try {
      await this.interruptComfy();
    } catch {
      // ignore interrupt errors
    }
    if (this.currentJob && this.currentJob.status === "running") {
      this.currentJob.status = "interrupted";
      this.currentJob.phase = "interrupted";
      this.currentJob.stageLabel = "Scene generation stopped by user";
      this._emitProgress();
    }
    return true;
  }

  async startScene(params) {
    if (this.isRunning()) {
      throw new Error("A continuous scene generation is already running. Stop it first or wait for it to finish.");
    }

    const {
      scene = "",
      totalDuration = 10,
      clipDuration = 3,
      engine = "wan21",
      model = "",
      textEncoder = "",
      vae = "",
      lora = "",
      loraStrength = 0.8,
      negativePrompt = "static, blurry, distorted, low quality, watermark, flickering",
      width = 640,
      height = 384,
      fps = 16,
      steps = 20,
      cfg = 6.0,
      seed = Math.floor(Math.random() * 2147483647),
      inputImage = "",
      motionBucketId = 127,
      ollamaModel = "",
      clips: providedClips = null
    } = params;

    if (!model) {
      throw new Error("Please select a video model first.");
    }
    if (engine === "svd" && !inputImage) {
      throw new Error("Stable Video Diffusion requires an initial Start Image for Clip 1.");
    }

    const plan = planSceneClips({ totalDuration, clipDuration, fps, engine });
    const framesPerClip = snapFramesForEngine(plan.framesPerClip, engine);

    const hasProvidedClips = Array.isArray(providedClips) && providedClips.length > 0;
    const totalClips = hasProvidedClips ? providedClips.length : plan.clipCount;

    if (!hasProvidedClips && !String(scene || "").trim() && engine !== "svd") {
      throw new Error("Please enter an intended scene description or generate a scene script first.");
    }

    const jobId = crypto.randomBytes(4).toString("hex");
    const baseSeed = Number.isFinite(Number(seed)) && Number(seed) >= 0
      ? Math.floor(Number(seed))
      : Math.floor(Math.random() * 2147483647);

    const initialClips = hasProvidedClips
      ? providedClips.map((c, idx) => ({
          index: idx + 1,
          title: String(c.title || `Clip ${idx + 1}`).trim(),
          prompt: String(c.prompt || scene || "").trim(),
          transition_note: String(c.transition_note || "").trim(),
          status: "pending",
          promptId: null,
          outputRelPath: null,
          outputUrl: null,
          lastFrameFile: null,
          error: null
        }))
      : Array.from({ length: totalClips }, (_, idx) => ({
          index: idx + 1,
          title: `Clip ${idx + 1}`,
          prompt: "",
          transition_note: "",
          status: "pending",
          promptId: null,
          outputRelPath: null,
          outputUrl: null,
          lastFrameFile: null,
          error: null
        }));

    this._cancelRequested = false;
    this.currentJob = {
      id: jobId,
      status: "running",
      phase: hasProvidedClips ? "queued" : "scripting",
      stageLabel: hasProvidedClips
        ? `Preparing ${totalClips} continuous clips...`
        : `Creating ${totalClips}-clip script from your scene...`,
      percent: 2,
      scene: String(scene || "").trim(),
      title: String(scene || "").trim().slice(0, 60) || "Continuous Scene",
      engine,
      model,
      fps: plan.fps,
      framesPerClip,
      actualClipDuration: plan.actualClipDuration,
      actualTotalDuration: plan.actualTotalDuration,
      currentClipIndex: 0,
      totalClips,
      clips: initialClips,
      finalVideo: null,
      error: null,
      startedAt: Date.now(),
      updatedAt: Date.now()
    };

    this._emitProgress();

    // Run pipeline asynchronously in background
    this._runPipeline({
      jobId,
      scene: String(scene || "").trim(),
      hasProvidedClips,
      ollamaModel,
      engine,
      model,
      textEncoder,
      vae,
      lora,
      loraStrength,
      negativePrompt,
      width: Number(width) || 640,
      height: Number(height) || 384,
      fps: plan.fps,
      framesPerClip,
      steps: Number(steps) || 20,
      cfg: Number(cfg) || 6.0,
      baseSeed,
      initialInputImage: inputImage,
      motionBucketId: Number(motionBucketId) || 127
    }).catch(() => {
      // Handled inside _runPipeline
    });

    return this.getState();
  }

  async _runPipeline(ctx) {
    const job = this.currentJob;
    const outputDir = path.join(this.comfyDir, "output");
    const inputDir = path.join(this.comfyDir, "input");

    try {
      let resolvedNegPrompt = ctx.negativePrompt;

      // 1. Auto-generate script if not already supplied
      if (!ctx.hasProvidedClips) {
        job.phase = "scripting";
        job.stageLabel = `Writing ${job.totalClips}-clip continuous script...`;
        job.percent = 3;
        this._emitProgress();

        const script = await this.generateScript({
          model: ctx.ollamaModel,
          scene: ctx.scene || "Cinematic continuous motion scene",
          clipCount: job.totalClips,
          clipDurationSec: job.actualClipDuration,
          totalDurationSec: job.actualTotalDuration,
          negativePrompt: ctx.negativePrompt
        });

        if (this._cancelRequested) return;

        job.title = script.title || job.title;
        if (script.negative_prompt && !ctx.negativePrompt) {
          resolvedNegPrompt = script.negative_prompt;
        }
        job.clips = script.clips.map((c, idx) => ({
          index: idx + 1,
          title: c.title || `Clip ${idx + 1}`,
          prompt: c.prompt || ctx.scene,
          transition_note: c.transition_note || "",
          status: "pending",
          promptId: null,
          outputRelPath: null,
          outputUrl: null,
          lastFrameFile: null,
          error: null
        }));
        job.totalClips = job.clips.length;
        job.percent = 6;
        this._emitProgress();
      }

      // 2. Generate each clip sequentially, chaining last frame -> next start frame
      const generatedClipPaths = [];
      let currentStartImage = ctx.initialInputImage || "";
      const clipWeight = 86 / Math.max(1, job.totalClips);

      for (let i = 0; i < job.totalClips; i++) {
        if (this._cancelRequested) return;

        const clip = job.clips[i];
        job.currentClipIndex = i;
        clip.status = "running";
        job.phase = "generating";
        const basePct = 6 + i * clipWeight;
        job.percent = Math.round(basePct);
        job.stageLabel =
          i === 0
            ? `Clip 1/${job.totalClips} · ${clip.title}`
            : `Clip ${i + 1}/${job.totalClips} (from Clip ${i} last frame) · ${clip.title}`;
        this._emitProgress();

        const workflow = buildVideoWorkflow({
          engine: ctx.engine,
          model: ctx.model,
          textEncoder: ctx.textEncoder,
          vae: ctx.vae,
          lora: ctx.lora,
          loraStrength: ctx.loraStrength,
          prompt: clip.prompt,
          negativePrompt: resolvedNegPrompt,
          width: ctx.width,
          height: ctx.height,
          frames: ctx.framesPerClip,
          fps: ctx.fps,
          steps: ctx.steps,
          cfg: ctx.cfg,
          seed: ctx.baseSeed + i,
          inputImage: currentStartImage,
          motionBucketId: ctx.motionBucketId,
          filenamePrefix: `studio_scene_${ctx.jobId}_c${String(i + 1).padStart(2, "0")}`
        });

        const submitted = await this.submitWorkflow(workflow, "video");
        if (this._cancelRequested) return;

        clip.promptId = submitted.prompt_id;
        this._emitProgress();

        const result = await this.waitForPrompt(submitted.prompt_id, (stepProg) => {
          if (this._cancelRequested || !this.isRunning()) return;
          const subPct = Math.min(100, Math.max(0, Number(stepProg?.percent || 0)));
          job.percent = Math.min(92, Math.round(basePct + (subPct / 100) * clipWeight));
          const subStage = stepProg?.stageLabel || "Generating...";
          job.stageLabel = `Clip ${i + 1}/${job.totalClips} · ${subStage}`;
          this._emitProgress();
        });

        if (this._cancelRequested) return;

        if (!result || !result.relPath) {
          throw new Error(`Clip ${i + 1} completed without producing a video output file.`);
        }

        const clipFullPath = path.resolve(outputDir, result.relPath);
        clip.status = "completed";
        clip.outputRelPath = result.relPath;
        clip.outputUrl = `/media/${encodeURIComponent(result.relPath)}`;
        generatedClipPaths.push(clipFullPath);

        // Extract last frame of this clip to serve as starting frame for the next clip
        if (i < job.totalClips - 1) {
          job.phase = "extracting_frame";
          job.stageLabel = `Extracting final frame of Clip ${i + 1} for Clip ${i + 2}...`;
          job.percent = Math.min(92, Math.round(basePct + clipWeight * 0.96));
          this._emitProgress();

          const frameFilename = `scene_${ctx.jobId}_clip${String(i + 1).padStart(2, "0")}_last.png`;
          const frameOutputPath = path.join(inputDir, frameFilename);
          await this.extractFrame({
            inputPath: clipFullPath,
            outputPath: frameOutputPath,
            pythonPath: this.getPythonPath()
          });
          if (this._cancelRequested) return;

          clip.lastFrameFile = frameFilename;
          currentStartImage = frameFilename;
        }

        this._emitProgress();
      }

      if (this._cancelRequested) return;

      // 3. Stitch all clips together into one continuous MP4
      job.phase = "stitching";
      job.stageLabel = `Stitching ${generatedClipPaths.length} continuous clips into final MP4...`;
      job.percent = 94;
      this._emitProgress();

      const finalFilename = `studio_scene_${ctx.jobId}_${Date.now()}.mp4`;
      const finalOutputPath = path.join(outputDir, finalFilename);
      await this.stitchClips({
        clipPaths: generatedClipPaths,
        outputPath: finalOutputPath,
        fps: ctx.fps,
        dropDuplicateBridgeFrames: true
      });

      if (this._cancelRequested) return;

      job.status = "completed";
      job.phase = "completed";
      job.percent = 100;
      job.stageLabel = `Completed · ${job.totalClips} clips stitched into continuous video`;
      job.finalVideo = {
        filename: finalFilename,
        relPath: finalFilename,
        url: `/media/${encodeURIComponent(finalFilename)}`
      };
      this._emitProgress();
    } catch (err) {
      if (this._cancelRequested) return;
      const activeClip = job.clips[job.currentClipIndex];
      if (activeClip && activeClip.status === "running") {
        activeClip.status = "error";
        activeClip.error = err.message || "Clip generation failed";
      }
      job.status = "error";
      job.phase = "error";
      job.error = err.message || "Continuous scene generation failed";
      job.stageLabel = `Failed on Clip ${job.currentClipIndex + 1}/${job.totalClips}`;
      this._emitProgress();
    }
  }
}
