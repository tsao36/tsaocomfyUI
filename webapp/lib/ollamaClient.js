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
