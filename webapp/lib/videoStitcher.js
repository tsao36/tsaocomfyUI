import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const PILLOW_LAST_FRAME_SCRIPT = [
  "import sys",
  "from PIL import Image",
  "src, dst = sys.argv[1], sys.argv[2]",
  "img = Image.open(src)",
  "n = getattr(img, 'n_frames', 1)",
  "if n > 1:",
  "    img.seek(n - 1)",
  "img.convert('RGB').save(dst, 'PNG')"
].join("\n");

/**
 * Extracts the exact final frame of a video or animated WebP/GIF clip to a PNG file.
 */
export async function extractLastFrame({
  inputPath,
  outputPath,
  pythonPath = "",
  execFn = execFileAsync
}) {
  if (!inputPath || !fs.existsSync(inputPath)) {
    throw new Error(`Clip file not found for last-frame extraction: ${inputPath}`);
  }
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const ext = path.extname(inputPath).toLowerCase();

  // For animated WebP / GIF, Pillow guarantees exact last-frame seeking without codec quirks.
  if ((ext === ".webp" || ext === ".gif") && pythonPath && fs.existsSync(pythonPath)) {
    try {
      await execFn(pythonPath, ["-c", PILLOW_LAST_FRAME_SCRIPT, inputPath, outputPath], {
        windowsHide: true
      });
      if (fs.existsSync(outputPath) && fs.statSync(outputPath).size > 0) {
        return outputPath;
      }
    } catch {
      // Fall through to ffmpeg fallback below
    }
  }

  // FFmpeg fallback (and primary path for MP4/WebM):
  // -sseof -1 seeks near end; if clip is very short or animated WebP, fallback to full decode with update.
  try {
    await execFn(
      "ffmpeg",
      ["-y", "-sseof", "-1", "-i", inputPath, "-update", "1", "-frames:v", "1", outputPath],
      { windowsHide: true }
    );
    if (fs.existsSync(outputPath) && fs.statSync(outputPath).size > 0) {
      return outputPath;
    }
  } catch {
    // Fallback without -sseof (works for animated WebP and ultra-short clips)
  }

  await execFn(
    "ffmpeg",
    ["-y", "-i", inputPath, "-vf", "reverse,select=eq(n\\,0)", "-vframes", "1", outputPath],
    { windowsHide: true }
  );

  if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size === 0) {
    throw new Error(`Failed to extract last frame from ${path.basename(inputPath)}`);
  }
  return outputPath;
}

/**
 * Builds the FFmpeg arguments for stitching multiple continuous video clips into a single MP4.
 * When dropDuplicateBridgeFrames is true, frame 0 of clip 2..N is trimmed so the shared
 * bridge frame (last frame of clip k == first frame of clip k+1) does not stutter.
 */
export function buildStitchArgs({
  clipPaths,
  outputPath,
  fps = 16,
  dropDuplicateBridgeFrames = true,
  filterScriptPath = ""
}) {
  if (!Array.isArray(clipPaths) || clipPaths.length === 0) {
    throw new Error("At least one clip path is required to stitch video.");
  }

  const safeFps = Math.max(1, Number(fps) || 16);
  const args = ["-y"];
  for (const clipPath of clipPaths) {
    args.push("-i", clipPath);
  }

  const filterParts = [];
  const concatInputs = [];

  for (let i = 0; i < clipPaths.length; i++) {
    const ops = [];
    if (i > 0 && dropDuplicateBridgeFrames) {
      ops.push("trim=start_frame=1");
    }
    ops.push("setpts=PTS-STARTPTS");
    ops.push(`fps=${safeFps}`);
    ops.push("scale=trunc(iw/2)*2:trunc(ih/2)*2");
    ops.push("setsar=1");
    ops.push("format=yuv420p");
    filterParts.push(`[${i}:v]${ops.join(",")}[v${i}]`);
    concatInputs.push(`[v${i}]`);
  }

  if (clipPaths.length === 1) {
    filterParts.push(`[v0]null[outv]`);
  } else {
    filterParts.push(`${concatInputs.join("")}concat=n=${clipPaths.length}:v=1:a=0[outv]`);
  }

  const filterGraph = filterParts.join(";");
  if (filterScriptPath) {
    fs.writeFileSync(filterScriptPath, filterGraph, "utf-8");
    args.push("-filter_complex_script", filterScriptPath);
  } else {
    args.push("-filter_complex", filterGraph);
  }

  args.push(
    "-map",
    "[outv]",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-crf",
    "18",
    "-preset",
    "medium",
    "-r",
    String(safeFps),
    "-movflags",
    "+faststart",
    outputPath
  );

  return args;
}

/**
 * Stitches ordered video clips into a single seamless H.264 MP4.
 */
export async function stitchVideoClips({
  clipPaths,
  outputPath,
  fps = 16,
  dropDuplicateBridgeFrames = true,
  execFn = execFileAsync
}) {
  for (const p of clipPaths) {
    if (!fs.existsSync(p)) {
      throw new Error(`Missing clip for stitching: ${p}`);
    }
  }
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const filterScriptPath =
    clipPaths.length > 20 ? `${outputPath}.filter.txt` : "";
  try {
    const args = buildStitchArgs({
      clipPaths,
      outputPath,
      fps,
      dropDuplicateBridgeFrames,
      filterScriptPath
    });
    await execFn("ffmpeg", args, { windowsHide: true });
  } finally {
    if (filterScriptPath && fs.existsSync(filterScriptPath)) {
      try {
        fs.unlinkSync(filterScriptPath);
      } catch {
        // ignore cleanup error
      }
    }
  }
  if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size === 0) {
    throw new Error("FFmpeg did not produce a valid stitched video file.");
  }
  return outputPath;
}
