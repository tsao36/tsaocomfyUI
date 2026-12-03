import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const MODEL_FOLDERS = [
  "checkpoints",
  "diffusion_models",
  "loras",
  "vae",
  "text_encoders",
  "clip_vision",
  "upscale_models",
  "controlnet"
];

export async function getDiskUsage() {
  try {
    const { stdout } = await execFileAsync("powershell.exe", [
      "-NoProfile",
      "-Command",
      "Get-PSDrive -PSProvider FileSystem | Select-Object Name, @{N='FreeBytes';E={$_.Free}}, @{N='UsedBytes';E={$_.Used}} | ConvertTo-Json -Compress"
    ], { timeout: 5000 });
    const parsed = JSON.parse(stdout || "[]");
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list
      .filter((d) => d && d.Name && (d.FreeBytes !== null || d.UsedBytes !== null))
      .map((d) => {
        const freeGB = Number(((d.FreeBytes || 0) / 1073741824).toFixed(2));
        const usedGB = Number(((d.UsedBytes || 0) / 1073741824).toFixed(2));
        const totalGB = Number((freeGB + usedGB).toFixed(2));
        return {
          drive: `${d.Name}:`,
          freeGB,
          usedGB,
          totalGB,
          percentUsed: totalGB > 0 ? Math.round((usedGB / totalGB) * 100) : 0
        };
      });
  } catch {
    return [];
  }
}

export async function getGpuInfo() {
  try {
    const { stdout } = await execFileAsync("powershell.exe", [
      "-NoProfile",
      "-Command",
      "Get-CimInstance Win32_VideoController | Select-Object Name, DriverVersion | ConvertTo-Json -Compress"
    ], { timeout: 5000 });
    const parsed = JSON.parse(stdout || "[]");
    const list = Array.isArray(parsed) ? parsed : [parsed];
    const amd = list.find((g) => g?.Name?.toLowerCase().includes("amd") || g?.Name?.toLowerCase().includes("radeon")) || list[0];
    return {
      name: amd?.Name || "AMD Radeon GPU",
      driverVersion: amd?.DriverVersion || "Unknown",
      backend: "AMD ROCm 7.2.1 (Native Windows PyTorch)"
    };
  } catch {
    return {
      name: "AMD Radeon RX 9060 XT",
      driverVersion: "Unknown",
      backend: "AMD ROCm 7.2.1"
    };
  }
}

export function scanLocalModels(roots) {
  const result = {};
  for (const folder of MODEL_FOLDERS) {
    result[folder] = [];
  }
  const seen = new Set();

  for (const root of roots) {
    if (!root || !fs.existsSync(root)) continue;
    for (const folder of MODEL_FOLDERS) {
      const dir = path.join(root, folder);
      if (!fs.existsSync(dir)) continue;
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        if (entry.name.endsWith(".part") || entry.name.startsWith("put_")) continue;
        const fullPath = path.join(dir, entry.name);
        const key = `${folder}/${entry.name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        try {
          const stat = fs.statSync(fullPath);
          result[folder].push({
            name: entry.name,
            folder,
            path: fullPath,
            sizeBytes: stat.size,
            sizeGB: Number((stat.size / 1073741824).toFixed(2)),
            modifiedAt: stat.mtime.toISOString()
          });
        } catch {
          // skip unreadable file
        }
      }
    }
  }
  return result;
}
