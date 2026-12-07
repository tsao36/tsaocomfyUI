export function getVideoFrameRule(engine = "wan21") {
  if (engine === "ltxv") {
    return { step: 8, offset: 1, min: 9, max: 241, label: "LTX 8n+1" };
  }
  if (engine === "svd") {
    return { step: 1, offset: 0, min: 6, max: 60, label: "SVD" };
  }
  return { step: 4, offset: 1, min: 9, max: 241, label: "Wan 4n+1" };
}

export function snapFramesForEngine(frames, engine = "wan21") {
  const rule = getVideoFrameRule(engine);
  const raw = Number(frames);
  const base = Number.isFinite(raw) ? raw : rule.min;
  const clamped = Math.min(rule.max, Math.max(rule.min, base));
  if (rule.step <= 1) return Math.round(clamped);
  const n = Math.round((clamped - rule.offset) / rule.step);
  const snapped = n * rule.step + rule.offset;
  return Math.min(rule.max, Math.max(rule.min, snapped));
}

export function durationToFrames(seconds, fps = 16, engine = "wan21") {
  const safeFps = Math.max(1, Number(fps) || 16);
  const safeSec = Math.max(0.1, Number(seconds) || 0.1);
  return snapFramesForEngine(Math.round(safeSec * safeFps), engine);
}

export function framesToDuration(frames, fps = 16) {
  const safeFps = Math.max(1, Number(fps) || 16);
  const safeFrames = Math.max(1, Number(frames) || 1);
  return Number((safeFrames / safeFps).toFixed(2));
}

export function formatVideoDurationSummary(frames, fps = 16, engine = "wan21") {
  const rule = getVideoFrameRule(engine);
  const safeFps = Math.max(1, Number(fps) || 16);
  const safeFrames = Math.max(1, Math.round(Number(frames) || rule.min));
  const sec = framesToDuration(safeFrames, safeFps);
  const secText = sec >= 10 ? sec.toFixed(1) : sec.toFixed(2).replace(/\.?0+$/, "");
  return `~${secText}s (${safeFrames} frames @ ${safeFps} fps · ${rule.label})`;
}

const TERMINAL_PHASES = new Set(["interrupted", "error", "completed"]);

export function canResumeVideoJob(lastJob, activeProgress) {
  if (!lastJob || !lastJob.model) return false;
  if (!activeProgress) return true;
  return TERMINAL_PHASES.has(activeProgress.phase);
}

export function canStopGeneration(activeProgress) {
  if (!activeProgress || !activeProgress.phase) return false;
  return !TERMINAL_PHASES.has(activeProgress.phase);
}

/**
 * Plans how a target total scene duration should be split into continuous clips
 * respecting the selected video engine's frame-count rule.
 */
export function planSceneClips({
  totalDuration = 10,
  clipDuration = 3,
  fps = 16,
  engine = "wan21",
  minClips = 2,
  maxClips = 200
} = {}) {
  const safeFps = Math.max(1, Number(fps) || 16);
  const safeTotal = Math.max(1, Number(totalDuration) || 10);
  const rawClipSec = Math.max(0.5, Number(clipDuration) || 3);
  const framesPerClip = durationToFrames(rawClipSec, safeFps, engine);
  const actualClipDuration = framesToDuration(framesPerClip, safeFps);
  const rawCount = Math.round(safeTotal / Math.max(0.5, actualClipDuration));
  const clipCount = Math.min(maxClips, Math.max(minClips, rawCount));
  // Because each subsequent clip drops its duplicate bridge frame (1 frame) during stitching:
  const totalStitchedFrames = framesPerClip + (clipCount - 1) * Math.max(1, framesPerClip - 1);
  const actualTotalDuration = framesToDuration(totalStitchedFrames, safeFps);
  return {
    clipCount,
    framesPerClip,
    fps: safeFps,
    actualClipDuration,
    actualTotalDuration,
    totalStitchedFrames
  };
}

export function formatScenePlanSummary(plan, engine = "wan21") {
  const rule = getVideoFrameRule(engine);
  const clipSec = plan.actualClipDuration >= 10
    ? plan.actualClipDuration.toFixed(1)
    : plan.actualClipDuration.toFixed(2).replace(/\.?0+$/, "");
  const totalSec = plan.actualTotalDuration >= 10
    ? plan.actualTotalDuration.toFixed(1)
    : plan.actualTotalDuration.toFixed(2).replace(/\.?0+$/, "");
  return `${plan.clipCount} continuous clips × ~${clipSec}s (${plan.framesPerClip} frames) ≈ ~${totalSec}s total @ ${plan.fps} fps · ${rule.label}`;
}
