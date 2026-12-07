export class OllamaClient {
  constructor(baseUrl = process.env.OLLAMA_BASE_URL || process.env.OLLAMA_HOST || "http://127.0.0.1:11434") {
    const normalized = /^[a-z][a-z\d+.-]*:\/\//i.test(baseUrl) ? baseUrl : `http://${baseUrl}`;
    const url = new URL(normalized);
    if (url.hostname === "0.0.0.0" || url.hostname === "::") {
      url.hostname = "127.0.0.1";
    }
    this.baseUrl = url.toString().replace(/\/$/, "");
  }

  async getStatus() {
    try {
      const res = await fetch(`${this.baseUrl}/api/tags`, { signal: AbortSignal.timeout(2500) });
      if (!res.ok) return { running: false, models: [] };
      const data = await res.json();
      return {
        running: true,
        models: (data.models || []).map((m) => ({
          name: m.name,
          size: m.size,
          sizeGB: Number((m.size / 1073741824).toFixed(2)),
          modifiedAt: m.modified_at,
          family: m.details?.family || "",
          parameterSize: m.details?.parameter_size || ""
        }))
      };
    } catch {
      return { running: false, models: [] };
    }
  }

  async deleteModel(name) {
    const res = await fetch(`${this.baseUrl}/api/delete`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name })
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(txt || `HTTP ${res.status}`);
    }
    return { deleted: name };
  }

  async enhancePrompt({ model, idea, target = "image" }) {
    const sys =
      target === "video"
        ? "You are an expert uncensored AI video prompt engineer for Wan 2.1 / LTX-Video in ComfyUI. Given the user's idea, write a vivid, cinematic, motion-rich prompt describing camera movement, lighting, subject details, and atmosphere. Output ONLY JSON with keys: prompt, negative_prompt."
        : "You are an expert uncensored AI image prompt engineer for SDXL / Pony / Flux in ComfyUI. Given the user's idea, expand it into a detailed, high-quality visual prompt with lighting, composition, style, and textures, plus a clean negative prompt. Output ONLY JSON with keys: prompt, negative_prompt.";

    const res = await fetch(`${this.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        stream: false,
        format: "json",
        messages: [
          { role: "system", content: sys },
          { role: "user", content: idea }
        ]
      })
    });
    if (!res.ok) {
      throw new Error(`Ollama error ${res.status}: ${await res.text()}`);
    }
    const data = await res.json();
    const content = data.message?.content || "{}";
    try {
      const parsed = JSON.parse(content);
      return {
        prompt: parsed.prompt || idea,
        negative_prompt: parsed.negative_prompt || "blurry, low quality, watermark, deformed"
      };
    } catch {
      return {
        prompt: content.trim() || idea,
        negative_prompt: "blurry, low quality, watermark, deformed"
      };
    }
  }

  /**
   * Generates a continuous multi-clip storyboard script from a scene description.
   * Each clip is written to continue seamlessly from the previous clip's final frame.
   */
  async generateSceneScript({
    model = "",
    scene = "",
    clipCount = 3,
    clipDurationSec = 3,
    totalDurationSec = 9,
    negativePrompt = "static, blurry, distorted, low quality, watermark, flickering, sudden scene cut, teleporting"
  } = {}) {
    const cleanScene = String(scene || "").trim();
    const count = Math.max(1, Math.min(200, Math.round(Number(clipCount) || 3)));
    const perClip = Number(clipDurationSec) || 3;
    const total = Number(totalDurationSec) || Number((count * perClip).toFixed(1));
    const defaultNeg =
      negativePrompt ||
      "static, blurry, distorted, low quality, watermark, flickering, sudden scene cut, teleporting";

    if (!cleanScene) {
      throw new Error("Please enter an intended scene description first.");
    }

    // Pick a model automatically if none was explicitly provided
    let resolvedModel = String(model || "").trim();
    if (!resolvedModel) {
      const status = await this.getStatus();
      if (status.running && status.models.length > 0) {
        const preferred = status.models.find((m) => /abliterated|dolphin|uncensored/i.test(m.name));
        resolvedModel = (preferred || status.models[0]).name;
      }
    }

    if (!resolvedModel) {
      return buildFallbackSceneScript({
        scene: cleanScene,
        clipCount: count,
        clipDurationSec: perClip,
        totalDurationSec: total,
        negativePrompt: defaultNeg,
        source: "fallback"
      });
    }

    const batchSize = 10;
    const allClips = [];
    let sceneTitle = "";
    let resolvedNeg = defaultNeg;
    let ollamaSucceeded = false;

    const requestBatch = async (startIdx, endIdx, previousClip) => {
      const batchCount = endIdx - startIdx + 1;
      const sys = [
        "You are an expert uncensored AI cinematographer and video prompt engineer for Wan 2.1/2.2 and LTX-Video in ComfyUI.",
        `You are writing clips ${startIdx} through ${endIdx} (out of ${count} total continuous clips, each ~${perClip}s, total ~${total}s).`,
        "CRITICAL CONTINUITY RULES:",
        "1. The LAST frame of Clip N is used directly as the STARTING frame of Clip N+1.",
        "2. EVERY clip MUST stay in the SAME continuous world with consistent subject appearance, clothing, lighting, color palette, and environment — NO hard cuts or unrelated jumps.",
        "3. Each clip MUST explicitly continue smoothly from the ending motion/pose/camera angle of the previous clip and advance the action naturally.",
        "4. Write each clip's prompt as a vivid, motion-rich, self-contained visual prompt (2-3 sentences describing subject, motion, camera movement, and lighting).",
        `5. Output EXACTLY ${batchCount} items in the clips array, numbered ${startIdx} to ${endIdx}.`,
        'Output ONLY valid JSON with exact structure: {"title": "short scene title", "negative_prompt": "...", "clips": [{"index": 1, "title": "short beat title", "prompt": "detailed visual prompt", "transition_note": "how it flows into/from adjacent clip"}]}'
      ].join("\n");

      const prevContext = previousClip
        ? `\nPrevious clip (Clip ${previousClip.index} — "${previousClip.title}") ended with:\n${previousClip.prompt}\nContinue seamlessly from Clip ${previousClip.index}'s final frame starting at Clip ${startIdx}.`
        : "";

      const userMsg = `Intended full scene (${total}s total, ${count} continuous clips of ~${perClip}s each):\n${cleanScene}${prevContext}\n\nGenerate Clips ${startIdx} to ${endIdx} now.`;

      const res = await fetch(`${this.baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: resolvedModel,
          stream: false,
          format: "json",
          messages: [
            { role: "system", content: sys },
            { role: "user", content: userMsg }
          ]
        })
      });
      if (!res.ok) {
        throw new Error(`Ollama error ${res.status}: ${await res.text()}`);
      }
      const data = await res.json();
      const raw = data.message?.content || "{}";
      return JSON.parse(raw);
    };

    try {
      for (let start = 1; start <= count; start += batchSize) {
        const end = Math.min(count, start + batchSize - 1);
        const prevClip = allClips.length ? allClips[allClips.length - 1] : null;
        const parsed = await requestBatch(start, end, prevClip);
        ollamaSucceeded = true;
        if (!sceneTitle && typeof parsed?.title === "string" && parsed.title.trim()) {
          sceneTitle = parsed.title.trim();
        }
        if (typeof parsed?.negative_prompt === "string" && parsed.negative_prompt.trim()) {
          resolvedNeg = parsed.negative_prompt.trim();
        }
        const batchClips = Array.isArray(parsed?.clips) ? parsed.clips : [];
        const batchLen = end - start + 1;
        for (let offset = 0; offset < batchLen; offset++) {
          const item = batchClips[offset];
          allClips.push(item || {});
        }
      }

      return normalizeSceneScript(
        {
          title: sceneTitle,
          negative_prompt: resolvedNeg,
          clips: allClips
        },
        {
          scene: cleanScene,
          clipCount: count,
          clipDurationSec: perClip,
          totalDurationSec: total,
          negativePrompt: defaultNeg,
          model: resolvedModel,
          source: ollamaSucceeded ? "ollama" : "fallback"
        }
      );
    } catch {
      if (allClips.length > 0) {
        return normalizeSceneScript(
          {
            title: sceneTitle,
            negative_prompt: resolvedNeg,
            clips: allClips
          },
          {
            scene: cleanScene,
            clipCount: count,
            clipDurationSec: perClip,
            totalDurationSec: total,
            negativePrompt: defaultNeg,
            model: resolvedModel,
            source: "ollama"
          }
        );
      }
      return buildFallbackSceneScript({
        scene: cleanScene,
        clipCount: count,
        clipDurationSec: perClip,
        totalDurationSec: total,
        negativePrompt: defaultNeg,
        source: "fallback"
      });
    }
  }

  async streamChat(body, res) {
    const upstream = await fetch(`${this.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, stream: true })
    });

    if (!upstream.ok) {
      res.writeHead(upstream.status, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: await upstream.text() }));
      return;
    }

    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive"
    });

    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";
        for (const line of lines) {
          if (!line.trim()) continue;
          res.write(`data: ${line}\n\n`);
        }
      }
      if (buffer.trim()) {
        res.write(`data: ${buffer}\n\n`);
      }
    } finally {
      res.end();
    }
  }

  async streamPull(modelName, res) {
    const upstream = await fetch(`${this.baseUrl}/api/pull`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: modelName, stream: true })
    });

    if (!upstream.ok) {
      res.writeHead(upstream.status, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: await upstream.text() }));
      return;
    }

    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive"
    });

    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";
        for (const line of lines) {
          if (!line.trim()) continue;
          res.write(`data: ${line}\n\n`);
        }
      }
      if (buffer.trim()) {
        res.write(`data: ${buffer}\n\n`);
      }
    } finally {
      res.end();
    }
  }
}

export function buildFallbackSceneScript({
  scene = "",
  clipCount = 3,
  clipDurationSec = 3,
  totalDurationSec = 9,
  negativePrompt = "static, blurry, distorted, low quality, watermark, flickering, sudden scene cut",
  source = "fallback"
} = {}) {
  const cleanScene = String(scene || "").trim();
  const count = Math.max(1, Math.min(200, Math.round(Number(clipCount) || 3)));
  const clips = [];
  for (let i = 0; i < count; i++) {
    let beatTitle;
    let direction;
    let transitionNote;
    if (count === 1) {
      beatTitle = "Full Scene";
      direction = `${cleanScene}. Smooth cinematic camera movement, rich lighting, natural fluid motion, consistent details throughout.`;
      transitionNote = "Single continuous shot";
    } else if (i === 0) {
      beatTitle = "Opening Shot";
      direction = `${cleanScene}. Opening shot establishing the subject, environment, and lighting with a smooth slow push-in camera movement and natural initial motion.`;
      transitionNote = "Establishes scene; final frame anchors Clip 2";
    } else if (i === count - 1) {
      beatTitle = "Closing Shot";
      direction = `Seamless continuation from the previous frame of the same scene: ${cleanScene}. Smoothly completes the main action with cinematic lighting, consistent subject and setting, and a graceful settling camera motion.`;
      transitionNote = `Continues directly from Clip ${i}'s final frame to conclude the scene`;
    } else {
      beatTitle = `Continuation Beat ${i + 1}`;
      direction = `Seamless continuation from the previous frame of the same scene: ${cleanScene}. Advances the motion and camera smoothly (part ${i + 1} of ${count}), maintaining exact lighting, wardrobe, subject identity, and environment.`;
      transitionNote = `Bridges smoothly from Clip ${i}'s final frame into Clip ${i + 2}`;
    }
    clips.push({
      index: i + 1,
      title: beatTitle,
      prompt: direction,
      transition_note: transitionNote
    });
  }
  return {
    title: cleanScene.slice(0, 60) || "Continuous Scene",
    negative_prompt: negativePrompt,
    clips,
    clipCount: count,
    clipDurationSec: Number(clipDurationSec) || 3,
    totalDurationSec: Number(totalDurationSec) || Number((count * (Number(clipDurationSec) || 3)).toFixed(1)),
    source
  };
}

export function normalizeSceneScript(parsed, defaults = {}) {
  const fallback = buildFallbackSceneScript(defaults);
  const rawClips = Array.isArray(parsed?.clips) ? parsed.clips : [];
  const count = fallback.clipCount;
  const clips = [];

  for (let i = 0; i < count; i++) {
    const item = rawClips[i];
    const fb = fallback.clips[i];
    const promptText =
      typeof item === "string"
        ? item.trim()
        : typeof item?.prompt === "string"
        ? item.prompt.trim()
        : "";
    clips.push({
      index: i + 1,
      title: (typeof item?.title === "string" && item.title.trim()) || fb.title,
      prompt: promptText || fb.prompt,
      transition_note: (typeof item?.transition_note === "string" && item.transition_note.trim()) || fb.transition_note
    });
  }

  return {
    title: (typeof parsed?.title === "string" && parsed.title.trim()) || fallback.title,
    negative_prompt:
      (typeof parsed?.negative_prompt === "string" && parsed.negative_prompt.trim()) || fallback.negative_prompt,
    clips,
    clipCount: count,
    clipDurationSec: fallback.clipDurationSec,
    totalDurationSec: fallback.totalDurationSec,
    model: defaults.model || "",
    source: defaults.source || "ollama"
  };
}
