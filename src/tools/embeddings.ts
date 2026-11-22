import { z } from "zod";
import type { RouterClient } from "../router-client.js";
import { json, model, options, result, validateReferences, type ToolRegistrar } from "./shared.js";

const tokens = z.array(z.number().int().nonnegative()).min(1);
const input = z.union([z.string(), z.array(z.string()).min(1), tokens, z.array(tokens).min(1)]);

/** Registers single and batch vector embeddings. */
export function registerEmbeddings(tool: ToolRegistrar, client: RouterClient) {
  tool("embed", "Create embeddings for text, text batches, or supported token inputs.", z.strictObject({
    model, input,
    dimensions: z.number().int().positive().optional(),
    encoding_format: z.enum(["float", "base64"]).optional(),
    options,
  }), false, async ({ options, ...input }, signal) => {
    const body = { ...options, ...input };
    validateReferences(body);
    return result(json(await client.request("v1/embeddings", { signal, body })));
  });
}
