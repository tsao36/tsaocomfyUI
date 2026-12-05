export function classifyVae(name = "") {
  const n = String(name || "").toLowerCase();
  if (!n) return "";
  if (/wan[\s._-]*2[._-]?2/.test(n)) return "wan22";
  if (/wan[\s._-]*2[._-]?1|\bwan\b|^wan/.test(n)) return "wan21";
  if (/sdxl|xl[\s._-]?vae/.test(n)) return "sdxl";
  if (/sd[\s._-]*1[._-]?5|vae[-_]?ft[-_]?mse|840000/.test(n)) return "sd15";
  return "image";
}

export function classifyTextEncoder(name = "") {
  const n = String(name || "").toLowerCase();
  if (!n) return "";
  if (/umt5/.test(n)) return "wan";
  if (/t5[\s._-]?xxl/.test(n)) return "ltxv";
  return "other";
}

export function describeVideoModel(name = "", engine = "wan21") {
  if (engine === "svd") {
    return { family: "svd", version: "svd", size: "any", stage: "any", requiredVae: "", requiredClip: "" };
  }
  if (engine === "ltxv") {
    return { family: "ltxv", version: "ltxv", size: "any", stage: "any", requiredVae: "", requiredClip: "ltxv" };
  }

  const n = String(name || "").toLowerCase();
  const isWan22 = /wan[\s._-]*2[._-]?2|wan22/.test(n);
  const version = isWan22 ? "wan22" : "wan21";
  let size = "14b";
  if (/1[._-]?3b/.test(n)) size = "1.3b";
  else if (/\b5b\b|ti2v[\s._-]*5b/.test(n)) size = "5b";
  else if (/14b/.test(n)) size = "14b";

  let stage = "any";
  if (/high[\s._-]?noise|highnoise|[-_]high([-_.]|$)|[-_]h([-_.]|$)/.test(n)) stage = "high";
  else if (/low[\s._-]?noise|lownoise|[-_]low([-_.]|$)|[-_]l([-_.]|$)/.test(n)) stage = "low";

  const isWan22_5B = version === "wan22" && size === "5b";
  return {
    family: isWan22_5B ? "wan22_5b" : "wan21",
    version,
    size,
    stage,
    requiredVae: isWan22_5B ? "wan22" : "wan21",
    requiredClip: "wan"
  };
}

export function classifyVideoModel(name = "", engine = "wan21") {
  return describeVideoModel(name, engine).family;
}

export function classifyImageCheckpoint(name = "") {
  const n = String(name || "").toLowerCase();
  if (!n) return "";
  if (/sdxl|sd[\s._-]?xl|pony.*xl|juggernaut.*xl|realvis.*xl|[\s._-]xl([\s._-]|$)/.test(n)) {
    return "sdxl";
  }
  return "sd15";
}

export function classifyLora(name = "") {
  const n = String(name || "").toLowerCase();
  if (!n) return { domain: "any", arch: "any", version: "any", size: "any", stage: "any" };

  if (/wan|nsfw[-_]?22|i2v|t2v/.test(n)) {
    const isWan22 = /wan[\s._-]*2[._-]?2|wan22|nsfw[-_]?22/.test(n);
    const version = isWan22 ? "wan22" : "wan21";
    let size = "any";
    if (/1[._-]?3b/.test(n)) size = "1.3b";
    else if (/\b5b\b/.test(n)) size = "5b";
    else if (/14b/.test(n) || isWan22) size = "14b";

    let stage = "any";
    if (/high[\s._-]?noise|highnoise|[-_]high([-_.]|$)|[-_]h([-_.]|$)/.test(n)) stage = "high";
    else if (/low[\s._-]?noise|lownoise|[-_]low([-_.]|$)|[-_]l([-_.]|$)/.test(n)) stage = "low";

    return { domain: "video", arch: version, version, size, stage };
  }

  let arch = "any";
  if (/sdxl|sd[\s._-]?xl|pony|[\s._-]xl([\s._-]|$)/.test(n)) arch = "sdxl";
  else if (/sd[\s._-]*1[._-]?5|sd15/.test(n)) arch = "sd15";

  return { domain: "image", arch, version: arch, size: "any", stage: "any" };
}

export function getRequiredWanVaeType(modelName = "") {
  return describeVideoModel(modelName, "wan21").requiredVae;
}

export function filterVideoVaes(vaes = [], engine = "wan21") {
  if (engine !== "wan21") return [];
  return vaes.filter((v) => classifyVae(v.name).startsWith("wan"));
}

export function filterImageVaes(vaes = []) {
  return vaes.filter((v) => !classifyVae(v.name).startsWith("wan"));
}

export function filterVideoLoras(loras = [], engine = "wan21") {
  if (engine !== "wan21") return [];
  return loras.filter((l) => classifyLora(l.name).domain === "video");
}

export function filterImageLoras(loras = []) {
  return loras.filter((l) => classifyLora(l.name).domain !== "video");
}

export function filterVideoTextEncoders(clips = [], engine = "wan21") {
  if (engine === "wan21") {
    const wanClips = clips.filter((c) => classifyTextEncoder(c.name) === "wan");
    return wanClips.length ? wanClips : clips;
  }
  if (engine === "ltxv") {
    const ltxClips = clips.filter((c) => classifyTextEncoder(c.name) === "ltxv");
    return ltxClips.length ? ltxClips : clips;
  }
  return [];
}

export function isVideoLoraCompatibleWithModel(loraName = "", modelName = "", engine = "wan21") {
  if (!loraName) return true;
  if (engine !== "wan21") return false;
  const lora = classifyLora(loraName);
  if (lora.domain !== "video") return false;
  if (!modelName) return true;

  const model = describeVideoModel(modelName, engine);
  if (lora.size !== "any" && model.size !== "any" && lora.size !== model.size) {
    return false;
  }
  if (lora.version !== "any" && model.version !== "any" && lora.version !== model.version) {
    return false;
  }
  if (lora.stage !== "any" && model.stage !== "any" && lora.stage !== model.stage) {
    return false;
  }
  return true;
}

export function isImageLoraCompatibleWithCheckpoint(loraName = "", checkpointName = "") {
  if (!loraName) return true;
  const lora = classifyLora(loraName);
  if (lora.domain === "video") return false;
  if (!checkpointName || lora.arch === "any") return true;
  return classifyImageCheckpoint(checkpointName) === lora.arch;
}

/**
 * Bidirectionally resolves mandatory Video Model <-> Video VAE <-> Text Encoder <-> Video LoRA pairings.
 */
export function resolveVideoSelection({
  engine = "wan21",
  model = "",
  vae = "",
  textEncoder = "",
  lora = "",
  changedField = "init",
  models = [],
  vaes = [],
  clips = [],
  loras = []
}) {
  const changes = [];
  const warnings = [];
  let nextModel = model;
  let nextVae = vae;
  let nextClip = textEncoder;
  let nextLora = lora;

  const hasName = (list, name) => Boolean(name && list.some((item) => item.name === name));

  if (!hasName(models, nextModel)) {
    nextModel = models[0]?.name || "";
  }

  if (engine === "svd") {
    return { model: nextModel, vae: "", textEncoder: "", lora: "", changes, warnings };
  }

  if (engine === "ltxv") {
    const compatibleClips = filterVideoTextEncoders(clips, "ltxv");
    if (!hasName(compatibleClips, nextClip)) {
      const picked = compatibleClips[0]?.name || "";
      if (picked && picked !== nextClip) {
        changes.push({ field: "textEncoder", value: picked, reason: "LTX-Video requires T5-XXL text encoder" });
      }
      nextClip = picked;
    }
    return { model: nextModel, vae: "", textEncoder: nextClip, lora: "", changes, warnings };
  }

  // Wan 2.1 / Wan 2.2 engine
  const wanVaes = filterVideoVaes(vaes, "wan21");
  const wanClips = filterVideoTextEncoders(clips, "wan21");
  const wanLoras = filterVideoLoras(loras, "wan21");

  if (!hasName(wanLoras, nextLora)) {
    nextLora = "";
  }

  if (!hasName(wanClips, nextClip)) {
    const pickedClip = wanClips[0]?.name || "";
    if (pickedClip && pickedClip !== nextClip) {
      changes.push({ field: "textEncoder", value: pickedClip, reason: "Wan models require UMT5-XXL text encoder" });
    }
    nextClip = pickedClip;
  }

  const syncVaeToModel = () => {
    const requiredVaeType = nextModel ? getRequiredWanVaeType(nextModel) : "wan21";
    const currentVaeType = hasName(wanVaes, nextVae) ? classifyVae(nextVae) : "";
    if (currentVaeType !== requiredVaeType) {
      const exactVae = wanVaes.find((v) => classifyVae(v.name) === requiredVaeType);
      const fallbackVae = exactVae || wanVaes[0] || null;
      const pickedVae = fallbackVae?.name || "";
      if (pickedVae !== nextVae) {
        if (pickedVae) {
          changes.push({
            field: "vae",
            value: pickedVae,
            reason: `${nextModel || "Wan model"} requires ${pickedVae}`
          });
        }
        nextVae = pickedVae;
      }
    }
  };

  const syncLoraToModel = () => {
    if (nextLora && !isVideoLoraCompatibleWithModel(nextLora, nextModel, "wan21")) {
      changes.push({
        field: "lora",
        value: "",
        reason: `Cleared incompatible LoRA ${nextLora} for ${nextModel}`
      });
      nextLora = "";
    }
  };

  if (changedField === "vae" && hasName(wanVaes, nextVae)) {
    const vaeType = classifyVae(nextVae);
    const desiredModelFamily = vaeType === "wan22" ? "wan22_5b" : "wan21";
    const currentFamily = nextModel ? classifyVideoModel(nextModel, "wan21") : "";
    if (currentFamily !== desiredModelFamily) {
      const matchingModel = models.find((m) => classifyVideoModel(m.name, "wan21") === desiredModelFamily);
      if (matchingModel) {
        nextModel = matchingModel.name;
        changes.push({
          field: "model",
          value: matchingModel.name,
          reason: `${nextVae} pairs with ${matchingModel.name}`
        });
      }
    }
    syncLoraToModel();
  } else if (changedField === "lora" && nextLora) {
    if (!isVideoLoraCompatibleWithModel(nextLora, nextModel, "wan21")) {
      const matchingModel = models.find((m) => isVideoLoraCompatibleWithModel(nextLora, m.name, "wan21"));
      if (matchingModel) {
        nextModel = matchingModel.name;
        changes.push({
          field: "model",
          value: matchingModel.name,
          reason: `${nextLora} pairs with ${matchingModel.name}`
        });
      } else {
        const loraInfo = classifyLora(nextLora);
        warnings.push(
          `No compatible ${loraInfo.version.toUpperCase()} ${loraInfo.size !== "any" ? loraInfo.size.toUpperCase() + " " : ""}model is installed for LoRA "${nextLora}".`
        );
      }
    }
    syncVaeToModel();
  } else {
    syncVaeToModel();
    syncLoraToModel();
  }

  return { model: nextModel, vae: nextVae, textEncoder: nextClip, lora: nextLora, changes, warnings };
}

/**
 * Bidirectionally resolves Image Checkpoint <-> Image VAE <-> Image LoRA compatibility.
 * Empty string ("") for VAE means "Baked-in VAE" and for LoRA means "None".
 */
export function resolveImageSelection({
  checkpoint = "",
  vae = "",
  lora = "",
  changedField = "init",
  checkpoints = [],
  vaes = [],
  loras = []
}) {
  const changes = [];
  const warnings = [];
  const imageVaes = filterImageVaes(vaes);
  const imageLoras = filterImageLoras(loras);
  const hasName = (list, name) => Boolean(name && list.some((item) => item.name === name));

  let nextCheckpoint = hasName(checkpoints, checkpoint) ? checkpoint : checkpoints[0]?.name || "";
  let nextVae = vae === "" || hasName(imageVaes, vae) ? vae : "";
  let nextLora = lora === "" || hasName(imageLoras, lora) ? lora : "";

  const isVaeCompatible = (ckptName, vaeName) => {
    if (!vaeName || !ckptName) return true;
    const ckptType = classifyImageCheckpoint(ckptName);
    const vaeType = classifyVae(vaeName);
    if (vaeType === "image") return true;
    return ckptType === vaeType;
  };

  const syncVaeToCheckpoint = () => {
    if (nextVae && !isVaeCompatible(nextCheckpoint, nextVae)) {
      const ckptType = classifyImageCheckpoint(nextCheckpoint);
      const matchingVae = imageVaes.find((v) => classifyVae(v.name) === ckptType);
      nextVae = matchingVae ? matchingVae.name : "";
      changes.push({
        field: "vae",
        value: nextVae,
        reason: nextVae
          ? `${nextCheckpoint} pairs with ${nextVae}`
          : `Switched to Baked-in VAE for ${nextCheckpoint}`
      });
    }
  };

  const syncLoraToCheckpoint = () => {
    if (nextLora && !isImageLoraCompatibleWithCheckpoint(nextLora, nextCheckpoint)) {
      changes.push({
        field: "lora",
        value: "",
        reason: `Cleared incompatible LoRA ${nextLora} for ${nextCheckpoint}`
      });
      nextLora = "";
    }
  };

  if (changedField === "vae" && nextVae) {
    if (!isVaeCompatible(nextCheckpoint, nextVae)) {
      const vaeType = classifyVae(nextVae);
      const matchingCkpt = checkpoints.find((c) => classifyImageCheckpoint(c.name) === vaeType);
      if (matchingCkpt) {
        nextCheckpoint = matchingCkpt.name;
        changes.push({
          field: "checkpoint",
          value: matchingCkpt.name,
          reason: `${nextVae} pairs with ${matchingCkpt.name}`
        });
      }
    }
    syncLoraToCheckpoint();
  } else if (changedField === "lora" && nextLora) {
    if (!isImageLoraCompatibleWithCheckpoint(nextLora, nextCheckpoint)) {
      const matchingCkpt = checkpoints.find((c) => isImageLoraCompatibleWithCheckpoint(nextLora, c.name));
      if (matchingCkpt) {
        nextCheckpoint = matchingCkpt.name;
        changes.push({
          field: "checkpoint",
          value: matchingCkpt.name,
          reason: `${nextLora} pairs with ${matchingCkpt.name}`
        });
      } else {
        const loraInfo = classifyLora(nextLora);
        warnings.push(`No compatible ${loraInfo.arch.toUpperCase()} checkpoint is installed for LoRA "${nextLora}".`);
      }
    }
    syncVaeToCheckpoint();
  } else {
    syncVaeToCheckpoint();
    syncLoraToCheckpoint();
  }

  return { checkpoint: nextCheckpoint, vae: nextVae, lora: nextLora, changes, warnings };
}

export function validateVideoPairing({ engine = "wan21", model = "", vae = "", textEncoder = "", lora = "" }) {
  if (engine === "ltxv") {
    if (textEncoder && classifyTextEncoder(textEncoder) === "wan") {
      return `LTX-Video requires a T5-XXL text encoder, not Wan UMT5 ("${textEncoder}").`;
    }
    return null;
  }
  if (engine !== "wan21") return null;

  if (!vae) {
    return "Wan video models require a Wan VAE (e.g. wan_2.1_vae.safetensors).";
  }
  const vaeType = classifyVae(vae);
  if (!vaeType.startsWith("wan")) {
    return `Selected VAE "${vae}" is not a Wan video VAE and will fail with a channel mismatch. Please select wan_2.1_vae.safetensors (or wan2.2_vae.safetensors for Wan 2.2 5B).`;
  }
  const requiredVaeType = getRequiredWanVaeType(model);
  if (vaeType !== requiredVaeType) {
    const expectedLabel = requiredVaeType === "wan22" ? "Wan 2.2 VAE (wan2.2_vae.safetensors)" : "Wan 2.1 VAE (wan_2.1_vae.safetensors)";
    return `Model "${model}" requires ${expectedLabel}, which does not match selected VAE "${vae}".`;
  }
  if (textEncoder && classifyTextEncoder(textEncoder) === "ltxv") {
    return `Wan video models require a UMT5-XXL text encoder, not T5-XXL ("${textEncoder}").`;
  }
  if (lora && !isVideoLoraCompatibleWithModel(lora, model, engine)) {
    return `Selected LoRA "${lora}" is incompatible with video model "${model}". Clear the LoRA or switch to a matching model.`;
  }
  return null;
}

export function validateImagePairing({ checkpoint = "", vae = "", lora = "" }) {
  if (vae) {
    const vaeType = classifyVae(vae);
    if (vaeType.startsWith("wan")) {
      return `Wan video VAE "${vae}" cannot be used with image checkpoints. Select Baked-in VAE or an image VAE instead.`;
    }
    if (checkpoint && (vaeType === "sdxl" || vaeType === "sd15")) {
      const ckptType = classifyImageCheckpoint(checkpoint);
      if (ckptType !== vaeType) {
        return `Selected VAE "${vae}" (${vaeType.toUpperCase()}) is incompatible with checkpoint "${checkpoint}" (${ckptType.toUpperCase()}).`;
      }
    }
  }
  if (lora && !isImageLoraCompatibleWithCheckpoint(lora, checkpoint)) {
    const loraInfo = classifyLora(lora);
    if (loraInfo.domain === "video") {
      return `Wan video LoRA "${lora}" cannot be used with image checkpoints.`;
    }
    return `Selected LoRA "${lora}" (${loraInfo.arch.toUpperCase()}) is incompatible with checkpoint "${checkpoint}".`;
  }
  return null;
}
