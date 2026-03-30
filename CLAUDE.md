# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Build & Run Commands

```bash
npm run build   # Compile TypeScript → dist/
npm run dev     # Run directly from source with tsx (no compile step)
npm run start   # Run built CLI from dist/
```

**CLI commands** (run via `npx tsx src/index.ts` or after `npm install -g`):
- `webmodel-gateway chrome deepseek` — Launch Chrome, capture DeepSeek login
- `webmodel-gateway chrome qwen` — Launch Chrome, capture Qwen login
- `webmodel-gateway chrome <provider> --attach` — Attach to existing Chrome
- `webmodel-gateway chrome <provider> --headless` — Headless mode
- `webmodel-gateway gateway` — Start OpenAI-compatible API server on :3001
- `webmodel-gateway status` — Check saved token status
- `webmodel-gateway login <provider>` — Alias for chrome command

## Architecture

```
Browser (Chrome CDP :9222) → Cookie/Bearer interception → ~/.webmodel-gateway/tokens.json
                                                              ↓
                                              Token store + Auto-refresh
                                                              ↓
                              DeepSeek provider (PoW solver) / Qwen provider
                                                              ↓
                                            Hono server on localhost:3001
                                            • GET  /health
                                            • GET  /v1/models
                                            • POST /v1/chat/completions
```

**Data flow:** Chrome CDP intercepts cookies/tokens → `src/chrome/launcher.ts` captures them → `src/auth/token-store.ts` persists to `~/.webmodel-gateway/tokens.json` → `src/auth/auto-refresh.ts` handles 401/403 re-auth → providers make upstream API calls → `src/gateway/server.ts` serves OpenAI-compatible responses.

## Provider Model Naming

Model names use format `{provider}/{model-id}` (e.g., `deepseek/deepseek-chat`, `qwen/qwen-plus`).

**DeepSeek models:** `deepseek-chat`, `deepseek-reasoner`, `deepseek-chatvision`, `deepseek-reasonervision`, `deepseek-light` (with `-search` variants). R1 models support `thinking` (token budget) and `search_enabled` fields.

**Qwen models:** `qwen-plus`, `qwen-turbo`, `qwen-max`, `qwen-long`, `qwen-plus-search`, `qwen-vl-max`. Discovered dynamically at runtime.

## Key Implementation Details

- **DeepSeek requires Proof-of-Work** — `src/providers/deepseek/pow.ts` solves challenges via SHA256 (CPU) for difficulty <1000, or DeepSeekHashV1 (WASM) for higher difficulty
- **Token storage:** `~/.webmodel-gateway/tokens.json` (not in project)
- **No tests defined** in package.json
- **Gateway routes** (`src/gateway/routes/chat.ts`, `src/gateway/routes/models.ts`) are empty — endpoints are currently embedded directly in `server.ts`
- **Qwen client** is incomplete — endpoints are placeholders needing reverse-engineering
