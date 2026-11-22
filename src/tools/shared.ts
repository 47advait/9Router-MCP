import { BlockList, isIP } from "node:net";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { RouterError, type RouterResponse } from "../router-client.js";

export const model = z.string().trim().min(1).max(512);
export const options = z.record(z.string(), z.unknown()).optional().describe("Additional fields supported by the selected 9Router endpoint.");
const privateIp = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["224.0.0.0", 3],
] as const) privateIp.addSubnet(address, prefix);

/** Blocks credentials and obvious local destinations before forwarding a URL. */
export function publicUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return false;
    const host = url.hostname.replace(/\.$/, "").replace(/^\[|\]$/g, "");
    const ip = isIP(host);
    if (ip === 4) return !privateIp.check(host);
    if (ip === 6) return /^[23][\da-f]{3}:/i.test(host);
    return host.includes(".") && !/\.(localhost|local|internal|home|lan|test|invalid|onion|arpa)$/.test(host);
  } catch {
    return false;
  }
}

export const url = z.string().max(8192).refine(publicUrl, "Expected a public HTTP(S) URL without credentials.");

/** Validates URL references nested inside provider options and chat/media payloads. */
export function validateReferences(body: Record<string, unknown>) {
  const pending: [string, unknown][] = Object.entries(body);
  while (pending.length) {
    const [key, value] = pending.pop()!;
    if (typeof value === "string" && /^(url|image_url|video_url|audio_url|file_url|source_url|image|images|video)$/i.test(key)) {
      const reference = value.trim().replace(/[\t\r\n]/g, "");
      if (/^(?:[a-z][\w+.-]*:|[\\/]{2})/i.test(reference) &&
          !/^data:(image|audio|video)\/[a-z0-9.+-]+;base64,/i.test(reference) &&
          !publicUrl(reference)) {
        throw new RouterError("Media and fetch URLs must use public HTTP(S) destinations without credentials.");
      }
    } else if (Array.isArray(value)) {
      for (const entry of value) pending.push([key, entry]);
    } else if (value && typeof value === "object") {
      for (const entry of Object.entries(value)) pending.push(entry);
    }
  }
}

/** Sends both MCP structured output and a fallback readable by text-only hosts. */
export function result(value: unknown): CallToolResult {
  const structuredContent = value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : { data: value };
  return {
    content: [{ type: "text", text: JSON.stringify(structuredContent) }],
    structuredContent,
  };
}

/** Parses JSON without forwarding raw error pages or potentially sensitive diagnostics. */
export function json(response: RouterResponse, allowJobFailure = false): unknown {
  if (!/\/json$|\+json$/.test(response.mimeType)) {
    throw new RouterError("9Router returned an unexpected content type.");
  }
  try {
    const value = JSON.parse(response.bytes.toString("utf8"));
    if (value?.error && !(allowJobFailure && value.status === "failed")) throw new RouterError("9Router reported an upstream error.");
    return value;
  } catch (error) {
    if (error instanceof RouterError) throw error;
    throw new RouterError("9Router returned invalid JSON.");
  }
}

/** Returns bounded upstream stream events after checking end markers and error events. */
export function streamEvents(response: RouterResponse): unknown {
  const events: unknown[] = [];
  let terminal = false;
  let gemini = false;
  const frames = response.bytes.toString("utf8").replace(/\r\n?/g, "\n").split("\n\n");
  if (frames.at(-1)?.trim()) throw new RouterError("9Router returned an incomplete event stream.");
  for (const frame of frames) {
    const lines = frame.split("\n");
    const event = lines.find((line) => line.startsWith("event:"))?.slice(6).trim();
    const data = lines.filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
    if (!data) continue;
    if (data === "[DONE]") {
      terminal = true;
      continue;
    }
    let payload;
    try { payload = JSON.parse(data); } catch {
      throw new RouterError("9Router returned an invalid event stream.");
    }
    const kind = event ?? payload?.type;
    if (payload?.error || ["error", "response.failed", "response.incomplete"].includes(kind)) {
      throw new RouterError("9Router reported an upstream error in the event stream.");
    }
    const finish = payload?.candidates?.some?.((candidate: { finishReason?: string }) => candidate.finishReason);
    gemini ||= Boolean(finish || payload?.promptFeedback?.blockReason);
    terminal ||= ["done", "message_stop", "response.completed", "image_generation.completed",
      "image_generation_complete", "response.image_generation_call.completed"].includes(kind);
    events.push(event ? { event, data: payload } : payload);
  }
  if (!terminal && !gemini) throw new RouterError("9Router event stream ended before a completion marker.");
  return { events };
}

/** Preserves a bounded media payload with a text fallback for clients without media support. */
export function media(response: RouterResponse, kind: "image" | "audio"): CallToolResult {
  if (!response.mimeType.startsWith(`${kind}/`)) throw new RouterError("9Router returned an unexpected media type.");
  const metadata = { mime_type: response.mimeType, bytes: response.bytes.length };
  return {
    ...result(metadata),
    content: [
      { type: "text", text: JSON.stringify(metadata) },
      { type: kind, mimeType: response.mimeType, data: response.bytes.toString("base64") },
    ],
  };
}

export interface ToolRegistrar {
  <T extends z.ZodObject>(name: string, description: string, schema: T, readOnly: boolean,
    run: (input: z.output<T>, signal: AbortSignal) => Promise<CallToolResult>): void;
}

/** Registers prefixed tools and translates safe failures into MCP tool errors. */
export function registrar(server: McpServer, enabled?: Set<string>): ToolRegistrar {
  return (name, description, schema, readOnly, run) => {
    const fullName = `ninerouter_${name}`;
    if (enabled && !enabled.delete(fullName)) return;
    server.registerTool<z.ZodObject, z.ZodObject>(fullName, {
      description,
      inputSchema: schema,
      annotations: { readOnlyHint: readOnly, destructiveHint: false, idempotentHint: readOnly, openWorldHint: true },
    }, async (input, context) => {
      try {
        return await run(input as z.output<typeof schema>, context.signal);
      } catch (error) {
        const details = error instanceof RouterError
          ? { message: error.message, status: error.status, retry_after: error.retryAfter }
          : { message: "The 9Router tool could not complete the operation." };
        return { ...result(details), isError: true };
      }
    });
  };
}
