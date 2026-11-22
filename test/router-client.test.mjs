import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { readConfig } from "../dist/config.js";
import { RouterClient } from "../dist/router-client.js";

test("cancellation releases the concurrency slot and interrupts the body read", async (context) => {
  const gateway = createServer((request, response) => {
    response.writeHead(200, { "Content-Type": "application/json" });
    if (request.url === "/slow") response.write("{");
    else response.end("{}");
  }).listen(0, "127.0.0.1");
  await once(gateway, "listening");
  context.after(async () => {
    gateway.closeAllConnections();
    await new Promise((resolve) => gateway.close(resolve));
  });
  const client = new RouterClient(readConfig({
    NINEROUTER_URL: `http://127.0.0.1:${gateway.address().port}`,
    NINEROUTER_MAX_CONCURRENT: "1",
  }));
  const abort = new AbortController();
  const received = once(gateway, "request");
  const slow = client.request("slow", { signal: abort.signal });
  await received;
  await assert.rejects(client.request("fast", { signal: AbortSignal.timeout(2000) }), /Too many concurrent/);
  abort.abort();
  await assert.rejects(slow, /cancelled/);
  const fast = await client.request("fast", { signal: AbortSignal.timeout(2000) });
  assert.equal(fast.bytes.toString(), "{}");
});
