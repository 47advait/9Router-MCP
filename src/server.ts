import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Config } from "./config.js";
import { RouterClient } from "./router-client.js";
import { registerChat } from "./tools/chat.js";
import { registerDiscovery } from "./tools/discovery.js";
import { registerEmbeddings } from "./tools/embeddings.js";
import { registerMedia } from "./tools/media.js";
import { registrar } from "./tools/shared.js";
import { registerWeb } from "./tools/web.js";

/** Creates an MCP server with the operator-selected 9Router tools. */
export function createServer(config: Config, version: string) {
  const server = new McpServer({ name: "ninerouter-mcp", version });
  const client = new RouterClient(config);
  const enabled = config.tools && new Set(config.tools);
  const register = registrar(server, enabled);
  registerDiscovery(register, client);
  registerWeb(register, client);
  registerChat(register, client);
  registerMedia(register, client, config.maxBytes);
  registerEmbeddings(register, client);
  if (enabled?.size) throw new Error("NINEROUTER_TOOLS contains an unknown tool name.");
  return server;
}
