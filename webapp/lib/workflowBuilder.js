import { describeVideoModel } from "../public/modelPairing.js";

export function buildImageWorkflow(params) {
  const {
    checkpoint,
    vae = "",
    lora = "",
    loraStrength = 0.8,
    prompt = "masterpiece, best quality, cinematic lighting",
    negativePrompt = "blurry, low quality, watermark, text, deformed",
    width = 1024,
    height = 1024,
    steps = 25,
    cfg = 7.0,
    sampler = "dpmpp_2m",
    scheduler = "karras",
    seed = Math.floor(Math.random() * 2147483647),
    batchSize = 1,
    mode = "txt2img",
    inputImage = "",
    denoise = 0.72
  } = params;

  const workflow = {
    "1": {
      class_type: "CheckpointLoaderSimple",
      inputs: { ckpt_name: checkpoint }
    },
    "2": {
      class_type: "CLIPTextEncode",
      inputs: {
        text: prompt,
        clip: ["1", 1]
      }
    },
    "3": {
      class_type: "CLIPTextEncode",
      inputs: {
        text: negativePrompt,
        clip: ["1", 1]
      }
    },
    "5": {
      class_type: "KSampler",
      inputs: {
        seed: Number(seed),
        steps: Number(steps),
        cfg: Number(cfg),
        sampler_name: sampler,
        scheduler,
        denoise: mode === "img2img" ? Number(denoise) : 1.0,
        model: ["1", 0],
        positive: ["2", 0],
        negative: ["3", 0],
        latent_image: ["4", 0]
      }
    },
    "6": {
      class_type: "VAEDecodeTiled",
      inputs: {
        samples: ["5", 0],
        vae: ["1", 2],
        tile_size: 512,
        overlap: 64,
        temporal_size: 64,
        temporal_overlap: 8
      }
    },
    "7": {
      class_type: "SaveImage",
      inputs: {
        filename_prefix: "studio_img",
        images: ["6", 0]
      }
    }
  };

  if (vae) {
    workflow["8"] = {
      class_type: "VAELoader",
      inputs: { vae_name: vae }
    };
    workflow["6"].inputs.vae = ["8", 0];
  }

  if (lora) {
    workflow["9"] = {
      class_type: "LoraLoader",
      inputs: {
        lora_name: lora,
        strength_model: Number(loraStrength),
        strength_clip: Number(loraStrength),
        model: ["1", 0],
        clip: ["1", 1]
      }
    };
    workflow["2"].inputs.clip = ["9", 1];
    workflow["3"].inputs.clip = ["9", 1];
    workflow["5"].inputs.model = ["9", 0];
  }

  if (mode === "img2img" && inputImage) {
    workflow["10"] = {
      class_type: "LoadImage",
      inputs: { image: inputImage }
    };
    workflow["11"] = {
      class_type: "ImageScale",
      inputs: {
        image: ["10", 0],
        upscale_method: "lanczos",
        width: Number(width),
        height: Number(height),
        crop: "center"
      }
    };
    workflow["4"] = {
      class_type: "VAEEncodeTiled",
      inputs: {
        pixels: ["11", 0],
        vae: vae ? ["8", 0] : ["1", 2],
        tile_size: 512,
        overlap: 64,
        temporal_size: 64,
        temporal_overlap: 8
      }
    };
  } else {
    workflow["4"] = {
      class_type: "EmptyLatentImage",
      inputs: {
        width: Number(width),
        height: Number(height),
        batch_size: Number(batchSize)
      }
    };
  }

  return workflow;
}

export function buildVideoWorkflow(params) {
  const {
    engine = "wan21", // wan21 | ltxv | svd
    model,
    vae = "",
    textEncoder = "",
    lora = "",
    loraStrength = 0.8,
    prompt = "cinematic smooth motion, high detail, 4k",
    negativePrompt = "static, blurry, distorted, watermark, low quality",
    width = 832,
    height = 480,
    frames = 33,
    fps = 16,
    steps = 20,
    cfg = 6.0,
    sampler = "uni_pc",
    scheduler = "simple",
    seed = Math.floor(Math.random() * 2147483647),
    inputImage = "",
    motionBucketId = 127,
    filenamePrefix = "",
    imageStrength = 1.0
  } = params;

  if (engine === "svd") {
    return {
      "1": {
        class_type: "ImageOnlyCheckpointLoader",
        inputs: { ckpt_name: model }
      },
      "2": {
        class_type: "LoadImage",
        inputs: { image: inputImage }
      },
      "3": {
        class_type: "SVD_img2vid_Conditioning",
        inputs: {
          clip_vision: ["1", 1],
          init_image: ["2", 0],
          vae: ["1", 2],
          width: Number(width),
          height: Number(height),
          video_frames: Number(frames),
          motion_bucket_id: Number(motionBucketId),
          fps: Number(fps),
          augmentation_level: 0.0
        }
      },
      "4": {
        class_type: "VideoLinearCFGGuidance",
        inputs: {
          model: ["1", 0],
          min_cfg: 1.0
        }
      },
      "5": {
        class_type: "KSampler",
        inputs: {
          seed: Number(seed),
          steps: Number(steps),
          cfg: Number(cfg),
          sampler_name: "euler",
          scheduler: "karras",
          denoise: 1.0,
          model: ["4", 0],
          positive: ["3", 0],
          negative: ["3", 1],
          latent_image: ["3", 2]
        }
      },
      "6": {
        class_type: "VAEDecode",
        inputs: {
          samples: ["5", 0],
          vae: ["1", 2]
        }
      },
      "7": {
        class_type: "SaveAnimatedWEBP",
        inputs: {
          filename_prefix: filenamePrefix || "studio_vid_svd",
          fps: Number(fps),
          lossless: false,
          quality: 85,
          method: "default",
          images: ["6", 0]
        }
      }
    };
  }

  if (engine === "ltxv") {
    const ltxWorkflow = {
      "1": {
        class_type: "CheckpointLoaderSimple",
        inputs: { ckpt_name: model }
      },
      "2": {
        class_type: "CLIPLoader",
        inputs: {
          clip_name: textEncoder,
          type: "ltxv"
        }
      },
      "3": {
        class_type: "CLIPTextEncode",
        inputs: { text: prompt, clip: ["2", 0] }
      },
      "4": {
        class_type: "CLIPTextEncode",
        inputs: { text: negativePrompt, clip: ["2", 0] }
      },
      "5": {
        class_type: "LTXVConditioning",
        inputs: {
          positive: ["3", 0],
          negative: ["4", 0],
          frame_rate: Number(fps)
        }
      },
      "6": {
        class_type: "EmptyLTXVLatentVideo",
        inputs: {
          width: Number(width),
          height: Number(height),
          length: Number(frames),
          batch_size: 1
        }
      },
      "7": {
        class_type: "KSampler",
        inputs: {
          seed: Number(seed),
          steps: Number(steps),
          cfg: Number(cfg),
          sampler_name: "euler",
          scheduler: "normal",
          denoise: 1.0,
          model: ["1", 0],
          positive: ["5", 0],
          negative: ["5", 1],
          latent_image: ["6", 0]
        }
      },
      "8": {
        class_type: "VAEDecode",
        inputs: {
          samples: ["7", 0],
          vae: ["1", 2]
        }
      },
      "9": {
        class_type: "SaveAnimatedWEBP",
        inputs: {
          filename_prefix: filenamePrefix || "studio_vid_ltx",
          fps: Number(fps),
          lossless: false,
          quality: 85,
          method: "default",
          images: ["8", 0]
        }
      }
    };

    if (inputImage) {
      ltxWorkflow["10"] = {
        class_type: "LoadImage",
        inputs: { image: inputImage }
      };
      ltxWorkflow["6"] = {
        class_type: "LTXVImgToVideo",
        inputs: {
          positive: ["5", 0],
          negative: ["5", 1],
          vae: ["1", 2],
          image: ["10", 0],
          width: Number(width),
          height: Number(height),
          length: Number(frames),
          batch_size: 1,
          strength: Number(imageStrength ?? 1.0)
        }
      };
      ltxWorkflow["7"].inputs.positive = ["6", 0];
      ltxWorkflow["7"].inputs.negative = ["6", 1];
      ltxWorkflow["7"].inputs.latent_image = ["6", 2];
    }

    return ltxWorkflow;
  }

  // Default: Wan 2.1 / Wan 2.2 Text-to-Video (1.3B / 5B / 14B)
  const isGgufModel = typeof model === "string" && model.toLowerCase().endsWith(".gguf");
  const isGgufTextEncoder = typeof textEncoder === "string" && textEncoder.toLowerCase().endsWith(".gguf");
  const workflow = {
    "1": isGgufModel
      ? {
          class_type: "UnetLoaderGGUF",
          inputs: {
            unet_name: model
          }
        }
      : {
          class_type: "UNETLoader",
          inputs: {
            unet_name: model,
            weight_dtype: "default"
          }
        },
    "2": {
      class_type: isGgufTextEncoder ? "CLIPLoaderGGUF" : "CLIPLoader",
      inputs: {
        clip_name: textEncoder,
        type: "wan"
      }
    },
    "3": {
      class_type: "VAELoader",
      inputs: {
        vae_name: vae
      }
    },
    "4": {
      class_type: "CLIPTextEncode",
      inputs: { text: prompt, clip: ["2", 0] }
    },
    "5": {
      class_type: "CLIPTextEncode",
      inputs: { text: negativePrompt, clip: ["2", 0] }
    },
    "6": {
      class_type: "EmptyHunyuanLatentVideo",
      inputs: {
        width: Number(width),
        height: Number(height),
        length: Number(frames),
        batch_size: 1
      }
    },
    "7": {
      class_type: "ModelSamplingSD3",
      inputs: {
        model: ["1", 0],
        shift: 8.0
      }
    },
    "8": {
      class_type: "KSampler",
      inputs: {
        seed: Number(seed),
        steps: Number(steps),
        cfg: Number(cfg),
        sampler_name: sampler,
        scheduler,
        denoise: 1.0,
        model: ["7", 0],
        positive: ["4", 0],
        negative: ["5", 0],
        latent_image: ["6", 0]
      }
    },
    "9": {
      class_type: "VAEDecode",
      inputs: {
        samples: ["8", 0],
        vae: ["3", 0]
      }
    },
    "10": {
      class_type: "SaveAnimatedWEBP",
      inputs: {
        filename_prefix: filenamePrefix || "studio_vid_wan",
        fps: Number(fps),
        lossless: false,
        quality: 85,
        method: "default",
        images: ["9", 0]
      }
    }
  };

  if (inputImage) {
    const modelInfo = describeVideoModel(model, "wan21");
    workflow["12"] = {
      class_type: "LoadImage",
      inputs: { image: inputImage }
    };
    if (modelInfo.family === "wan22_5b") {
      workflow["6"] = {
        class_type: "Wan22ImageToVideoLatent",
        inputs: {
          vae: ["3", 0],
          width: Number(width),
          height: Number(height),
          length: Number(frames),
          batch_size: 1,
          start_image: ["12", 0]
        }
      };
      workflow["8"].inputs.latent_image = ["6", 0];
    } else {
      workflow["6"] = {
        class_type: "WanImageToVideo",
        inputs: {
          positive: ["4", 0],
          negative: ["5", 0],
          vae: ["3", 0],
          width: Number(width),
          height: Number(height),
          length: Number(frames),
          batch_size: 1,
          start_image: ["12", 0]
        }
      };
      workflow["8"].inputs.positive = ["6", 0];
      workflow["8"].inputs.negative = ["6", 1];
      workflow["8"].inputs.latent_image = ["6", 2];
    }
  }

  if (lora) {
    workflow["11"] = {
      class_type: "LoraLoaderModelOnly",
      inputs: {
        lora_name: lora,
        strength_model: Number(loraStrength),
        model: ["1", 0]
      }
    };
    workflow["7"].inputs.model = ["11", 0];
  }

  return workflow;
}

export function buildLipSyncWorkflow(params) {
  const {
    engine = "latentsync", // latentsync | musetalk
    inputVideo,
    inputAudio,
    fps = 25,
    seed = Math.floor(Math.random() * 2147483647),
    lipsExpression = 1.5,
    inferenceSteps = 20,
    lengthMode = "loop_to_audio", // normal | pingpong | loop_to_audio
    batchSize = 8,
    bboxShift = 0,
    vae = "sd-vae-ft-mse.safetensors"
  } = params;

  const targetFps = engine === "latentsync" ? 25 : Number(fps || 25);

  const workflow = {
    "1": {
      class_type: "VHS_LoadVideo",
      inputs: {
        video: inputVideo,
        force_rate: targetFps,
        custom_width: 0,
        custom_height: 0,
        frame_load_cap: 0,
        skip_first_frames: 0,
        select_every_nth: 1
      }
    },
    "2": {
      class_type: "LoadAudio",
      inputs: {
        audio: inputAudio
      }
    }
  };

  if (engine === "musetalk") {
    workflow["3"] = {
      class_type: "UNETLoader_MuseTalk",
      inputs: {}
    };
    workflow["4"] = {
      class_type: "VAELoader",
      inputs: {
        vae_name: vae || "sd-vae-ft-mse.safetensors"
      }
    };
    workflow["5"] = {
      class_type: "MuseTalkAutoLipSync",
      inputs: {
        model: ["3", 0],
        vae: ["4", 0],
        images: ["1", 0],
        audio: ["2", 0],
        fps: targetFps,
        batch_size: Number(batchSize || 8),
        bbox_shift: Number(bboxShift || 0)
      }
    };
    workflow["6"] = {
      class_type: "VHS_VideoCombine",
      inputs: {
        images: ["5", 0],
        audio: ["5", 1],
        frame_rate: targetFps,
        loop_count: 0,
        filename_prefix: "studio_lipsync_musetalk",
        format: "video/h264-mp4",
        pingpong: false,
        save_output: true
      }
    };
    return workflow;
  }

  // Default: LatentSync 1.6
  workflow["3"] = {
    class_type: "VideoLengthAdjuster",
    inputs: {
      images: ["1", 0],
      audio: ["2", 0],
      mode: lengthMode || "loop_to_audio",
      fps: 25.0,
      silent_padding_sec: 0.5
    }
  };
  workflow["4"] = {
    class_type: "LatentSyncNode",
    inputs: {
      images: ["3", 0],
      audio: ["3", 1],
      seed: Number(seed),
      lips_expression: Number(lipsExpression || 1.5),
      inference_steps: Number(inferenceSteps || 20)
    }
  };
  workflow["5"] = {
    class_type: "VHS_VideoCombine",
    inputs: {
      images: ["4", 0],
      audio: ["4", 1],
      frame_rate: 25,
      loop_count: 0,
      filename_prefix: "studio_lipsync_latentsync",
      format: "video/h264-mp4",
      pingpong: false,
      save_output: true
    }
  };
  return workflow;
}
