# Radeon ComfyUI Studio

A lightweight local web application for running **ComfyUI** on Windows with integrated **Ollama uncensored LLMs**, **Image & Video Generation Studios**, and a **Model Hub** supporting HuggingFace, Civitai, and Ollama downloads. It supports the original AMD ROCm 7.2.1 workflow and NVIDIA CUDA runtimes; the dashboard reports the detected GPU and backend.

## Features

- **Dashboard & Engine:** Start/stop/restart ComfyUI with AMD ROCm flags (`--use-pytorch-cross-attention`, `--fp16-vae`, VRAM modes), live console logs, GPU & disk monitors, and an optional **Extra Models Folder** (`extra_model_paths.yaml`) to store heavy models on a secondary drive (e.g., `D:\ComfyUI_Models`).
- **Image Studio:** Text-to-Image and Image-to-Image generation (SD 1.5, SDXL, Pony, Illustrious) with Checkpoint, LoRA, VAE, sampler, scheduler, batch size, and 1-click **Uncensored LLM Prompt Enhancement**.
- **Video Studio:** Text-to-Video (**Wan 2.1**, **LTX-Video**) and Image-to-Video (**Stable Video Diffusion XT 1.1**) with frame count, FPS, resolution, and LLM prompt enhancement.
- **Uncensored LLM Chat:** Streaming local chat via Ollama (e.g., `mannix/llama3.1-8b-abliterated`, `dolphin-llama3`, `qwen2.5-abliterated`) with 1-click buttons to send responses directly to the Image or Video prompt boxes.
- **Model Hub:** Curated catalog + custom HuggingFace / Civitai URL downloader with live progress bars, pre-download free-space checks, cancel support, and local model management.
- **Gallery & ComfyUI Nodes:** Browse, filter, preview, download, and delete generated images/videos, or open the full native ComfyUI node editor directly inside the app.

## Prerequisites

- **Windows 10/11** with either an **AMD Radeon GPU** and an ROCm-capable driver, or an **NVIDIA GPU** and a current NVIDIA driver
- **Node.js 20+** (zero npm dependencies required)
- **Python 3.12** & **Git**
- **Ollama** (optional, for local uncensored LLM chat and prompt enhancement)

## Quick Setup

1. **Clone this repository:**
   ```powershell
   git clone https://github.com/tsao36/tsaocomfyUI.git
   cd tsaocomfyUI
   ```

2. **Install ComfyUI + AMD ROCm 7.2.1 PyTorch (Windows, Python 3.12):**
   ```powershell
   git clone --depth 1 https://github.com/comfyanonymous/ComfyUI.git comfyui
   py -3.12 -m venv comfyui\venv
   $pip = ".\comfyui\venv\Scripts\pip.exe"
   $base = "https://repo.radeon.com/rocm/windows/rocm-rel-7.2.1"

   & $pip install --no-cache-dir `
     "$base/rocm_sdk_core-7.2.1-py3-none-win_amd64.whl" `
     "$base/rocm_sdk_devel-7.2.1-py3-none-win_amd64.whl" `
     "$base/rocm_sdk_libraries_custom-7.2.1-py3-none-win_amd64.whl" `
     "$base/rocm-7.2.1.tar.gz"

   & $pip install --no-cache-dir `
     "$base/torch-2.9.1%2Brocm7.2.1-cp312-cp312-win_amd64.whl" `
     "$base/torchaudio-2.9.1%2Brocm7.2.1-cp312-cp312-win_amd64.whl" `
     "$base/torchvision-0.24.1%2Brocm7.2.1-cp312-cp312-win_amd64.whl"

   & $pip install --no-cache-dir -r comfyui\requirements.txt
   ```

   For an NVIDIA GPU such as RTX 50-series, use the matching CUDA 13.0 PyTorch wheels instead of the ROCm and ROCm-PyTorch commands above, then install the same ComfyUI requirements:

   ```powershell
   git clone --depth 1 https://github.com/comfyanonymous/ComfyUI.git comfyui
   py -3.12 -m venv comfyui\venv
   $pip = ".\comfyui\venv\Scripts\pip.exe"

   & $pip install --no-cache-dir `
     "torch==2.9.1+cu130" `
     "torchaudio==2.9.1+cu130" `
     "torchvision==0.24.1+cu130" `
     --index-url https://download.pytorch.org/whl/cu130

   & $pip install --no-cache-dir -r comfyui\requirements.txt
   ```

3. **Launch the Studio WebApp:**
   Double-click `start-studio.bat` or run:
   ```powershell
   npm --prefix webapp start
   ```
   This uses Node's environment proxy support for Model Hub downloads while bypassing the proxy for local ComfyUI and Ollama connections. Then open `http://127.0.0.1:3000` in your browser.
