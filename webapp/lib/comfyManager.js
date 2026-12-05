import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import EventEmitter from "node:events";

export class ComfyManager extends EventEmitter {
  constructor({ comfyDir, configPath }) {
    super();
    this.comfyDir = comfyDir;
    this.configPath = configPath;
    this.proc = null;
    this.status = "stopped"; // stopped | starting | running | error
    this.logs = [];
    this.maxLogs = 400;
    this.config = this.loadConfig();
  }

  defaultConfig() {
    return {
      host: "127.0.0.1",
      port: 8188,
      gpuBackend: "auto", // auto | cuda | rocm
      vramMode: "normalvram", // normalvram | lowvram | highvram
      fp16Vae: true,
      pytorchCrossAttention: true,
      extraArgs: "",
      extraModelsPath: "" // optional e.g. D:\ComfyUI_Models
    };
  }

  loadConfig() {
    try {
      if (fs.existsSync(this.configPath)) {
        const raw = JSON.parse(fs.readFileSync(this.configPath, "utf-8"));
        return { ...this.defaultConfig(), ...raw };
      }
    } catch {
      // ignore
    }
    return this.defaultConfig();
  }

  saveConfig(partial) {
    this.config = { ...this.config, ...partial };
    fs.mkdirSync(path.dirname(this.configPath), { recursive: true });
    fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2), "utf-8");
    this.syncExtraModelPaths();
    return this.config;
  }

  syncExtraModelPaths() {
    const yamlPath = path.join(this.comfyDir, "extra_model_paths.yaml");
    const extra = (this.config.extraModelsPath || "").trim();
    if (!extra) {
      if (fs.existsSync(yamlPath)) {
        try {
          fs.unlinkSync(yamlPath);
        } catch {
          // ignore
        }
      }
      return;
    }
    const normalized = extra.replace(/\\/g, "/");
    const folders = [
      "checkpoints",
      "diffusion_models",
      "loras",
      "vae",
      "text_encoders",
      "clip_vision",
      "audio_encoders",
      "upscale_models",
      "controlnet"
    ];
    for (const f of folders) {
      try {
        fs.mkdirSync(path.join(extra, f), { recursive: true });
      } catch {
        // ignore
      }
    }
    const yaml = [
      "studio_external:",
      `    base_path: ${normalized}/`,
      "    checkpoints: checkpoints/",
      "    diffusion_models: diffusion_models/",
      "    unet: diffusion_models/",
      "    loras: loras/",
      "    vae: vae/",
      "    text_encoders: text_encoders/",
      "    clip: text_encoders/",
      "    clip_vision: clip_vision/",
      "    audio_encoders: audio_encoders/",
      "    upscale_models: upscale_models/",
      "    controlnet: controlnet/"
    ].join("\n") + "\n";
    fs.writeFileSync(yamlPath, yaml, "utf-8");
  }

  get baseUrl() {
    return `http://${this.config.host}:${this.config.port}`;
  }

  get pythonExe() {
    return path.join(this.comfyDir, "venv", "Scripts", "python.exe");
  }

  get modelsRoots() {
    const roots = [path.join(this.comfyDir, "models")];
    if (this.config.extraModelsPath && this.config.extraModelsPath.trim()) {
      roots.push(this.config.extraModelsPath.trim());
    }
    return roots;
  }

  pushLog(line, stream = "stdout") {
    const entry = {
      ts: new Date().toISOString(),
      stream,
      line
    };
    this.logs.push(entry);
    if (this.logs.length > this.maxLogs) {
      this.logs.splice(0, this.logs.length - this.maxLogs);
    }
    this.emit("log", entry);
  }

  async checkHealth() {
    try {
      const res = await fetch(`${this.baseUrl}/system_stats`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) {
        const stats = await res.json();
        if (this.status !== "running") {
          this.status = "running";
          this.emit("status", this.getState());
        }
        return { alive: true, stats };
      }
    } catch {
      // not reachable
    }
    if (!this.proc && this.status === "running") {
      this.status = "stopped";
      this.emit("status", this.getState());
    }
    return { alive: false, stats: null };
  }

  getState() {
    return {
      status: this.status,
      pid: this.proc?.pid || null,
      baseUrl: this.baseUrl,
      config: this.config,
      comfyInstalled: fs.existsSync(path.join(this.comfyDir, "main.py")),
      venvInstalled: fs.existsSync(this.pythonExe)
    };
  }

  buildArgs() {
    const args = [
      "main.py",
      "--listen",
      this.config.host,
      "--port",
      String(this.config.port)
    ];
    if (this.config.vramMode === "lowvram") args.push("--lowvram");
    else if (this.config.vramMode === "highvram") args.push("--highvram");

    if (this.config.pytorchCrossAttention) args.push("--use-pytorch-cross-attention");
    if (this.config.fp16Vae) args.push("--fp16-vae");

    if (this.config.extraArgs && this.config.extraArgs.trim()) {
      args.push(...this.config.extraArgs.trim().split(/\s+/));
    }
    return args;
  }

  resolveGpuBackend() {
    if (this.config.gpuBackend === "cuda" || this.config.gpuBackend === "rocm") {
      return this.config.gpuBackend;
    }
    const probe = spawnSync("nvidia-smi", ["--query-gpu=name", "--format=csv,noheader"], {
      windowsHide: true,
      timeout: 3000,
      encoding: "utf-8"
    });
    return probe.status === 0 && probe.stdout.trim() ? "cuda" : "rocm";
  }

  buildLaunchEnv(baseEnv = process.env) {
    const env = {
      ...baseEnv,
      PYTHONUNBUFFERED: "1",
      PYTHONIOENCODING: "utf-8"
    };
    if (this.resolveGpuBackend() === "cuda") {
      env.CUDA_VISIBLE_DEVICES = "0";
      delete env.HIP_VISIBLE_DEVICES;
    } else {
      env.HIP_VISIBLE_DEVICES = "0";
      delete env.CUDA_VISIBLE_DEVICES;
    }
    return env;
  }

  async start() {
    if (this.proc) {
      return this.getState();
    }
    if (!fs.existsSync(this.pythonExe)) {
      throw new Error(`Python venv not found at ${this.pythonExe}. Install ComfyUI requirements and a PyTorch build for your GPU.`);
    }
    this.syncExtraModelPaths();
    const args = this.buildArgs();
    this.status = "starting";
    this.pushLog(`Starting ComfyUI: ${this.pythonExe} ${args.join(" ")}`, "system");
    this.emit("status", this.getState());

    const env = this.buildLaunchEnv();
    this.pushLog(`GPU backend: ${this.resolveGpuBackend().toUpperCase()}`, "system");

    const child = spawn(this.pythonExe, args, {
      cwd: this.comfyDir,
      env,
      windowsHide: true
    });
    this.proc = child;

    const handleData = (stream) => (buf) => {
      const text = buf.toString("utf-8");
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trimEnd();
        if (!line) continue;
        this.pushLog(line, stream);
        if (line.includes("To see the GUI go to:") || line.includes("Starting server")) {
          this.status = "running";
          this.emit("status", this.getState());
        }
      }
    };

    child.stdout.on("data", handleData("stdout"));
    child.stderr.on("data", handleData("stderr"));

    child.on("exit", (code, signal) => {
      this.pushLog(`ComfyUI exited (code=${code}, signal=${signal || "none"})`, "system");
      this.proc = null;
      this.status = code === 0 || signal ? "stopped" : "error";
      this.emit("status", this.getState());
    });

    child.on("error", (err) => {
      this.pushLog(`ComfyUI spawn error: ${err.message}`, "stderr");
      this.proc = null;
      this.status = "error";
      this.emit("status", this.getState());
    });

    return this.getState();
  }

  async stop() {
    if (!this.proc) {
      this.status = "stopped";
      this.emit("status", this.getState());
      return this.getState();
    }
    const pid = this.proc.pid;
    this.pushLog(`Stopping ComfyUI (PID ${pid})...`, "system");
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        try {
          spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true });
        } catch {
          // ignore
        }
      }, 3000);

      this.proc.once("exit", () => {
        clearTimeout(timer);
        this.proc = null;
        this.status = "stopped";
        this.emit("status", this.getState());
        resolve(this.getState());
      });

      try {
        this.proc.kill("SIGTERM");
      } catch {
        spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true });
      }
    });
  }

  async restart() {
    await this.stop();
    return this.start();
  }
}
