import test from "node:test";
import assert from "node:assert/strict";
import { ComfyProgressTracker, describeNodeStage, inferWorkflowKind } from "../lib/comfyProgress.js";
import { buildImageWorkflow, buildVideoWorkflow } from "../lib/workflowBuilder.js";

class FakeWebSocket extends EventTarget {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;

  constructor(url) {
    super();
    this.url = url;
    this.readyState = FakeWebSocket.CONNECTING;
    FakeWebSocket.instances.push(this);
  }

  open() {
    this.readyState = FakeWebSocket.OPEN;
    this.dispatchEvent(new Event("open"));
  }

  receive(payload) {
    const data = typeof payload === "string" ? payload : JSON.stringify(payload);
    this.dispatchEvent(Object.assign(new Event("message"), { data }));
  }

  receiveBinary(buf) {
    this.dispatchEvent(Object.assign(new Event("message"), { data: buf }));
  }

  close() {
    this.readyState = FakeWebSocket.CLOSED;
    this.dispatchEvent(new Event("close"));
  }
}
FakeWebSocket.instances = [];

test("describeNodeStage maps image and video workflow nodes to friendly labels", () => {
  assert.equal(describeNodeStage("CheckpointLoaderSimple", "image").label, "Loading model...");
  assert.equal(describeNodeStage("KSampler", "image").phase, "sampling");
  assert.equal(describeNodeStage("VAEDecode", "image").label, "Decoding image...");
  assert.equal(describeNodeStage("VAEDecode", "video").label, "Decoding video frames...");
  assert.equal(describeNodeStage("SaveAnimatedWEBP", "video").phase, "saving");
});

test("ComfyProgressTracker tracks image workflow lifecycle from queued to completed", async () => {
  FakeWebSocket.instances = [];
  const tracker = new ComfyProgressTracker({
    getBaseUrl: () => "http://127.0.0.1:8188",
    clientId: "test-client",
    WebSocketImpl: FakeWebSocket
  });

  const events = [];
  tracker.on("progress", (p) => events.push({ ...p }));

  const connectPromise = tracker.ensureConnected(1000);
  assert.equal(FakeWebSocket.instances.length, 1);
  const ws = FakeWebSocket.instances[0];
  assert.equal(ws.url, "ws://127.0.0.1:8188/ws?clientId=test-client");
  ws.open();
  assert.equal(await connectPromise, true);

  const workflow = buildImageWorkflow({ checkpoint: "dreamshaper.safetensors", steps: 20 });
  tracker.registerPrompt("img-1", { kind: "image", workflow });

  // Binary preview frames should be ignored safely
  ws.receiveBinary(new Uint8Array([1, 2, 3]));

  ws.receive({ type: "execution_start", data: { prompt_id: "img-1" } });
  ws.receive({ type: "executing", data: { prompt_id: "img-1", node: "1" } });
  ws.receive({ type: "executing", data: { prompt_id: "img-1", node: "5" } });
  ws.receive({ type: "progress", data: { prompt_id: "img-1", node: "5", value: 10, max: 20 } });
  ws.receive({ type: "executing", data: { prompt_id: "img-1", node: "6" } });
  ws.receive({ type: "executing", data: { prompt_id: "img-1", node: null } });

  assert.equal(events[0].phase, "queued");
  assert.equal(events[0].kind, "image");
  assert.equal(events[2].stageLabel, "Loading model...");
  assert.equal(events[4].phase, "sampling");
  assert.equal(events[4].percent, 50);
  assert.equal(events[4].step, 10);
  assert.equal(events[4].maxSteps, 20);
  assert.equal(events[4].stageLabel, "Sampling · Step 10 / 20");
  assert.equal(events[4].indeterminate, false);
  assert.equal(events[5].phase, "decoding");
  assert.equal(events[5].stageLabel, "Decoding image...");
  assert.equal(events[6].phase, "completed");
  assert.equal(events[6].percent, 100);
  assert.equal(tracker.getActiveStates().length, 0);

  tracker.close();
});

test("ComfyProgressTracker tracks video workflow progress_state and interruption", async () => {
  FakeWebSocket.instances = [];
  const tracker = new ComfyProgressTracker({
    getBaseUrl: () => "http://127.0.0.1:8188",
    WebSocketImpl: FakeWebSocket
  });

  const events = [];
  tracker.on("progress", (p) => events.push({ ...p }));

  const connectPromise = tracker.ensureConnected(1000);
  const ws = FakeWebSocket.instances[0];
  ws.open();
  await connectPromise;

  const workflow = buildVideoWorkflow({
    engine: "wan21",
    model: "wan2.1_t2v_1.3B.safetensors",
    textEncoder: "umt5_xxl_fp8.safetensors",
    vae: "wan_2.1_vae.safetensors",
    steps: 25
  });
  tracker.registerPrompt("vid-1", { kind: "video", workflow });

  ws.receive({ type: "execution_start", data: { prompt_id: "vid-1" } });
  ws.receive({
    type: "progress_state",
    data: {
      prompt_id: "vid-1",
      nodes: {
        "8": { node_id: "8", state: "running", value: 5, max: 25 }
      }
    }
  });

  const samplingEvent = events[events.length - 1];
  assert.equal(samplingEvent.kind, "video");
  assert.equal(samplingEvent.percent, 20);
  assert.equal(samplingEvent.stageLabel, "Sampling · Step 5 / 25");
  assert.equal(tracker.getActiveStates().length, 1);

  ws.receive({ type: "execution_interrupted", data: { prompt_id: "vid-1" } });
  // Follow-up executing: null must not overwrite interrupted state
  ws.receive({ type: "executing", data: { prompt_id: "vid-1", node: null } });

  const last = events[events.length - 1];
  assert.equal(last.phase, "interrupted");
  assert.equal(tracker.getActiveStates().length, 0);

  tracker.close();
});

test("ComfyProgressTracker handles execution_error cleanly", () => {
  const tracker = new ComfyProgressTracker({
    getBaseUrl: () => "http://127.0.0.1:8188",
    WebSocketImpl: FakeWebSocket
  });

  const events = [];
  tracker.on("progress", (p) => events.push({ ...p }));

  tracker.registerPrompt("err-1", { kind: "image" });
  tracker.handleMessage({
    type: "execution_error",
    data: { prompt_id: "err-1", exception_message: "CUDA out of memory" }
  });
  tracker.handleMessage({
    type: "executing",
    data: { prompt_id: "err-1", node: null }
  });

  const last = events[events.length - 1];
  assert.equal(last.phase, "error");
  assert.equal(last.error, "CUDA out of memory");
  assert.equal(tracker.getActiveStates().length, 0);
});

test("registerPrompt preserves already-running state if WS events arrive first", () => {
  const tracker = new ComfyProgressTracker({
    getBaseUrl: () => "http://127.0.0.1:8188",
    WebSocketImpl: FakeWebSocket
  });
  const workflow = buildVideoWorkflow({
    engine: "wan21",
    model: "wan2.1_t2v_1.3B.safetensors",
    textEncoder: "umt5.safetensors",
    vae: "wan_vae.safetensors",
    steps: 20
  });

  tracker.handleMessage({ type: "execution_start", data: { prompt_id: "vid-race" } });
  tracker.handleMessage({ type: "executing", data: { prompt_id: "vid-race", node: "8" } });
  tracker.handleMessage({ type: "progress", data: { prompt_id: "vid-race", node: "8", value: 3, max: 20 } });

  const state = tracker.registerPrompt("vid-race", { kind: "video", workflow });
  assert.equal(state.kind, "video");
  assert.equal(state.phase, "sampling");
  assert.equal(state.step, 3);
  assert.equal(state.maxSteps, 20);
  assert.equal(state.percent, 15);
  assert.equal(state.stageLabel, "Sampling · Step 3 / 20");
});

test("syncFromQueue discovers running and pending video workflows from ComfyUI /queue", () => {
  const tracker = new ComfyProgressTracker({
    getBaseUrl: () => "http://127.0.0.1:8188",
    WebSocketImpl: FakeWebSocket
  });
  const vidWorkflow = buildVideoWorkflow({
    engine: "wan21",
    model: "wan2.1_t2v_1.3B.safetensors",
    textEncoder: "umt5.safetensors",
    vae: "wan_vae.safetensors"
  });
  const imgWorkflow = buildImageWorkflow({ checkpoint: "dreamshaper.safetensors" });

  assert.equal(inferWorkflowKind(vidWorkflow), "video");
  assert.equal(inferWorkflowKind(imgWorkflow), "image");

  const synced = tracker.syncFromQueue({
    queue_running: [[1, "vid-run", vidWorkflow, { create_time: 1700000000000 }]],
    queue_pending: [[2, "vid-pend", vidWorkflow, {}]]
  });

  assert.equal(synced.length, 2);
  assert.equal(synced[0].promptId, "vid-run");
  assert.equal(synced[0].kind, "video");
  assert.equal(synced[0].phase, "running");
  assert.equal(synced[0].startedAt, 1700000000000);
  assert.equal(synced[1].promptId, "vid-pend");
  assert.equal(synced[1].phase, "queued");
  assert.equal(synced[1].queuePosition, 2);
  assert.match(synced[1].stageLabel, /#2 in queue/);
});

test("syncFromQueue marks vanished prompts as interrupted after ComfyUI restart", () => {
  const tracker = new ComfyProgressTracker({
    getBaseUrl: () => "http://127.0.0.1:8188",
    WebSocketImpl: FakeWebSocket
  });
  const events = [];
  tracker.on("progress", (p) => events.push({ ...p }));

  const vidWorkflow = buildVideoWorkflow({
    engine: "wan21",
    model: "wan2.1_t2v_1.3B.safetensors",
    textEncoder: "umt5.safetensors",
    vae: "wan_vae.safetensors"
  });
  tracker.registerPrompt("vid-stuck", { kind: "video", workflow: vidWorkflow });
  tracker.handleMessage({ type: "execution_start", data: { prompt_id: "vid-stuck" } });
  tracker.handleMessage({ type: "executing", data: { prompt_id: "vid-stuck", node: "2" } });

  assert.equal(tracker.getActiveStates().length, 1);
  assert.equal(tracker.getActiveStates()[0].stageLabel, "Loading text encoder...");

  // ComfyUI restarted and now reports an empty queue
  tracker.syncFromQueue({ queue_running: [], queue_pending: [] });

  assert.equal(tracker.getActiveStates().length, 0);
  const last = events[events.length - 1];
  assert.equal(last.promptId, "vid-stuck");
  assert.equal(last.phase, "interrupted");
  assert.equal(last.indeterminate, false);
});

test("handleComfyStopped interrupts active prompts and tears down the socket", async () => {
  FakeWebSocket.instances = [];
  const tracker = new ComfyProgressTracker({
    getBaseUrl: () => "http://127.0.0.1:8188",
    WebSocketImpl: FakeWebSocket
  });
  const events = [];
  tracker.on("progress", (p) => events.push({ ...p }));

  const connectPromise = tracker.ensureConnected(1000);
  const ws = FakeWebSocket.instances[0];
  ws.open();
  await connectPromise;

  tracker.registerPrompt("vid-stop", { kind: "video" });
  tracker.handleMessage({ type: "execution_start", data: { prompt_id: "vid-stop" } });

  const interrupted = tracker.handleComfyStopped("Interrupted (ComfyUI stopped)");
  assert.equal(interrupted.length, 1);
  assert.equal(interrupted[0].phase, "interrupted");
  assert.equal(interrupted[0].stageLabel, "Interrupted (ComfyUI stopped)");
  assert.equal(tracker.getActiveStates().length, 0);
  assert.equal(tracker.ws, null);
});

test("ComfyProgressTracker emits reconnected on subsequent WebSocket opens", async () => {
  FakeWebSocket.instances = [];
  const tracker = new ComfyProgressTracker({
    getBaseUrl: () => "http://127.0.0.1:8188",
    WebSocketImpl: FakeWebSocket,
    reconnectDelayMs: 10
  });
  let reconnectedCount = 0;
  tracker.on("reconnected", () => {
    reconnectedCount += 1;
  });

  const p1 = tracker.ensureConnected(1000);
  FakeWebSocket.instances[0].open();
  await p1;
  assert.equal(reconnectedCount, 0);

  FakeWebSocket.instances[0].close();
  const p2 = tracker.ensureConnected(1000);
  FakeWebSocket.instances[1].open();
  await p2;
  assert.equal(reconnectedCount, 1);

  tracker.close();
});
