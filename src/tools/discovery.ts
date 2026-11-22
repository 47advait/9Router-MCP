import { z } from "zod";
import type { RouterClient } from "../router-client.js";
import { json, model, result, type ToolRegistrar } from "./shared.js";

/** Registers health, model catalog, model metadata, and voice discovery. */
export function registerDiscovery(tool: ToolRegistrar, client: RouterClient) {
  tool("health", "Check whether the configured 9Router instance is healthy.", z.strictObject({}), true,
    async (_, signal) => result(json(await client.request("api/health", { signal }))));
  tool("list_models", "List chat models, fallback combos, or models for a specific capability.", z.strictObject({
    kind: z.enum(["chat", "image", "tts", "stt", "embedding", "image-to-text", "web", "gemini"]).default("chat"),
  }), true, async ({ kind }, signal) => result(json(await client.request(
    kind === "gemini" ? "v1beta/models" : kind === "chat" ? "v1/models" : `v1/models/${kind}`, { signal },
  ))));
  tool("model_info", "Inspect the parameters and capabilities advertised for a model.", z.strictObject({ id: model }), true,
    async ({ id }, signal) => result(json(await client.request("v1/models/info", { signal, query: { id } }))));
  tool("list_voices", "List text-to-speech voices for a provider and optional language.", z.strictObject({
    provider: model,
    lang: z.string().min(1).max(64).optional(),
  }), true, async (query, signal) => result(json(await client.request("v1/audio/voices", { signal, query }))));
}
