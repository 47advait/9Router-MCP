import { z } from "zod";
import { RouterError, type RouterClient } from "../router-client.js";
import { json, media, model, options, result, streamEvents, validateReferences, type ToolRegistrar } from "./shared.js";

const identifier = z.string().regex(/^[A-Za-z0-9_-][A-Za-z0-9_.:-]{0,511}$/);

/** Registers image, speech, transcription, and resumable video operations. */
export function registerMedia(tool: ToolRegistrar, client: RouterClient, maxBytes: number) {
  tool("generate_image", "Generate or edit an image using the selected 9Router model.", z.strictObject({
    model,
    prompt: z.string().trim().min(1),
    n: z.number().int().positive().max(20).optional(),
    size: z.string().optional(),
    quality: z.string().optional(),
    response_format: z.enum(["url", "b64_json", "binary"]).default("url"),
    stream: z.boolean().default(false).describe("Request upstream image SSE events when supported."),
    options,
  }), false, async ({ options, response_format, stream, ...input }, signal) => {
    const body = { ...options, ...input, response_format: response_format === "binary" ? undefined : response_format };
    validateReferences(body);
    const response = await client.request("v1/images/generations", {
      signal, body, query: response_format === "binary" ? { response_format } : undefined,
      headers: stream ? { accept: "text/event-stream" } : undefined,
    });
    if (response.mimeType.startsWith("image/")) return media(response, "image");
    return result(response.mimeType === "text/event-stream" ? streamEvents(response) : json(response));
  });

  tool("text_to_speech", "Convert text to speech using a configured 9Router voice.", z.strictObject({
    model, input: z.string().min(1), voice: z.string().optional(), response_format: z.string().optional(), options,
  }), false, async ({ options, ...input }, signal) => {
    const body = { ...options, ...input };
    validateReferences(body);
    return media(await client.request("v1/audio/speech", { signal, body }), "audio");
  });

  tool("transcribe_audio", "Transcribe inline base64 audio through 9Router using a multipart upload.", z.strictObject({
    model, file_base64: z.string().min(4),
    filename: z.string().regex(/^[\w .-]{1,128}$/).default("audio.wav"),
    mime_type: z.string().regex(/^(audio|video)\/[a-z0-9.+-]+$/i).default("audio/wav"),
    language: z.string().optional().describe("Language hint for models that support it. Omit for cx/transcribe."),
    prompt: z.string().optional(), response_format: z.string().optional(),
    options: z.record(z.string().regex(/^[\w.-]+(?:\[\])?$/),
      z.union([z.string(), z.number(), z.boolean(), z.array(z.string())])).optional(),
  }), false, async ({ file_base64, filename, mime_type, options, ...input }, signal) => {
    if (file_base64.length > Math.ceil(maxBytes / 3) * 4 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(file_base64) || file_base64.length % 4 !== 0) {
      throw new RouterError("Audio must be valid base64 within the configured byte limit.");
    }
    const bytes = Buffer.from(file_base64, "base64");
    if (bytes.toString("base64") !== file_base64) throw new RouterError("Audio base64 must use canonical padding.");
    const fields = { ...options, ...input };
    if (input.model === "cx/transcribe" && fields.language !== undefined) {
      throw new RouterError("cx/transcribe does not support language. Omit the language hint or select a model that supports it.");
    }
    validateReferences(fields);
    const form = new FormData();
    let uploadBytes = bytes.length + 1024;
    form.set("file", new Blob([new Uint8Array(bytes)], { type: mime_type }), filename);
    for (const [key, value] of Object.entries(fields)) {
      if (value === undefined || key === "file") continue;
      for (const item of Array.isArray(value) ? value : [value]) {
        const text = String(item).replace(/\r\n?|\n/g, "\r\n");
        uploadBytes += Buffer.byteLength(key) + Buffer.byteLength(text) + 256;
        form.append(key, text);
      }
    }
    const response = await client.request("v1/audio/transcriptions", { signal, body: form, uploadBytes });
    if (response.mimeType.startsWith("text/") && response.mimeType !== "text/html") {
      return result({ text: response.bytes.toString("utf8"), mime_type: response.mimeType });
    }
    return result(json(response));
  });

  for (const [name, route, description] of [
    ["generate_video", "generations", "Submit a video generation job using a prompt or source image."],
    ["edit_video", "edits", "Submit an edit job using a source video."],
    ["extend_video", "extensions", "Submit an extension job using a source video."],
  ] as const) {
    tool(name, description, z.strictObject({
      model: model.optional(),
      request: z.record(z.string(), z.unknown()).describe("Native 9Router video fields, such as prompt, duration, image or video."),
    }), false, async ({ model, request }, signal) => {
      const body = { ...request, ...(model === undefined ? {} : { model }) };
      validateReferences(body);
      const response = await client.request(`v1/videos/${route}`, { signal, body });
      const parsed = z.looseObject({ request_id: identifier }).safeParse(json(response));
      if (!parsed.success) throw new RouterError("9Router did not return a valid video job ID.");
      const connectionId = response.headers.get("x-9router-connection-id");
      if (!identifier.safeParse(connectionId).success) {
        throw new RouterError("9Router accepted the job but did not return valid connection affinity. Check the upstream job before resubmitting.");
      }
      return result({ ...parsed.data, job: { request_id: parsed.data.request_id, connection_id: connectionId } });
    });
  }
  tool("video_status", "Poll a video job with the job reference returned at submission.", z.strictObject({
    job: z.strictObject({ request_id: identifier, connection_id: identifier }),
  }), true, async ({ job }, signal) => result(json(await client.request(
    `v1/videos/${encodeURIComponent(job.request_id)}`,
    { signal, headers: { "x-connection-id": job.connection_id } },
  ), true)));
}
