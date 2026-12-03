import test from "node:test";
import assert from "node:assert/strict";

import { OllamaClient } from "../lib/ollamaClient.js";

const originalFetch = globalThis.fetch;

test.afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("constructor normalizes scheme-less and wildcard Ollama hosts", () => {
  assert.equal(new OllamaClient("0.0.0.0:11435").baseUrl, "http://127.0.0.1:11435");
  assert.equal(new OllamaClient("http://127.0.0.1:11435/").baseUrl, "http://127.0.0.1:11435");
});

test("getStatus maps Ollama model metadata", async () => {
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "http://127.0.0.1:11435/api/tags");
    assert.ok(options.signal);
    return new Response(JSON.stringify({
      models: [{
        name: "llama3.1:8b",
        size: 4294967296,
        modified_at: "2026-01-02T03:04:05Z",
        details: { family: "llama", parameter_size: "8B" }
      }]
    }));
  };

  const status = await new OllamaClient("127.0.0.1:11435").getStatus();

  assert.deepEqual(status, {
    running: true,
    models: [{
      name: "llama3.1:8b",
      size: 4294967296,
      sizeGB: 4,
      modifiedAt: "2026-01-02T03:04:05Z",
      family: "llama",
      parameterSize: "8B"
    }]
  });
});

test("getStatus reports a stopped Ollama service", async () => {
  globalThis.fetch = async () => {
    throw new Error("connection refused");
  };

  assert.deepEqual(
    await new OllamaClient("127.0.0.1:11435").getStatus(),
    { running: false, models: [] }
  );
});

test("enhancePrompt returns parsed structured output", async () => {
  let requestBody;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "http://127.0.0.1:11435/api/chat");
    requestBody = JSON.parse(options.body);
    return new Response(JSON.stringify({
      message: {
        content: JSON.stringify({
          prompt: "cinematic moonlit forest",
          negative_prompt: "blurry, text"
        })
      }
    }));
  };

  const result = await new OllamaClient("127.0.0.1:11435").enhancePrompt({
    model: "llama3.1:8b",
    idea: "forest at night",
    target: "image"
  });

  assert.equal(requestBody.model, "llama3.1:8b");
  assert.equal(requestBody.stream, false);
  assert.equal(requestBody.format, "json");
  assert.match(requestBody.messages[0].content, /AI image prompt engineer/);
  assert.deepEqual(result, {
    prompt: "cinematic moonlit forest",
    negative_prompt: "blurry, text"
  });
});

test("enhancePrompt preserves the idea when the model returns plain text", async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({
    message: { content: "an expressive plain-text prompt" }
  }));

  const result = await new OllamaClient("127.0.0.1:11435").enhancePrompt({
    model: "llama3.1:8b",
    idea: "original idea"
  });

  assert.deepEqual(result, {
    prompt: "an expressive plain-text prompt",
    negative_prompt: "blurry, low quality, watermark, deformed"
  });
});

test("streamChat forwards Ollama lines as SSE and forces streaming", async () => {
  let requestBody;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "http://127.0.0.1:11435/api/chat");
    requestBody = JSON.parse(options.body);
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"message":"one"}\n{"message":'));
        controller.enqueue(new TextEncoder().encode('"two"}\n'));
        controller.close();
      }
    }));
  };

  const response = createMockResponse();
  await new OllamaClient("127.0.0.1:11435").streamChat(
    { model: "llama3.1:8b", messages: [], stream: false },
    response
  );

  assert.equal(requestBody.stream, true);
  assert.equal(response.status, 200);
  assert.deepEqual(response.headers, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive"
  });
  assert.equal(
    response.chunks.join(""),
    'data: {"message":"one"}\n\ndata: {"message":"two"}\n\n'
  );
  assert.equal(response.ended, true);
});

function createMockResponse() {
  return {
    status: undefined,
    headers: undefined,
    chunks: [],
    ended: false,
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
    },
    write(chunk) {
      this.chunks.push(chunk);
    },
    end(chunk) {
      if (chunk) this.chunks.push(chunk);
      this.ended = true;
    }
  };
}
