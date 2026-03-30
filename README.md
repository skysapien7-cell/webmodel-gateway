# WebModel Gateway

> Use DeepSeek and Qwen web models for free via an OpenAI-compatible local API

**WebModel Gateway** intercepts browser authentication cookies/tokens from DeepSeek and Qwen web interfaces, exposing them as an **OpenAI-compatible REST API** on `localhost:3001. No API keys required.

---

## Features

- **DeepSeek support** — Capture login session and use DeepSeek V3, R1, and Vision models
- **Qwen support** — Capture login session and use Qwen Plus, Turbo, Max, Long, and Vision models
- **OpenAI-compatible API** — Works with any OpenAI SDK or curl
- **Proof-of-Work solving** — Built-in PoW solver (SHA256 + WASM-based DeepSeekHashV1)
- **Automatic token refresh** — Detects expired sessions and re-authenticates
- **Streaming support** — Server-Sent Events for real-time responses

---

## Quick Start

### 1. Capture Login

```bash
# Login to DeepSeek (launches Chrome)
npm run dev -- chrome deepseek

# Login to Qwen
npm run dev -- chrome qwen

# Attach to existing Chrome
npm run dev -- chrome deepseek --attach

# Headless mode
npm run dev -- chrome deepseek --headless
```

### 2. Start the Gateway

```bash
npm run gateway
# or
npm run dev -- gateway
```

### 3. Use the API

```bash
curl http://localhost:3001/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "deepseek/deepseek-chat",
    "messages": [{"role": "user", "content": "Hello!"}]
  }'
```

---

## API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/health` | Server status and provider credentials |
| `GET` | `/v1/models` | List available models |
| `POST` | `/v1/chat/completions` | Send a chat completion request |

---

## Model Names

Use format `{provider}/{model-id}`:

**DeepSeek models:**
```
deepseek/deepseek-chat         — DeepSeek V3
deepseek/deepseek-reasoner     — DeepSeek R1 (reasoning)
deepseek/deepseek-chatvision   — DeepSeek V3 Vision
deepseek/deepseek-reasonervision — DeepSeek R1 Vision
deepseek/deepseek-light        — DeepSeek Light
deepseek/deepseek-chat-search  — DeepSeek V3 with search
deepseek/deepseek-reasoner-search — DeepSeek R1 with search
```

**Qwen models:**
```
qwen/qwen-plus     — Qwen Plus
qwen/qwen-turbo    — Qwen Turbo
qwen/qwen-max      — Qwen Max
qwen/qwen-long     — Qwen Long
qwen/qwen-vl-max   — Qwen Vision Max
```

---

## Special Parameters

**DeepSeek R1 models** support additional parameters:

| Parameter | Type | Description |
|-----------|------|-------------|
| `thinking` | number | Token budget for reasoning (e.g., `thinking: 8000`) |
| `search_enabled` | boolean | Enable web search |

---

## Architecture

```
Browser (Chrome CDP :9222)
    │
    │  CDP interception: Cookie + Bearer token capture
    ▼
src/chrome/launcher.ts
    ├── CookieInterceptor — captures auth cookies per provider
    ├── captureDeepSeekLogin() — DeepSeek login flow
    └── captureQwenLogin() — Qwen login flow
           │
           ▼
~/.webmodel-gateway/tokens.json
           │
           ▼
src/auth/token-store.ts
    └── src/auth/auto-refresh.ts — handles 401/403 re-auth
           │
           ▼
src/providers/
├── deepseek/
│   ├── client.ts — DeepSeek API client
│   ├── models.ts — Model discovery + fallback list
│   └── pow.ts — Proof-of-Work solver
└── qwen/
    ├── client.ts — Qwen API client
    └── models.ts — Model discovery
           │
           ▼
src/gateway/server.ts — Hono HTTP server on :3001
```

---

## Installation

```bash
git clone https://github.com/skysapien7-cell/webmodel-gateway.git
cd webmodel-gateway
npm install
```

---

## CLI Commands

```bash
# Capture login tokens
npm run dev -- chrome <deepseek|qwen> [options]

# Start API gateway
npm run dev -- gateway

# Check token status
npm run dev -- status

# Build for production
npm run build

# Run production server
npm run start
```

**Options:**
- `--attach` — Attach to existing Chrome instead of launching new
- `--headless` — Run Chrome in headless mode

---

## Project Structure

```
webmodel-gateway/
├── src/
│   ├── index.ts              # CLI entry point
│   ├── chrome/
│   │   └── launcher.ts       # Chrome launch + CDP + login capture
│   ├── auth/
│   │   ├── token-store.ts   # ~/.webmodel-gateway/tokens.json persistence
│   │   └── auto-refresh.ts  # Token expiry detection + auto re-auth
│   ├── providers/
│   │   ├── deepseek/
│   │   │   ├── client.ts     # DeepSeek chat completions API
│   │   │   ├── models.ts     # Model discovery + fallback list
│   │   │   └── pow.ts        # Proof-of-Work solver (SHA256 + WASM)
│   │   └── qwen/
│   │       ├── client.ts     # Qwen chat completions API
│   │       └── models.ts     # Model discovery
│   └── gateway/
│       └── server.ts         # OpenAI-compatible HTTP server
├── package.json
├── tsconfig.json
└── README.md
```

---

## Requirements

- **Node.js** 18+
- **Chrome** or **Chromium** browser
- **npm** or **pnpm**

---

## License

MIT
