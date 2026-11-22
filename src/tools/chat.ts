import { z } from "zod";
import { RouterError, type RouterClient } from "../router-client.js";
import { json, model, result, streamEvents, validateReferences, type ToolRegistrar } from "./shared.js";

const payload = z.record(z.string(), z.unknown());
const dialect = z.enum(["openai", "responses", "anthropic", "gemini", "ollama"]);
const anthropicHeaders = { "anthropic-version": "2023-06-01" };
const paths = { openai: "v1/chat/completions", responses: "v1/responses", anthropic: "v1/messages", ollama: "v1/api/chat" };

/** Builds a Gemini method path from one or two safe model ID segments. */
function geminiPath(id: string, stream: boolean) {
  const parts = id.replace(/^models\//, "").split("/");
  if (parts.length > 2 || parts.some((part) => !/^[a-z0-9_.-]+$/i.test(part) || part === "." || part === "..")) {
    throw new RouterError("Invalid Gemini model identifier.");
  }
  return `v1beta/models/${parts.join("/")}:${stream ? "streamGenerateContent" : "generateContent"}`;
}

/** Parses the compatibility route's Ollama JSON-lines response. */
function ollamaEvents(bytes: Buffer) {
  const line = z.looseObject({ done: z.boolean(), error: z.unknown().optional() });
  try {
    const events = bytes.toString("utf8").split(/\r?\n/).filter((line) => line.trim())
      .map((value) => line.parse(JSON.parse(value)));
    if (!events.at(-1)?.done || events.some((event) => event.error)) throw new Error();
    return { events };
  } catch {
    throw new RouterError("9Router returned an invalid or incomplete Ollama event stream.");
  }
}

/** Registers the upstream chat dialects and their dedicated token/compaction endpoints. */
export function registerChat(tool: ToolRegistrar, client: RouterClient) {
  tool("chat", "Run a 9Router chat or vision model. Select the API dialect and supply its native request fields.", z.strictObject({
    dialect: dialect.default("openai"),
    model,
    request: payload.describe("Native fields such as messages, input, or contents. Set model and stream separately."),
    stream: z.boolean().default(false).describe("Collect upstream SSE events into one bounded tool result."),
  }), false, async ({ dialect, model, request, stream }, signal) => {
    const path = dialect === "gemini" ? geminiPath(model, stream) : paths[dialect];
    const body = { ...request };
    delete body.model;
    delete body.stream;
    if (dialect !== "gemini") Object.assign(body, { model, stream: dialect === "ollama" || stream });
    validateReferences(body);
    const response = await client.request(path, {
      signal, body,
      query: dialect === "gemini" && stream ? { alt: "sse" } : undefined,
      headers: dialect === "anthropic" ? anthropicHeaders : undefined,
    });
    if (response.mimeType === "application/x-ndjson") return result(ollamaEvents(response.bytes));
    return result(response.mimeType === "text/event-stream" ? streamEvents(response) : json(response));
  });
  tool("count_tokens", "Count tokens for an Anthropic Messages request using 9Router.", z.strictObject({
    model, request: payload.describe("Anthropic token-count fields, including messages."),
  }), true, async ({ model, request }, signal) => {
    const body = { ...request, model };
    validateReferences(body);
    return result(json(await client.request("v1/messages/count_tokens", { signal, body, headers: anthropicHeaders })));
  });
  tool("compact_response", "Compact an OpenAI Responses conversation through 9Router.", z.strictObject({
    model, request: payload.describe("OpenAI Responses compaction fields, including input."),
  }), false, async ({ model, request }, signal) => {
    const body = { ...request, model };
    validateReferences(body);
    return result(json(await client.request("v1/responses/compact", { signal, body })));
  });
}
