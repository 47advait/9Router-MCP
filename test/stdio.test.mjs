import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const calls = [];
let gateway;
let gatewayUrl;

/** Runs a deterministic upstream and records the exact requests made over stdio. */
async function startGateway() {
  gateway = createServer(async (req, res) => {
    const buffers = [];
    for await (const chunk of req) buffers.push(chunk);
    const bytes = Buffer.concat(buffers);
    const contentType = req.headers["content-type"] ?? "";
    const body = contentType.includes("json") ? JSON.parse(bytes) : bytes.toString();
    calls.push({ path: req.url, method: req.method, headers: req.headers, body });
    const path = new URL(req.url, "http://local").pathname;
    if (body?.query === "slow") return;
    if (body?.query === "fail") {
      res.writeHead(429, { "Retry-After": "15" }).end("secret-test-key");
    } else if (body?.query === "large") {
      res.writeHead(200, { "Content-Type": "application/json" }).end("x".repeat(9000));
    } else if (body?.query === "redirect") {
      res.writeHead(302, { Location: "/target" }).end();
    } else if (path.includes("/videos/") && req.method === "POST") {
      res.writeHead(200, { "Content-Type": "application/json", "x-9router-connection-id": "connection-1" })
        .end(JSON.stringify({ request_id: "job-9" }));
    } else if (path.endsWith("/videos/job-failed")) {
      res.writeHead(200, { "Content-Type": "application/json" }).end('{"status":"failed","error":{"code":"failed"}}');
    } else if (path.endsWith("/images/generations") && req.headers.accept === "text/event-stream") {
      res.writeHead(200, { "Content-Type": "text/event-stream" }).end('event: done\ndata: {"data":[{"b64_json":"AQID"}]}\n\n');
    } else if (path.endsWith("/images/generations") && req.url.includes("binary")) {
      res.writeHead(200, { "Content-Type": "image/png" }).end(Buffer.from([1, 2, 3]));
    } else if (path.endsWith("/audio/speech")) {
      res.writeHead(200, { "Content-Type": "audio/mpeg" }).end(Buffer.from([1, 2, 3]));
    } else if (path.endsWith("/api/chat")) {
      res.writeHead(200, { "Content-Type": "application/x-ndjson" }).end('{"done":true}\n');
    } else if (body?.stream) {
      const completion = body.model === "incomplete" ? "" : "data: [DONE]\n\n";
      res.writeHead(200, { "Content-Type": "text/event-stream" }).end('data: {"choices":[]}\n\n' + completion);
    } else if (path.includes(":streamGenerateContent")) {
      res.writeHead(200, { "Content-Type": "text/event-stream" }).end('data: {"candidates":[{"finishReason":"STOP"}]}\n\n');
    } else {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ route: path, ok: true }));
    }
  }).listen(0, "127.0.0.1");
  await once(gateway, "listening");
  gatewayUrl = `http://127.0.0.1:${gateway.address().port}/proxy/v1/`;
}

/** Connects a real MCP client to the compiled subprocess. */
async function connect(context, env = {}) {
  const transport = new StdioClientTransport({
    command: process.execPath, args: ["dist/cli.js"],
    env: { NINEROUTER_URL: gatewayUrl, ...env }, stderr: "pipe",
  });
  const client = new Client({ name: "integration", version: "1.0.0" });
  context.after(() => client.close());
  await client.connect(transport);
  return client;
}

/** Invokes a tool using its public prefix. */
function call(client, name, args) {
  return client.callTool({ name: `ninerouter_${name}`, arguments: args });
}

test("compiled MCP server", async (context) => {
  await startGateway();
  context.after(async () => {
    gateway.closeAllConnections();
    await new Promise((resolve, reject) => gateway.close((error) => error ? reject(error) : resolve()));
  });
  const client = await connect(context, {
    NINEROUTER_KEY: "secret-test-key",
    NINEROUTER_MAX_BYTES: "8192",
    NINEROUTER_TIMEOUT_MS: "500",
  });
  const cases = [
    ["health", {}, "api/health"],
    ["list_models", {}, "v1/models"],
    ["list_models", { kind: "gemini" }, "v1beta/models"],
    ["list_models", { kind: "image-to-text" }, "v1/models/image-to-text"],
    ["model_info", { id: "alias/model" }, "v1/models/info?id=alias%2Fmodel"],
    ["list_voices", { provider: "edge-tts", lang: "en" }, "v1/audio/voices?provider=edge-tts&lang=en"],
    ["web_search", { provider: "exa", query: "example", provider_options: { cursor: "next" } }, "v1/search"],
    ["web_search", { model: "exa/search", query: "example" }, "v1/search", "exa"],
    ["web_fetch", { model: "firecrawl/fetch", url: "https://example.com" }, "v1/web/fetch", "firecrawl"],
    ["web_fetch", { model: "fetch-combo", url: "https://example.com" }, "v1/web/fetch", "fetch-combo"],
    ["chat", { model: "alias/model", request: { messages: [] } }, "v1/chat/completions"],
    ["chat", { dialect: "responses", model: "alias/model", request: { input: "hello" } }, "v1/responses"],
    ["chat", { dialect: "anthropic", model: "alias/model", request: { messages: [], max_tokens: 10 } }, "v1/messages"],
    ["chat", { dialect: "gemini", model: "models/gemini-test", request: { contents: [] } }, "v1beta/models/gemini-test:generateContent"],
    ["chat", { dialect: "ollama", model: "alias/model", request: { messages: [] } }, "v1/api/chat"],
    ["count_tokens", { model: "alias/model", request: { messages: [] } }, "v1/messages/count_tokens"],
    ["compact_response", { model: "alias/model", request: { input: [] } }, "v1/responses/compact"],
    ["generate_image", { model: "alias/model", prompt: "hello" }, "v1/images/generations"],
    ["text_to_speech", { model: "alias/model", input: "hello" }, "v1/audio/speech"],
    ["transcribe_audio", { model: "alias/model", file_base64: "AQID", language: "en" }, "v1/audio/transcriptions"],
    ["embed", { model: "alias/model", input: ["hello", "world"] }, "v1/embeddings"],
    ["generate_video", { request: { prompt: "hello" } }, "v1/videos/generations"],
    ["edit_video", { request: { video: { url: "https://example.com/video.mp4" } } }, "v1/videos/edits"],
    ["extend_video", { request: { video: { file_id: "id" } } }, "v1/videos/extensions"],
    ["video_status", { job: { request_id: "job-9", connection_id: "connection-1" } }, "v1/videos/job-9"],
  ];
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(({ name }) => name).sort(), [...new Set(cases.map(([name]) => `ninerouter_${name}`))].sort());
  for (const [name, args, path, upstreamModel] of cases) {
    const output = await call(client, name, args);
    assert.equal(output.isError, undefined, JSON.stringify(output));
    const request = calls.at(-1);
    assert.equal(request.path, `/proxy/${path}`);
    assert.equal(request.headers.authorization, "Bearer secret-test-key");
    if (upstreamModel) assert.equal(request.body.model, upstreamModel);
    if (name === "web_search" && args.provider) assert.equal(request.body.provider, args.provider);
    if (name === "video_status") assert.equal(request.headers["x-connection-id"], "connection-1");
    if (name === "generate_video") assert.deepEqual(output.structuredContent.job, { request_id: "job-9", connection_id: "connection-1" });
    if (name === "text_to_speech") assert.equal(output.content[1].type, "audio");
    if (name === "transcribe_audio") {
      assert.match(request.body, /filename="audio.wav"/);
      assert.match(request.body, /name="language"\r\n\r\nen\r\n/);
    }
    if (name === "count_tokens") assert.equal(request.headers["anthropic-version"], "2023-06-01");
  }

  const image = await call(client, "generate_image", { model: "a/b", prompt: "hello", response_format: "binary" });
  assert.equal(image.content[1].data, "AQID");
  const imageStream = await call(client, "generate_image", { model: "a/b", prompt: "hello", stream: true });
  assert.equal(imageStream.structuredContent.events[0].event, "done");
  const failedJob = await call(client, "video_status", { job: { request_id: "job-failed", connection_id: "connection-1" } });
  assert.equal(failedJob.structuredContent.status, "failed");
  const chat = await call(client, "chat", { model: "a/b", request: { messages: [] }, stream: true });
  assert.deepEqual(chat.structuredContent.events, [{ choices: [] }]);
  const gemini = await call(client, "chat", { dialect: "gemini", model: "gg/example", request: { contents: [] }, stream: true });
  assert.equal(gemini.structuredContent.events[0].candidates[0].finishReason, "STOP");

  for (const query of ["fail", "redirect", "large", "slow"]) {
    const before = calls.length;
    const output = await call(client, "web_search", { provider: "exa", query });
    assert.equal(output.isError, true);
    assert.equal(calls.length, before + 1);
    assert.doesNotMatch(JSON.stringify(output), /secret-test-key/);
    if (query === "fail") assert.equal(output.structuredContent.retry_after, "15");
  }
  const incomplete = await call(client, "chat", { model: "incomplete", request: {}, stream: true });
  assert.equal(incomplete.isError, true);

  const before = calls.length;
  const invalidInputs = [
    ["web_fetch", { model: "firecrawl", url: "http://127.1" }],
    ["web_fetch", { model: "firecrawl", url: "http://[::ffff:127.0.0.1]" }],
    ["web_search", { provider: "exa", model: "other", query: "example" }],
    ["video_status", { job: { request_id: "../models", connection_id: "connection-1" } }],
    ["generate_image", { model: "a/b", prompt: "hello", options: { image: "http://localhost:3000" } }],
    ["transcribe_audio", { model: "a/b", file_base64: "AQI!" }],
  ];
  for (const [name, args] of invalidInputs) assert.equal((await call(client, name, args)).isError, true);
  assert.equal(calls.length, before);

  const unsupportedLanguage = await call(client, "transcribe_audio", {
    model: "cx/transcribe", file_base64: "AQID", language: "en",
  });
  assert.equal(unsupportedLanguage.isError, true);
  assert.match(unsupportedLanguage.structuredContent.message, /cx\/transcribe does not support language/);
  assert.equal(calls.length, before);

  await context.test("honors allowlist and omits authorization without a key", async (subtest) => {
    const limited = await connect(subtest, { NINEROUTER_TOOLS: "ninerouter_health" });
    assert.deepEqual((await limited.listTools()).tools.map(({ name }) => name), ["ninerouter_health"]);
    await call(limited, "health", {});
    assert.equal(calls.at(-1).headers.authorization, undefined);
  });
});
