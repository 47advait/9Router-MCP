export interface Config {
  baseUrl: URL;
  key?: string;
  timeoutMs: number;
  maxBytes: number;
  maxConcurrent: number;
  tools?: Set<string>;
}

/** Reads a positive, bounded integer from operator configuration. */
function integer(env: NodeJS.ProcessEnv, name: string, fallback: number, max: number) {
  const value = Number(env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new Error(`${name} must be an integer between 1 and ${max}.`);
  }
  return value;
}

/** Validates the gateway URL and preserves any reverse-proxy prefix. */
export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  let baseUrl: URL;
  try {
    baseUrl = new URL(env.NINEROUTER_URL ?? "http://localhost:20128");
  } catch {
    throw new Error("NINEROUTER_URL must be an absolute HTTP(S) URL.");
  }
  if (!["https:", "http:"].includes(baseUrl.protocol) || baseUrl.username ||
      baseUrl.password || baseUrl.search || baseUrl.hash) {
    throw new Error("NINEROUTER_URL must use HTTP(S) without credentials, query, or fragment.");
  }
  baseUrl.pathname = baseUrl.pathname.replace(/\/+$/, "").replace(/\/v1$/, "") + "/";
  const key = env.NINEROUTER_KEY?.trim() || undefined;
  if (key && !/^[!-~]+$/.test(key)) throw new Error("NINEROUTER_KEY contains invalid characters.");
  return {
    baseUrl,
    key,
    timeoutMs: integer(env, "NINEROUTER_TIMEOUT_MS", 120_000, 900_000),
    maxBytes: integer(env, "NINEROUTER_MAX_BYTES", 8 * 1024 * 1024, 32 * 1024 * 1024),
    maxConcurrent: integer(env, "NINEROUTER_MAX_CONCURRENT", 4, 32),
    tools: env.NINEROUTER_TOOLS === undefined
      ? undefined
      : new Set(env.NINEROUTER_TOOLS.split(",").map((name) => name.trim()).filter(Boolean)),
  };
}
