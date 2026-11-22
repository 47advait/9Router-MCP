#!/usr/bin/env node
import { createRequire } from "node:module";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { readConfig } from "./config.js";
import { createServer } from "./server.js";

const { version } = createRequire(import.meta.url)("../package.json") as { version: string };

if (process.argv.length === 3 && process.argv[2] === "--version") {
  process.stdout.write(`${version}\n`);
} else {
  try {
    if (process.argv.length > 2) throw new Error("Usage: mcp-9router-gateway [--version]");
    const server = createServer(readConfig(), version);
    /** Closes the transport when the host stops the process. */
    const shutdown = async () => {
      try {
        await server.close();
        process.exit(0);
      } catch {
        process.exit(1);
      }
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
    process.stdin.once("end", shutdown);
    await server.connect(new StdioServerTransport());
  } catch (error) {
    process.stderr.write(`mcp-9router-gateway: ${error instanceof Error ? error.message : "Startup failed."}\n`);
    process.exitCode = 1;
  }
}
