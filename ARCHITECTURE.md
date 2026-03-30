# WebModel Gateway — Architecture Plan

> Last updated: 2026-03-30

## What is this project?

A **local API proxy** that intercepts browser authentication cookies/bearer tokens from
DeepSeek and Qwen web interfaces, then exposes them as an **OpenAI-compatible REST API**
on `localhost:3001`. Your apps and scripts can use these models for free without paying for API keys.

---

## Architecture

```
Chrome (debug mode, CDP port 9222)
    │
    │  CDP interception:
    │   • Cookie headers (Cookie: name=value; …)
    │   • Authorization headers (Bearer <token>)
    │   • localStorage / sessionStorage tokens
    │
    ▼
src/chrome/launcher.ts
    ├── launchChrome()          — spawn Chrome with --remote-debugging-port=9222
    ├── CookieInterceptor class — captures cookies & bearer tokens per provider
    ├── captureDeepSeekLogin()  — navigate → detect session → wait for login → save
    └── captureQwenLogin()     — navigate → detect session → wait for login → save
           │
           ▼
~/.webmodel-gateway/tokens.json  (AuthTokens: cookie, bearer, userAgent, expiresAt)
           │
           ▼
src/auth/token-store.ts        — load/save/clear tokens
src/auth/auto-refresh.ts       — detect 401/403 → reopen Chrome → re-auth → retry
           │
           ▼
src/providers/
├── deepseek/
│   ├── client.ts               — chat completions (streaming + non-streaming)
│   ├── models.ts               — dynamic model discovery + fallback list
│   └── pow.ts                  — Proof-of-Work solver (SHA256 + DeepSeekHashV1 WASM)
└── qwen/
    ├── client.ts               — chat completions (streaming + non-streaming)
    └── models.ts               — dynamic model discovery + fallback list
           │
           ▼
src/gateway/server.ts
    Hono HTTP server on :3001
    ├── GET  /health
    ├── GET  /v1/models
    └── POST /v1/chat/completions   (model format: "deepseek/deepseek-chat", "qwen/qwen-plus")
           │
           ▼
Your app / curl / OpenAI SDK  →  OpenAI-compatible responses
```

---

## File Structure

```
webmodel-gateway/
├── src/
│   ├── index.ts                 # CLI entrypoint (chrome, gateway, status commands)
│   ├── chrome/
│   │   ├── launcher.ts          # Chrome launch + CDP connection + login capture
│   │   ├── cdp-client.ts        # CDP WebSocket wrapper (connect, send, events)
│   │   └── cookie-interceptor.ts # CookieInterceptor class
│   ├── auth/
│   │   ├── token-store.ts       # ~/.webmodel-gateway/tokens.json read/write
│   │   └── auto-refresh.ts      # Detect expired tokens → re-auth automatically
│   ├── providers/
│   │   ├── deepseek/
│   │   │   ├── client.ts        # DeepSeek web API client
│   │   │   ├── models.ts        # Model discovery + fallback list
│   │   │   └── pow.ts           # PoW solver (WASM-based DeepSeekHashV1 + SHA256)
│   │   └── qwen/
│   │   │   ├── client.ts        # Qwen web API client
│   │   │   ├── models.ts        # Model discovery + fallback list
│   │   │   └── endpoints.ts     # Qwen API endpoint discovery
│   └── gateway/
│       ├── server.ts            # Hono HTTP server on :3001
│       ├── routes/
│       │   ├── chat.ts          # POST /v1/chat/completions
│       │   ├── models.ts        # GET /v1/models
│       │   └── embeddings.ts   # (optional) /v1/embeddings
│       └── middleware/
│           ├── auth.ts          # Inject tokens per provider
│           └── streaming.ts      # SSE stream adapter
├── package.json
├── tsconfig.json
└── ARCHITECTURE.md              # This file
```

---

## Authentication Flow

### First-time login
```
CLI: npx tsx src/index.ts chrome deepseek
  → launchChrome() spawns Chrome on port 9222
  → navigate to https://chat.deepseek.com
  → CookieInterceptor starts listening on CDP events
  → User logs in manually in the Chrome window
  → Interceptor captures cookies + bearer token
  → tokens saved to ~/.webmodel-gateway/tokens.json
```

### Subsequent logins
```
CLI: npx tsx src/index.ts chrome deepseek --attach
  → Attaches to already-running Chrome (user already logged in)
  → Validates session via /api/v0/users/current
  → If valid → tokens saved
  → If expired → waits for re-auth
```

### Token expiry (auto-refresh)
```
API call → 401/403 response
  → auto-refresh.ts detects expiry
  → Reopens Chrome to login page
  → Waits for new tokens
  → Saves to token store
  → Retries original request
```

---

## Supported Providers

### DeepSeek (deepseek.com / chat.deepseek.com)

**Auth:** Cookies (`d_id`, `ds_session_id`) + optional Bearer token

**Key API:**
- `POST /api/v0/chat/completion` — requires PoW (Proof of Work)
- `POST /api/v0/chat/create_pow_challenge` — fetch PoW challenge
- `POST /api/v0/chat_session/create` — create chat session
- `GET  /api/v0/users/current` — validate session, get bearer token
- `POST /api/v0/file/upload_file` — file upload

**PoW Algorithms:**
- `sha256` — simple CPU solver (difficulty < 1000)
- `DeepSeekHashV1` — WASM-based solver (difficulty >= 1000 → log2 scale)

**Known models (from website):**
| Model ID | Name | Reasoning | Vision |
|---|---|---|---|
| deepseek-chat | DeepSeek V3 | No | No |
| deepseek-chat-search | DeepSeek V3 (Search) | No | No |
| deepseek-reasoner | DeepSeek R1 | Yes | No |
| deepseek-reasoner-search | DeepSeek R1 (Search) | Yes | No |
| deepseek-chatvision | DeepSeek V3 Vision | No | Yes |
| deepseek-reasonervision | DeepSeek R1 Vision | Yes | Yes |
| deepseek-light | DeepSeek Light | No | No |

---

### Qwen / Tongyi (qwen.ai / chat.qwen.ai)

**Auth:** Cookies (session tokens) + Bearer token from `localStorage`

**Key API (TBD — needs reverse engineering from Qwen website):**
- Chat completion endpoint (Tongyi API)
- Model list endpoint
- Auth validation endpoint

**Known models (from website — to be dynamically discovered):**
| Model ID | Name |
|---|---|
| qwen-plus | Qwen Plus |
| qwen-turbo | Qwen Turbo |
| qwen-max | Qwen Max |
| qwen-long | Qwen Long |
| qwen-plus-search | Qwen Plus (Search) |
| qwen-vl-max | Qwen Vision Max |

**Note:** New Qwen models are added to the website frequently. The tool MUST dynamically
scan the website at runtime (via `/api/xxdm/v1/models` or similar) rather than relying
on a hardcoded list.

---

## OpenAI-Compatible API (localhost:3001)

### `POST /v1/chat/completions`

**Request:**
```json
{
  "model": "deepseek/deepseek-reasoner",
  "messages": [
    { "role": "system", "content": "You are a helpful assistant." },
    { "role": "user", "content": "Explain quantum computing." }
  ],
  "stream": false,
  "max_tokens": 4096,
  "thinking": 8000
}
```

**Model name format:** `{provider}/{model-id}` (e.g. `deepseek/deepseek-chat`, `qwen/qwen-plus`)

**Special fields:**
- `thinking` (number) — thinking budget in tokens for DeepSeek R1 models
- `search_enabled` (boolean) — enable web search for DeepSeek models

**Response (non-streaming):** OpenAI-compatible `ChatCompletion` object

**Response (streaming):** `text/event-stream` with `data: {...}` lines

### `GET /v1/models`

Returns list of all available models from both providers.

### `GET /health`

Returns server status and which providers have saved credentials.

---

## Next Steps (Implementation Order)

1. ✅ `src/chrome/launcher.ts` — Chrome launch + login capture (DONE)
2. ✅ `src/auth/token-store.ts` — Token persistence (DONE)
3. ✅ `src/gateway/server.ts` — Basic gateway stub (DONE)
4. 🔲 `src/providers/deepseek/pow.ts` — Full PoW solver with WASM
5. 🔲 `src/providers/deepseek/client.ts` — DeepSeek chat completions
6. 🔲 `src/providers/deepseek/models.ts` — Dynamic model discovery
7. 🔲 `src/providers/qwen/client.ts` — Qwen chat completions + endpoint discovery
8. 🔲 `src/providers/qwen/models.ts` — Dynamic model discovery for Qwen
9. 🔲 `src/auth/auto-refresh.ts` — Token expiry detection + auto re-auth
10. 🔲 `src/gateway/routes/chat.ts` — Full streaming chat route
11. 🔲 `src/gateway/routes/models.ts` — Full models route
12. 🔲 `src/index.ts` — Complete CLI with all commands
