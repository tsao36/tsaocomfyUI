export const MODEL_CATALOG = {
  llms: [
    {
      id: "mannix/llama3.1-8b-abliterated:latest",
      name: "Llama 3.1 8B Abliterated",
      size: "4.7 GB",
      vram: "6 GB",
      tag: "Uncensored / General",
      description: "Abliterated Llama 3.1 8B with refusals removed. Fast, sharp, great for uncensored chat and prompt writing."
    },
    {
      id: "dolphin-llama3:8b",
      name: "Dolphin 2.9 Llama 3 8B",
      size: "4.7 GB",
      vram: "6 GB",
      tag: "Uncensored / Creative",
      description: "Eric Hartford's uncensored Dolphin model trained on Llama 3 8B. Obedient and strong at creative writing."
    },
    {
      id: "dolphin-mistral:7b",
      name: "Dolphin Mistral 7B",
      size: "4.1 GB",
      vram: "5 GB",
      tag: "Uncensored / Fast",
      description: "Lightweight uncensored Mistral 7B model. Very fast token generation on 8GB VRAM."
    },
    {
      id: "huihui_ai/qwen2.5-abliterated:7b",
      name: "Qwen 2.5 7B Abliterated",
      size: "4.7 GB",
      vram: "6 GB",
      tag: "Uncensored / Coding & Prompting",
      description: "Abliterated Qwen 2.5 7B — excels at structured prompts, instructions, and multilingual chat."
    },
    {
      id: "huihui_ai/deepseek-r1-abliterated:8b",
      name: "DeepSeek-R1 8B Abliterated",
      size: "4.9 GB",
      vram: "6 GB",
      tag: "Uncensored / Reasoning",
      description: "Uncensored reasoning model with step-by-step chain-of-thought."
    },
    {
      id: "huihui_ai/gemma3-abliterated:12b",
      name: "Gemma 3 12B Abliterated",
      size: "8.1 GB",
      vram: "8+ GB",
      tag: "Uncensored / High Quality",
      description: "High-capability 12B abliterated model (uses partial CPU offload on 8GB VRAM)."
    }
  ],
  image: [
    {
      id: "dreamshaper-8",
      name: "DreamShaper 8 (SD 1.5)",
      size: "2.0 GB",
      vram: "4 GB",
      folder: "checkpoints",
      filename: "DreamShaper_8_pruned.safetensors",
      url: "https://huggingface.co/Lykon/DreamShaper/resolve/main/DreamShaper_8_pruned.safetensors",
      tag: "Uncensored / Fast / 8GB Friendly",
      description: "Versatile uncensored SD 1.5 checkpoint for realistic, artistic, and anime styles. Fast and light on disk."
    },
    {
      id: "cyberrealistic-v42",
      name: "CyberRealistic v4.2 (SD 1.5)",
      size: "2.0 GB",
      vram: "4 GB",
      folder: "checkpoints",
      filename: "cyberrealistic_v42.safetensors",
      url: "https://huggingface.co/cyberdelia/CyberRealistic/resolve/main/CyberRealistic_V4.2_FP16.safetensors",
      tag: "Uncensored / Photoreal",
      description: "High-detail photorealistic SD 1.5 checkpoint with no safety filters. Only 2 GB on disk."
    },
    {
      id: "pony-diffusion-v6-xl",
      name: "Pony Diffusion V6 XL",
      size: "6.5 GB",
      vram: "8 GB",
      folder: "checkpoints",
      filename: "ponyDiffusionV6XL_v6StartWithThisOne.safetensors",
      url: "https://huggingface.co/LyliaEngine/Pony_Diffusion_V6_XL/resolve/main/ponyDiffusionV6XL_v6StartWithThisOne.safetensors",
      tag: "Uncensored / SDXL / Stylized",
      description: "Popular uncensored SDXL base model for anime, illustration, and stylized characters."
    },
    {
      id: "juggernaut-xl-v9",
      name: "Juggernaut XL v9 (SDXL)",
      size: "6.6 GB",
      vram: "8 GB",
      folder: "checkpoints",
      filename: "Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors",
      url: "https://huggingface.co/RunDiffusion/Juggernaut-XL-v9/resolve/main/Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors",
      tag: "Uncensored / Photoreal SDXL",
      description: "Flagship photorealistic SDXL checkpoint with cinematic lighting and crisp detail."
    },
    {
      id: "realvisxl-v5",
      name: "RealVisXL V5.0 (SDXL)",
      size: "6.6 GB",
      vram: "8 GB",
      folder: "checkpoints",
      filename: "RealVisXL_V5.0_fp16.safetensors",
      url: "https://huggingface.co/SG161222/RealVisXL_V5.0/resolve/main/RealVisXL_V5.0_fp16.safetensors",
      tag: "Uncensored / Photoreal SDXL",
      description: "Ultra-realistic SDXL model tuned for lifelike portraits and photography."
    },
    {
      id: "sdxl-vae-fp16-fix",
      name: "SDXL VAE FP16 Fix",
      size: "335 MB",
      vram: "0.5 GB",
      folder: "vae",
      filename: "sdxl_vae_fp16_fix.safetensors",
      url: "https://huggingface.co/madebyollin/sdxl-vae-fp16-fix/resolve/main/sdxl_vae.safetensors",
      tag: "Utility / Recommended for AMD",
      description: "Prevents black/NaN outputs when running SDXL with --fp16-vae on AMD GPUs."
    }
  ],
  video: [
    {
      id: "wan21-t2v-1.3b",
      name: "Wan 2.1 T2V 1.3B (FP16)",
      size: "2.8 GB",
      vram: "8 GB",
      folder: "diffusion_models",
      filename: "wan2.1_t2v_1.3B_fp16.safetensors",
      url: "https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/resolve/main/split_files/diffusion_models/wan2.1_t2v_1.3B_fp16.safetensors",
      tag: "Uncensored / Text-to-Video / 8GB VRAM",
      description: "Open-weights Wan 2.1 1.3B video diffusion model — runs smoothly on 8GB RX 9060 XT. Requires Wan VAE + UMT5 text encoder below."
    },
    {
      id: "wan21-vae",
      name: "Wan 2.1 VAE (Required for Wan)",
      size: "254 MB",
      vram: "1 GB",
      folder: "vae",
      filename: "wan_2.1_vae.safetensors",
      url: "https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/resolve/main/split_files/vae/wan_2.1_vae.safetensors",
      tag: "Required Component / Wan 2.1",
      description: "Video VAE decoder required by Wan 2.1 Text-to-Video and Image-to-Video."
    },
    {
      id: "wan21-umt5-fp8",
      name: "UMT5-XXL FP8 Text Encoder (Required for Wan)",
      size: "6.7 GB",
      vram: "6 GB",
      folder: "text_encoders",
      filename: "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
      url: "https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/resolve/main/split_files/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors",
      tag: "Required Component / Wan 2.1",
      description: "FP8 quantized UMT5-XXL text encoder required for Wan 2.1 video generation."
    },
    {
      id: "ltx-video-2b",
      name: "LTX-Video 2B v0.9.5 (All-in-One Checkpoint)",
      size: "5.7 GB",
      vram: "8 GB",
      folder: "checkpoints",
      filename: "ltx-video-2b-v0.9.5.safetensors",
      url: "https://huggingface.co/Lightricks/LTX-Video/resolve/main/ltx-video-2b-v0.9.5.safetensors",
      tag: "Uncensored / Fast Text-to-Video",
      description: "Fast open-weights 2B video model that works in 8GB VRAM (pair with T5-XXL FP8 text encoder)."
    },
    {
      id: "svd-xt-1.1",
      name: "Stable Video Diffusion XT 1.1 (Img2Vid)",
      size: "4.8 GB",
      vram: "8 GB",
      folder: "checkpoints",
      filename: "svd_xt_1_1.safetensors",
      url: "https://huggingface.co/vdo/stable-video-diffusion-img2vid-xt-1-1/resolve/main/svd_xt_1_1.safetensors",
      tag: "Uncensored / Image-to-Video",
      description: "All-in-one Image-to-Video checkpoint — animate any generated image into a 25-frame video clip."
    }
  ]
};
