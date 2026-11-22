# Compatibility

## Upstream contract

The route baseline is [9Router v0.5.35](https://github.com/decolua/9router/releases/tag/v0.5.35). The adapter sends an optional bearer key and does not assume a provider is connected simply because an endpoint exists. Provider credentials and fallback behavior remain with 9Router.

| MCP operation | Gateway routes | Contract |
| --- | --- | --- |
| `health` | GET `/api/health` | JSON health response. |
| `list_models` | GET `/v1/models`, `/v1/models/{kind}`, `/v1beta/models` | Chat, image, TTS, STT, embeddings, vision, search/fetch, and Gemini dialect discovery. The tag has no `/v1/models/video` route. |
| `model_info` | GET `/v1/models/info?id=...` | Provider parameters and metadata where advertised. |
| `list_voices` | GET `/v1/audio/voices?provider=...` | Optional `lang` filter. |
| `web_search` | POST `/v1/search` | Provider aliases or model IDs, filters and provider options, and native results including cursors and citations where available. |
| `web_fetch` | POST `/v1/web/fetch` | Public URL extraction as Markdown, text, or HTML. Defaults to requesting up to 24,000 characters. A provider can still return additional fields, subject to the byte limit. |
| `chat` | POST `/v1/chat/completions`, `/v1/responses`, `/v1/messages`, `/v1beta/models/{id}:generateContent`, `/v1beta/models/{id}:streamGenerateContent`, `/v1/api/chat` | Select OpenAI Chat Completions, Responses, Anthropic, Gemini, or Ollama. Native request fields carry multimodal inputs and tool definitions. The server returns model-generated tool calls as data. Ollama uses JSON lines. |
| `count_tokens`, `compact_response` | POST `/v1/messages/count_tokens`, `/v1/responses/compact` | Native dialect request fields and JSON responses. |
| `generate_image` | POST `/v1/images/generations` | URL or base64 JSON, binary image, and provider-dependent SSE. Use `options` for supported reference images and other model parameters. |
| `text_to_speech` | POST `/v1/audio/speech` | Voice/model selection and binary audio returned as MCP audio content. |
| `transcribe_audio` | POST `/v1/audio/transcriptions` | Multipart upload constructed from inline audio. Returns JSON or text depending on provider and requested format. |
| `embed` | POST `/v1/embeddings` | Single and batch embeddings, with encoding and dimensions where supported. |
| `generate_video`, `edit_video`, `extend_video` | POST `/v1/videos/generations`, `/v1/videos/edits`, `/v1/videos/extensions` | Asynchronous jobs. The gateway returns a request ID and the connection that owns it. |
| `video_status` | GET `/v1/videos/{id}` | Echoes the submitting connection. Returns the provider's status and result URL when available. |

The tagged rewrite aliases `/api/v1/*`, `/v1/v1/*`, `/responses`, and `/codex/*` are covered through their canonical tool routes. The `/v1` root aliases the model list. Dashboard and provider-account administration use the 9Router UI. See the [tagged route tree](https://github.com/decolua/9router/tree/v0.5.35/src/app/api/v1), [rewrite configuration](https://github.com/decolua/9router/blob/v0.5.35/next.config.mjs), and [provider skills](https://github.com/decolua/9router/tree/v0.5.35/skills).

## Host verification

Version 0.1 uses the official TypeScript v1 SDK with the classic MCP handshake. The narrower baseline is compatible with the three clients confirmed below. The newer [SDK line](https://github.com/modelcontextprotocol/typescript-sdk) should be checked against the supported host matrix before upgrading.

| Host | Version | Verification |
| --- | --- | --- |
| [Claude Code](https://code.claude.com/docs/en/mcp) | 2.1.330 | Connected over stdio in a temporary user configuration. |
| [Codex](https://developers.openai.com/codex/mcp) | 0.171.0 | Codex App Server discovered all 17 tools over stdio in a temporary configuration. |
| [OpenClaw](https://docs.openclaw.ai/cli/mcp) | 2026.11.4 | `mcp probe` discovered all 17 tools over stdio in an isolated config. |
| [OpenCode](https://opencode.ai/docs/mcp-servers/) | 2.3.2 | Docs-based setup. The local CLI wrote the MCP entry, but the isolated config was not loaded by `mcp list`. Host connection verification is pending. |
| [Hermes Agent](https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp) | — | Docs-based setup. Hermes was unavailable in the test environment. |

Independent stdio tests exercise every tool against a local gateway fixture on Linux with Node.js 22 and 24. A fresh npm tarball install passed live gateway health and web model discovery. Live provider inference, native media rendering across individual hosts, and execution on Windows and macOS are pending. CI is configured for Node.js 22 and 24 across Linux, macOS, and Windows.

The process supports stdio with local or remote 9Router. Authenticated MCP Streamable HTTP requires a separate deployment design. Large audio and media payloads may exceed a host's message budget even when 9Router accepts them. Upstream streaming is buffered within the byte limit and returned at completion. The adapter does not expose a filesystem upload or download tool.
