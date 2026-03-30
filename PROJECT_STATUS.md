# WebModel Gateway — Project Documentation

## What This Project Does

**WebModel Gateway** is a local API proxy that intercepts browser authentication cookies/tokens from DeepSeek and Qwen web interfaces, then exposes them as an **OpenAI-compatible REST API** on `localhost:3001`. This lets you use DeepSeek and Qwen web models (like DeepSeek R1, Qwen Plus) for free — without API keys.

**How it works:** You log in through Chrome (via CDP browser automation), it captures your session cookies and bearer tokens, then the gateway proxies your API requests using those credentials.

---

## Two Main Commands

### 1. Capture Login (Chrome Cookie Interception)
```bash
npx tsx src/index.ts chrome deepseek   # Login to DeepSeek
npx tsx src/index.ts chrome qwen       # Login to Qwen
npx tsx src/index.ts chrome deepseek --attach   # Attach to existing Chrome
npx tsx src/index.ts chrome deepseek --headless  # Headless mode
```

This launches Chrome in debug mode, navigates to the provider's website, and waits for you to log in. It captures cookies + bearer tokens and saves them to `~/.webmodel-gateway/tokens.json`.

### 2. Start the Gateway (OpenAI-Compatible API)
```bash
npx tsx src/index.ts gateway   # Start server on localhost:3001
```

Then use it like any OpenAI-compatible API:
```bash
curl http://localhost:3001/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model": "deepseek/deepseek-chat", "messages": [{"role":"user","content":"Hello"}]}'
```

---

## Known Bugs & Fixes Applied (2026-03-30)

### Bug 1: `require()` not available in ESM (FIXED)
`src/chrome/launcher.ts` was using `require("node:fs")` etc. which fails in ESM context. Fixed by adding proper top-level imports at the top of the file:
```typescript
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
```
**Status: FIXED** — removed all `require()` calls, replaced with ES module imports.

### Bug 2: Playwright API — `chromium.launch()` rejects `--user-data-dir` (FIXED)
playwright-core v1.58.2 requires `userDataDir` as a parameter to `launchPersistentContext()`, not as a CLI arg. The code was passing `--user-data-dir` in the `args` array which causes this error:
```
browserType.launch: Pass userDataDir parameter to 'browserType.launchPersistentContext(userDataDir, options)' instead of specifying '--user-data-dir' argument
```
**Status: FIXED** — Changed `chromium.launch()` to `chromium.launchPersistentContext()` with `userDataDir` as a proper parameter. Also refactored to avoid holding a `Browser` reference (since `launchPersistentContext` returns `BrowserContext` directly).

### Bug 3: `userDataDir` variable shadowing (FIXED)
Original code had `const userDataDir = userDataDir ?? getTempProfileDir()` which caused `Cannot access 'userDataDir' before initialization` error due to the destructure already defining `userDataDir`.
**Status: FIXED** — Renamed to `profileDir` to avoid shadowing.

### Bug 4: Chrome path backslash issue on Windows (FIXED)
The bundled Chromium path from `chromium.executablePath()` uses backslashes on Windows. When checking with `fs.accessSync()`, the paths were being mangled because path concatenation with backslashes in template literals didn't escape properly. The fix was ensuring proper path handling and verifying the bundled Chromium path works.

### Bug 5: CLI routing — `chrome deepseek` not passing provider (PARTIAL)
Running `npx tsx src/index.ts chrome deepseek` currently routes to `src/chrome/launcher.ts` instead of running the full `runChrome()` flow in `index.ts`. This means the token saving step (`saveTokens()`) is bypassed. The workaround is to run `npx tsx src/chrome/launcher.ts deepseek` directly for now.
**Status: PARTIAL** — Both files exist, but routing needs verification. The launcher.ts has its own CLI main function that takes over.

---

## Architecture

```
Chrome (debug mode, CDP port 9222)
    │
    │  CDP interception: Cookie headers + Authorization Bearer tokens
    ▼
src/chrome/launcher.ts
    ├── launchChrome()          — spawns Chrome with debug port
    ├── CookieInterceptor class — captures cookies & bearer tokens per provider
    ├── captureDeepSeekLogin()  — navigate → detect session → wait for login → save
    └── captureQwenLogin()     — navigate → detect session → wait for login → save
           │
           ▼
~/.webmodel-gateway/tokens.json  (AuthTokens: cookie, bearer, userAgent, expiresAt)
           │
           ▼
src/auth/token-store.ts        — load/save/clear tokens
src/auth/auto-refresh.ts      — detect 401/403 → reopen Chrome → re-auth → retry
           │
           ▼
src/providers/
├── deepseek/
│   ├── client.ts               — chat completions (streaming + non-streaming)
│   ├── models.ts               — dynamic model discovery + fallback list
│   └── pow.ts                  — Proof-of-Work solver (SHA256 + WASM)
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
```

---

## Model Naming Convention

Format: `{provider}/{model-id}`

**DeepSeek models:**
- `deepseek/deepseek-chat` — DeepSeek V3
- `deepseek/deepseek-reasoner` — DeepSeek R1 (supports `thinking` field for token budget)
- `deepseek/deepseek-chatvision` — V3 Vision
- `deepseek/deepseek-reasonervision` — R1 Vision
- `deepseek/deepseek-light` — DeepSeek Light
- Search variants: `-search` suffix

**Qwen models:**
- `qwen/qwen-plus`, `qwen/qwen-turbo`, `qwen/qwen-max`, `qwen/qwen-long`
- Discovered dynamically at runtime

---

## Key Implementation Notes

- **DeepSeek requires Proof-of-Work** — `src/providers/deepseek/pow.ts` solves challenges via SHA256 (CPU) for difficulty <1000, or DeepSeekHashV1 (WASM) for higher difficulty
- **Token storage:** `~/.webmodel-gateway/tokens.json` (not in project)
- **Gateway routes** (`src/gateway/routes/chat.ts`, `src/gateway/routes/models.ts`) are empty directories — endpoints are currently embedded directly in `server.ts`
- **Qwen client** is incomplete — endpoints are placeholders needing reverse-engineering from the Qwen website
- **No tests** defined in package.json
- **playwright-core v1.58.2** is used — API differences from older versions (e.g., `launchPersistentContext` vs `launch`)

---

## Project Structure

```
webmodel-gateway/
├── src/
│   ├── index.ts                 # CLI entrypoint (chrome, gateway, status commands)
│   ├── chrome/
│   │   └── launcher.ts          # Chrome launch + CDP connection + login capture
│   ├── auth/
│   │   ├── token-store.ts       # ~/.webmodel-gateway/tokens.json read/write
│   │   └── auto-refresh.ts      # Detect expired tokens → re-auth automatically
│   ├── providers/
│   │   ├── deepseek/
│   │   │   ├── client.ts        # DeepSeek web API client
│   │   │   ├── models.ts       # Model discovery + fallback list
│   │   │   └── pow.ts          # PoW solver (WASM-based DeepSeekHashV1 + SHA256)
│   │   └── qwen/
│   │       ├── client.ts       # Qwen web API client (incomplete)
│   │       └── models.ts       # Model discovery (incomplete)
│   └── gateway/
│       └── server.ts           # Hono HTTP server on :3001
├── package.json
├── tsconfig.json
├── CLAUDE.md
├── ARCHITECTURE.md
└── .claude/agents/code-completer.md
```

---

## Build Commands

```bash
npm run build   # Compile TypeScript → dist/
npm run dev     # Run directly from source with tsx (no compile step)
npm run start   # Run built CLI from dist/
```

---

## Implementation Status (as of 2026-03-30)

✅ **Done:**
- `src/chrome/launcher.ts` — Chrome launch + login capture (FIXED)
- `src/auth/token-store.ts` — Token persistence
- `src/gateway/server.ts` — Basic gateway stub

🔲 **Pending/Incomplete:**
- `src/providers/deepseek/pow.ts` — Full PoW solver with WASM
- `src/providers/deepseek/client.ts` — DeepSeek chat completions
- `src/providers/deepseek/models.ts` — Dynamic model discovery
- `src/providers/qwen/client.ts` — Qwen chat completions + endpoint discovery
- `src/providers/qwen/models.ts` — Dynamic model discovery for Qwen
- `src/auth/auto-refresh.ts` — Token expiry detection + auto re-auth
- `src/gateway/routes/chat.ts` — Full streaming chat route (empty directory)
- `src/gateway/routes/models.ts` — Full models route (empty directory)