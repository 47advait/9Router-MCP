import { z } from "zod";
import type { RouterClient } from "../router-client.js";
import { json, model, options, result, url, validateReferences, type ToolRegistrar } from "./shared.js";

const selection = {
  model: model.optional().describe("Model ID or combo from ninerouter_list_models."),
  provider: model.optional().describe("Provider alias. Supply either provider or model."),
};
const providerOptions = z.record(z.string(), z.unknown()).optional();
/** Checks that the caller selected a single model or provider. */
const pickOne = ({ model, provider }: { model?: string; provider?: string }) => Boolean(model) !== Boolean(provider);

/** Converts catalog IDs such as exa/search to the alias expected by the web endpoint. */
function webModelId(id: string | undefined, operation: "search" | "fetch") {
  const [alias, suffix, extra] = id?.split("/") ?? [];
  return alias && suffix === operation && extra === undefined ? alias : id;
}

/** Registers search and extraction without hiding provider filters or response metadata. */
export function registerWeb(tool: ToolRegistrar, client: RouterClient) {
  tool("web_search", "Search public web, news, or X using a configured 9Router search provider.", z.strictObject({
    ...selection,
    query: z.string().trim().min(1).max(8192),
    max_results: z.number().int().min(1).max(100).optional(),
    search_type: z.enum(["web", "news", "x"]).optional(),
    country: z.string().optional(),
    language: z.string().optional(),
    time_range: z.string().optional(),
    domain_filter: z.union([z.string(), z.array(z.string()), z.record(z.string(), z.array(z.string()))]).optional(),
    provider_options: providerOptions,
    options,
  }).refine(pickOne, "Supply exactly one model or provider."), false, async ({ options, model, provider, ...input }, signal) => {
    const body = { ...options, ...input, model: webModelId(model, "search"), provider };
    validateReferences(body);
    return result(json(await client.request("v1/search", { signal, body })));
  });
  tool("web_fetch", "Extract a public web page as Markdown, text, or HTML through 9Router.", z.strictObject({
    ...selection,
    url,
    format: z.enum(["markdown", "text", "html"]).optional(),
    max_characters: z.number().int().min(0).max(500_000).default(24_000),
    provider_options: providerOptions,
    options,
  }).refine(pickOne, "Supply exactly one model or provider."), false, async ({ options, model, provider, ...input }, signal) => {
    const body = { ...options, ...input, model: webModelId(model, "fetch"), provider };
    validateReferences(body);
    return result(json(await client.request("v1/web/fetch", { signal, body })));
  });
}
