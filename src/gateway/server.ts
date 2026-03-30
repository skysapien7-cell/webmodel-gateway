/**
 * OpenAI-compatible HTTP Gateway — localhost:3001
 * Routes: /v1/chat/completions, /v1/models, /health
 */

import { Hono } from "hono";
import { loadTokens } from "../auth/token-store.js";
import { deepseekClient } from "../providers/deepseek/client.js";
import { qwenClient } from "../providers/qwen/client.js";

const app = new Hono();
const PORT = parseInt(process.env.PORT ?? "3001", 10);

// ---------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------

app.use("*", async (c, next) => {
  c.header("Access-Control-Allow-Origin", "*");
  c.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  c.header("Access-Control-Allow-Headers", "Content-Type, Authorization, openai-organization");
  if (c.req.method === "OPTIONS") return c.body(null, 204);
  await next();
});

// ---------------------------------------------------------------------------
// Health
// ---------------------------------------------------------------------------

app.get("/health", (c) => {
  const tokens = loadTokens();
  return c.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    providers: {
      deepseek: !!tokens.deepseek,
      qwen: !!tokens.qwen,
    },
  });
});

// ---------------------------------------------------------------------------
// GET /v1/models
// ---------------------------------------------------------------------------

app.get("/v1/models", async (c) => {
  const tokens = loadTokens();
  const data: Array<{
    id: string;
    object: string;
    created: number;
    owned_by: string;
    permission: unknown[];
    root: string;
  }> = [];

  if (tokens.deepseek) {
    try {
      const models = await deepseekClient.listModels(tokens.deepseek);
      for (const m of models) {
        data.push({
          id: `deepseek/${m.id}`,
          object: "model",
          created: Math.floor(Date.now() / 1000),
          owned_by: "deepseek",
          permission: [],
          root: `deepseek/${m.id}`,
        });
      }
    } catch (e) {
      console.warn("[Gateway] DeepSeek model list error:", e);
    }
  }

  if (tokens.qwen) {
    try {
      const models = await qwenClient.listModels(tokens.qwen);
      for (const m of models) {
        data.push({
          id: `qwen/${m.id}`,
          object: "model",
          created: Math.floor(Date.now() / 1000),
          owned_by: "qwen",
          permission: [],
          root: `qwen/${m.id}`,
        });
      }
    } catch (e) {
      console.warn("[Gateway] Qwen model list error:", e);
    }
  }

  return c.json({ object: "list", data });
});

// ---------------------------------------------------------------------------
// POST /v1/chat/completions
// ---------------------------------------------------------------------------

app.post("/v1/chat/completions", async (c) => {
  let body: Record<string, unknown>;
  try {
    body = await c.req.json<Record<string, unknown>>();
  } catch {
    return c.json({ error: { message: "Invalid JSON body", type: "invalid_request_error" } }, 400);
  }

  const { model, messages, stream, max_tokens, thinking } = body as {
    model?: string;
    messages?: unknown[];
    stream?: boolean;
    max_tokens?: number;
    thinking?: number;
  };

  if (!model || typeof model !== "string") {
    return c.json({ error: { message: "model is required", type: "invalid_request_error", code: "model_required" } }, 400);
  }
  if (!messages || !Array.isArray(messages)) {
    return c.json({ error: { message: "messages is required", type: "invalid_request_error", code: "messages_required" } }, 400);
  }

  const isStream = stream === true;

  // Parse provider prefix (e.g. "deepseek/deepseek-chat" → provider="deepseek")
  const slashIdx = model.indexOf("/");
  if (slashIdx === -1) {
    return c.json({ error: { message: `model must be prefixed with provider: 'deepseek/model-id' or 'qwen/model-id'`, type: "invalid_request_error" } }, 400);
  }
  const provider = model.slice(0, slashIdx);
  const modelId = model.slice(slashIdx + 1);

  const tokens = loadTokens();
  const creds = provider === "deepseek" ? tokens.deepseek : provider === "qwen" ? tokens.qwen : null;

  if (!creds) {
    return c.json({ error: { message: `No credentials for '${provider}'. Run: npx tsx src/index.ts chrome ${provider}`, type: "authentication_error" } }, 401);
  }

  // Normalize messages to {role, content}[]
  type Role = "system" | "user" | "assistant";
  const normalized: { role: Role; content: string }[] = (messages as Array<Record<string, unknown>>).map((m) => ({
    role: (String(m.role ?? "user")) as Role,
    content: Array.isArray(m.content) ? String((m.content as Array<Record<string, unknown>>).find((p) => p.type === "text")?.["text"] ?? "") : String(m.content ?? ""),
  }));

  try {
    let result: unknown;

    if (provider === "deepseek") {
      result = await deepseekClient.chatCompletions({
        credentials: creds,
        model: modelId,
        messages: normalized,
        stream: isStream,
        maxTokens: typeof max_tokens === "number" ? max_tokens : undefined,
        thinkingBudget: typeof thinking === "number" ? thinking : undefined,
      });
    } else {
      result = await qwenClient.chatCompletions({
        credentials: creds,
        model: modelId,
        messages: normalized,
        stream: isStream,
        maxTokens: typeof max_tokens === "number" ? max_tokens : undefined,
      });
    }

    if (isStream && result instanceof ReadableStream) {
      c.header("Content-Type", "text/event-stream");
      c.header("Cache-Control", "no-cache");
      c.header("Connection", "keep-alive");
      return c.body(result);
    }

    return c.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[Gateway] ${provider} error:`, msg);
    return c.json({ error: { message: msg, type: "api_error" } }, 500);
  }
});

// ---------------------------------------------------------------------------
// Misc OpenAI-compatible stubs
// ---------------------------------------------------------------------------

app.get("/v1", (c) => c.json({ object: "list", data: [] }));
app.post("/v1/embeddings", (c) => c.json({ error: { message: "Not implemented", type: "invalid_request_error" } }, 501));
app.post("/v1/completions", (c) => c.json({ error: { message: "Use /v1/chat/completions", type: "invalid_request_error" } }, 400));

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

export async function startGateway(port = PORT): Promise<void> {
  const { createServer } = await import("node:http");

  console.log(`[Gateway] OpenAI-compatible API on http://localhost:${port}`);
  console.log(`[Gateway] Endpoints:`);
  console.log(`[Gateway]   GET  /health`);
  console.log(`[Gateway]   GET  /v1/models`);
  console.log(`[Gateway]   POST /v1/chat/completions`);
  console.log();

  const server = createServer(async (req, res) => {
    try {
      // Convert Node.js IncomingMessage to Web Request
      const url = new URL(req.url ?? "/", `http://localhost:${port}`);
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === "string") headers[k] = v;
        else if (Array.isArray(v)) headers[k] = v.join(", ");
      }

      const rawBody: Uint8Array = await new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer) => chunks.push(chunk));
        req.on("end", () => resolve(new Uint8Array(Buffer.concat(chunks))));
        req.on("error", reject);
      });

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const reqInit: any = {
        method: req.method ?? "GET",
        headers,
        body: ["POST", "PUT", "PATCH"].includes(req.method ?? "") ? rawBody : undefined,
      };
      const request = new Request(url.toString(), reqInit);

      const response = await app.fetch(request);

      res.writeHead(response.status, Object.fromEntries(response.headers.entries()));

      if (response.body) {
        const reader = response.body.getReader();
        const pump = () => {
          reader.read().then(({ done, value }) => {
            if (done) { res.end(); return; }
            res.write(value);
            pump();
          }).catch(() => { res.end(); });
        };
        pump();
      } else {
        res.end();
      }
    } catch (err) {
      console.error("[Gateway] Request error:", err);
      res.writeHead(500);
      res.end("Internal Server Error");
    }
  });

  server.listen(port, () => {
    console.log(`[Gateway] Server running on port ${port}`);
  });
}