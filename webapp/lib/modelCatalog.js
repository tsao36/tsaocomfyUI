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
      description: "Open-weights Wan 2.1 1.3B video diffusion model — runs smoothly on 8GB VRAM. Requires Wan 2.1 VAE + UMT5-XXL FP8 text encoder below."
    },
    {
      id: "wan21-t2v-14b-fp8",
      name: "Wan 2.1 T2V 14B (FP8)",
      size: "13.3 GB",
      vram: "16+ GB",
      folder: "diffusion_models",
      filename: "wan2.1_t2v_14B_fp8_e4m3fn.safetensors",
      url: "https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/resolve/main/split_files/diffusion_models/wan2.1_t2v_14B_fp8_e4m3fn.safetensors",
      tag: "Uncensored / Flagship Text-to-Video",
      description: "Flagship open-weights Wan 2.1 14B FP8 text-to-video model with high motion fidelity and realism. Uses Wan 2.1 VAE + UMT5-XXL FP8."
    },
    {
      id: "wan21-i2v-14b-480p-fp8",
      name: "Wan 2.1 I2V 14B 480P (FP8)",
      size: "15.3 GB",
      vram: "16+ GB",
      folder: "diffusion_models",
      filename: "wan2.1_i2v_480p_14B_fp8_e4m3fn.safetensors",
      url: "https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/resolve/main/split_files/diffusion_models/wan2.1_i2v_480p_14B_fp8_e4m3fn.safetensors",
      tag: "Uncensored / Image-to-Video 14B",
      description: "Open-weights Wan 2.1 14B Image-to-Video model (480p, FP8). Uses Wan 2.1 VAE + UMT5-XXL FP8."
    },
    {
      id: "wan21-vae",
      name: "Wan 2.1 VAE (Required for Wan 2.1)",
      size: "254 MB",
      vram: "1 GB",
      folder: "vae",
      filename: "wan_2.1_vae.safetensors",
      url: "https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/resolve/main/split_files/vae/wan_2.1_vae.safetensors",
      tag: "Required Component / Wan 2.1",
      description: "Video VAE decoder required by Wan 2.1 Text-to-Video and Image-to-Video."
    },
    {
      id: "wan22-ti2v-5b",
      name: "Wan 2.2 TI2V 5B (FP16)",
      size: "9.3 GB",
      vram: "12+ GB",
      folder: "diffusion_models",
      filename: "wan2.2_ti2v_5B_fp16.safetensors",
      url: "https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/diffusion_models/wan2.2_ti2v_5B_fp16.safetensors",
      tag: "Uncensored / Hybrid T2V & I2V / 720p",
      description: "Next-gen open-weights Wan 2.2 5B hybrid Text-to-Video & Image-to-Video model (720p @ 24fps). Requires Wan 2.2 VAE + UMT5-XXL FP8."
    },
    {
      id: "wan22-vae",
      name: "Wan 2.2 VAE (Required for Wan 2.2)",
      size: "1.3 GB",
      vram: "1.5 GB",
      folder: "vae",
      filename: "wan2.2_vae.safetensors",
      url: "https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/vae/wan2.2_vae.safetensors",
      tag: "Required Component / Wan 2.2",
      description: "High-compression 3D Video VAE required by Wan 2.2 TI2V 5B."
    },
    {
      id: "wan21-umt5-fp8",
      name: "UMT5-XXL FP8 Text Encoder (Required for Wan)",
      size: "6.7 GB",
      vram: "6 GB",
      folder: "text_encoders",
      filename: "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
      url: "https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/resolve/main/split_files/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors",
      tag: "Required Component / Wan 2.1 & 2.2",
      description: "FP8 quantized UMT5-XXL text encoder required for Wan 2.1 and Wan 2.2 video generation."
    },
    {
      id: "hunyuan-video-720p-fp8",
      name: "HunyuanVideo 720p (FP8)",
      size: "12.3 GB",
      vram: "16+ GB",
      folder: "diffusion_models",
      filename: "hunyuan_video_720_cfgdistill_fp8_e4m3fn.safetensors",
      url: "https://huggingface.co/Kijai/HunyuanVideo_comfy/resolve/main/hunyuan_video_720_cfgdistill_fp8_e4m3fn.safetensors",
      tag: "Uncensored / Cinematic 720p Video",
      description: "Open-weights HunyuanVideo 720p CFG-distilled FP8 model for cinematic photorealistic video in ComfyUI."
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
      description: "Fast open-weights 2B video model that works in 8GB VRAM (pair with T5-XXL FP8 text encoder below)."
    },
    {
      id: "t5xxl-fp8-text-encoder",
      name: "T5-XXL FP8 Text Encoder (Required for LTX-Video)",
      size: "4.8 GB",
      vram: "5 GB",
      folder: "text_encoders",
      filename: "t5xxl_fp8_e4m3fn_scaled.safetensors",
      url: "https://huggingface.co/comfyanonymous/flux_text_encoders/resolve/main/t5xxl_fp8_e4m3fn_scaled.safetensors",
      tag: "Required Component / LTX-Video",
      description: "Scaled FP8 T5-XXL text encoder required by LTX-Video 2B."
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
    },
    {
      id: "wan22-remix-nsfw-i2v-high-fp8",
      name: "Wan 2.2 Remix NSFW I2V 14B High-Noise (FP8)",
      size: "13.3 GB",
      vram: "16+ GB",
      folder: "diffusion_models",
      filename: "Wan2.2_Remix_NSFW_i2v_14b_high_lighting_fp8_e4m3fn_v3.0.safetensors",
      url: "https://huggingface.co/FX-FeiHou/wan2.2-Remix/resolve/main/NSFW/Wan2.2_Remix_NSFW_i2v_14b_high_lighting_fp8_e4m3fn_v3.0.safetensors",
      tag: "NSFW / Wan 2.2 14B FP8 / High-Noise",
      description: "FX-FeiHou Wan 2.2 Remix v3.0 NSFW I2V 14B high-noise FP8 diffusion model. Pair with Wan 2.2 VAE + UMT5-XXL FP8."
    },
    {
      id: "wan22-remix-nsfw-i2v-low-fp8",
      name: "Wan 2.2 Remix NSFW I2V 14B Low-Noise (FP8)",
      size: "13.3 GB",
      vram: "16+ GB",
      folder: "diffusion_models",
      filename: "Wan2.2_Remix_NSFW_i2v_14b_low_lighting_fp8_e4m3fn_v3.0.safetensors",
      url: "https://huggingface.co/FX-FeiHou/wan2.2-Remix/resolve/main/NSFW/Wan2.2_Remix_NSFW_i2v_14b_low_lighting_fp8_e4m3fn_v3.0.safetensors",
      tag: "NSFW / Wan 2.2 14B FP8 / Low-Noise",
      description: "FX-FeiHou Wan 2.2 Remix v3.0 NSFW I2V 14B low-noise FP8 companion model for dual-stage Wan 2.2 workflows."
    },
    {
      id: "nsfw-wan-14b-e15-fp8",
      name: "NSFW Wan 2.1 14B Full Checkpoint (FP8)",
      size: "13.3 GB",
      vram: "16+ GB",
      folder: "diffusion_models",
      filename: "nsfw_wan_14b_e15_fp8.safetensors",
      url: "https://huggingface.co/NSFW-API/NSFW_Wan_14b/resolve/main/nsfw_wan_14b_e15_fp8.safetensors",
      tag: "NSFW / Wan 2.1 14B FP8",
      description: "Full NSFW fine-tune of Wan 2.1 14B (FP8 quantized). Uses Wan 2.1 VAE + UMT5-XXL FP8."
    },
    {
      id: "wan22-rapid-aio-nsfw-q4",
      name: "Wan 2.2 14B Rapid AIO NSFW (GGUF Q4_K_M)",
      size: "10.1 GB",
      vram: "12 GB",
      folder: "diffusion_models",
      filename: "wan2.2-i2v-rapid-aio-v10-nsfw-Q4_K_M.gguf",
      url: "https://huggingface.co/desirel/WAN2.2-14B-Rapid-AllInOne-GGUF-NSFW-v10/resolve/main/wan2.2-i2v-rapid-aio-v10-nsfw-Q4_K_M.gguf",
      tag: "NSFW / Low-VRAM GGUF",
      description: "Fast-step All-In-One Wan 2.2 14B I2V NSFW GGUF (Q4_K_M) for lower-VRAM GPUs. Requires ComfyUI-GGUF node."
    },
    {
      id: "wan22-remix-nsfw-high-gguf-q4",
      name: "Wan 2.2 Remix NSFW High-Noise (GGUF Q4_K_M)",
      size: "9.0 GB",
      vram: "10+ GB",
      folder: "diffusion_models",
      filename: "wan22RemixT2VI2V_i2vHighnoiseV08_Q4_K_M.gguf",
      url: "https://huggingface.co/BigDannyPt/Wan-2.2-Remix-GGUF/resolve/main/I2V/v0.8/High/wan22RemixT2VI2V_i2vHighnoiseV08_Q4_K_M.gguf",
      tag: "NSFW / Low-VRAM GGUF / High-Noise",
      description: "GGUF Q4_K_M quantization of Wan 2.2 Remix NSFW High-Noise for 10-16 GB VRAM GPUs. Requires ComfyUI-GGUF node."
    },
    {
      id: "wan22-remix-nsfw-low-gguf-q4",
      name: "Wan 2.2 Remix NSFW Low-Noise (GGUF Q4_K_M)",
      size: "9.0 GB",
      vram: "10+ GB",
      folder: "diffusion_models",
      filename: "wan22RemixT2VI2V_i2vLownoiseV08_Q4_K_M.gguf",
      url: "https://huggingface.co/BigDannyPt/Wan-2.2-Remix-GGUF/resolve/main/I2V/v0.8/Low/wan22RemixT2VI2V_i2vLownoiseV08_Q4_K_M.gguf",
      tag: "NSFW / Low-VRAM GGUF / Low-Noise",
      description: "GGUF Q4_K_M quantization of Wan 2.2 Remix NSFW Low-Noise companion model. Requires ComfyUI-GGUF node."
    },
    {
      id: "wan22-vace-nsfw-high-gguf-q4",
      name: "Wan 2.2 VACE A14B NSFW Merge High (GGUF Q4_K_M)",
      size: "10.8 GB",
      vram: "12+ GB",
      folder: "diffusion_models",
      filename: "Wan2.2-VACE-Fun-A14B-NSFW_Merge-Q4_K_M-high.gguf",
      url: "https://huggingface.co/PineAmbassador/Wan2.2-VACE-Fun-A14B-NSFW_Merge/resolve/main/high_noise/Wan2.2-VACE-Fun-A14B-NSFW_Merge-Q4_K_M-high.gguf",
      tag: "NSFW / VACE GGUF",
      description: "Wan 2.2 VACE Fun A14B NSFW Merge (Q4_K_M high-noise GGUF). Requires ComfyUI-GGUF node."
    },
    {
      id: "wan21-nsfw-lora-14b",
      name: "NSFW Wan 2.1 14B LoRA (e15)",
      size: "1.2 GB",
      vram: "8+ GB",
      folder: "loras",
      filename: "nsfw_lora_wan_14b_e15.safetensors",
      url: "https://huggingface.co/NSFW-API/NSFW_Wan_14b/resolve/main/nsfw_lora_wan_14b_e15.safetensors",
      tag: "NSFW LoRA / Wan 2.1",
      description: "Popular NSFW LoRA for Wan 2.1 14B. Select it in Video Studio's LoRA dropdown alongside a Wan diffusion model."
    },
    {
      id: "wan22-i2v-general-nsfw-lora-h",
      name: "Wan 2.2 I2V General NSFW LoRA (High-Noise)",
      size: "585 MB",
      vram: "8+ GB",
      folder: "loras",
      filename: "NSFW-22-H-e8.safetensors",
      url: "https://huggingface.co/lopi999/Wan2.2-I2V_General-NSFW-LoRA/resolve/main/NSFW-22-H-e8.safetensors",
      tag: "NSFW LoRA / Wan 2.2 High",
      description: "General NSFW LoRA (High-Noise) for Wan 2.2 I2V workflows. Selectable in Video Studio's LoRA dropdown."
    },
    {
      id: "wan22-i2v-general-nsfw-lora-l",
      name: "Wan 2.2 I2V General NSFW LoRA (Low-Noise)",
      size: "585 MB",
      vram: "8+ GB",
      folder: "loras",
      filename: "NSFW-22-L-e8.safetensors",
      url: "https://huggingface.co/lopi999/Wan2.2-I2V_General-NSFW-LoRA/resolve/main/NSFW-22-L-e8.safetensors",
      tag: "NSFW LoRA / Wan 2.2 Low",
      description: "General NSFW LoRA (Low-Noise) companion for Wan 2.2 I2V workflows. Selectable in Video Studio's LoRA dropdown."
    }
  ]
};
