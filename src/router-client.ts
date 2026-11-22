import { Buffer } from "node:buffer";
import type { Config } from "./config.js";

interface RequestOptions {
  signal: AbortSignal;
  body?: Record<string, unknown> | FormData;
  uploadBytes?: number;
  query?: Record<string, string | number | undefined>;
  headers?: Record<string, string>;
}

export interface RouterResponse {
  mimeType: string;
  bytes: Buffer;
  headers: Headers;
}

export class RouterError extends Error {
  constructor(message: string, readonly status?: number, readonly retryAfter?: string) {
    super(message);
  }
}

/** Reads the decoded body up to a hard byte limit, even without Content-Length. */
async function readBody(response: Response, limit: number) {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return Buffer.concat(chunks, bytes);
      bytes += chunk.value.length;
      if (bytes > limit) throw new RouterError("9Router response exceeded the configured byte limit.");
      chunks.push(chunk.value);
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}

/** Uses fixed route paths, bounded requests, and a single upstream attempt. */
export class RouterClient {
  private active = 0;

  constructor(private readonly config: Config) {}

  /** Sends an operation to the configured 9Router instance. */
  async request(path: string, options: RequestOptions): Promise<RouterResponse> {
    const { config } = this;
    if (this.active >= config.maxConcurrent) throw new RouterError("Too many concurrent 9Router requests.");
    const url = new URL(path, config.baseUrl);
    for (const [name, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) url.searchParams.set(name, String(value));
    }
    const headers = new Headers(options.headers);
    if (config.key) headers.set("authorization", `Bearer ${config.key}`);
    const multipart = options.body instanceof FormData;
    const body = multipart ? options.body as FormData : JSON.stringify(options.body);
    if (typeof body === "string") headers.set("content-type", "application/json");
    if ((typeof body === "string" ? Buffer.byteLength(body) : options.uploadBytes ?? 0) > config.maxBytes) {
      throw new RouterError("9Router request exceeded the configured byte limit.");
    }
    const timeout = AbortSignal.timeout(config.timeoutMs);
    const signal = AbortSignal.any([options.signal, timeout]);
    this.active++;
    try {
      const response = await fetch(url, {
        method: body === undefined ? "GET" : "POST",
        body,
        headers,
        signal,
        redirect: "manual",
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        const retryAfter = response.headers.get("retry-after");
        const detail = response.status === 401 ? " Check NINEROUTER_KEY."
          : response.status === 403 ? " Check gateway and provider permissions."
          : response.status === 404 ? " Check the model, endpoint, and 9Router version."
          : response.status === 429 || response.status === 503 ? " Check provider availability or try again later."
          : response.status >= 300 && response.status < 400 ? " Configure the final gateway URL directly." : "";
        throw new RouterError(
          `9Router returned HTTP ${response.status}.${detail}`,
          response.status,
          retryAfter && (/^\d{1,10}$/.test(retryAfter) || /^\w{3}, \d{2} \w{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(retryAfter))
            ? retryAfter : undefined,
        );
      }
      return {
        mimeType: response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "",
        bytes: await readBody(response, config.maxBytes),
        headers: response.headers,
      };
    } catch (error) {
      if (error instanceof RouterError) throw error;
      if (options.signal.aborted) throw new RouterError("The 9Router request was cancelled.");
      if (timeout.aborted) throw new RouterError("The 9Router request timed out. A submitted operation may still complete upstream.");
      throw new RouterError("Could not complete the request to 9Router. Check the URL and connectivity.");
    } finally {
      this.active--;
    }
  }
}
