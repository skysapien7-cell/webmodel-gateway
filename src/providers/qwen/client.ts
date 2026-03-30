/**
 * Qwen Web API Client
 * Handles: auth, chat completions, session management
 *
 * NOTE: The Qwen web API endpoints need to be reverse-engineered from the
 * chat.qwen.ai website. The endpoints below are initial guesses based on
 * common Tongyi/Dash patterns. They MUST be verified by inspecting actual
 * network requests from the Qwen website.
 */

import type { AuthTokens } from "../../chrome/launcher.js";
import type { QwenModel } from "./models.js";
import { FALLBACK_MODELS } from "./models.js";

export interface QwenCredentials extends AuthTokens {}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatCompletionOptions {
  credentials: QwenCredentials;
  model: string;
  messages: ChatMessage[];
  stream?: boolean;
  maxTokens?: number;
  temperature?: number;
  topP?: number;
  searchEnabled?: boolean;
  signal?: AbortSignal;
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

export class QwenWebClient {
  constructor(private credentials: QwenCredentials) {}

  private headers(): Record<string, string> {
    const h: Record<string, string> = {
      Cookie: this.credentials.cookie,
      "User-Agent": this.credentials.userAgent,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Referer: "https://chat.qwen.ai/",
      Origin: "https://chat.qwen.ai",
    };
    if (this.credentials.bearer) {
      h["Authorization"] = `Bearer ${this.credentials.bearer}`;
    }
    return h;
  }

  /**
   * Try to validate session. Not all Qwen endpoints are public.
   */
  async validateSession(): Promise<boolean> {
    // Try common profile endpoint
    const endpoints = [
      "https://chat.qwen.ai/api/xxdm/v1/profile",
      "https://dash.tongyi.com/api/xxdm/v1/profile",
      "https://tongyi.aliyun.com/api/xxdm/v1/profile",
    ];

    for (const url of endpoints) {
      try {
        const res = await fetch(url, {
          headers: this.headers(),
        });
        if (res.ok) return true;
      } catch {
        // try next
      }
    }
    return false;
  }

  /**
   * Fetch the list of available models from Qwen API.
   */
  async listModels(): Promise<QwenModel[]> {
    const endpoints = [
      "https://chat.qwen.ai/api/xxdm/v1/models",
      "https://dash.tongyi.com/api/xxdm/v1/models",
    ];

    for (const url of endpoints) {
      try {
        const res = await fetch(url, { headers: this.headers() });
        if (res.ok) {
          const data = await res.json() as Record<string, unknown>;
          const models = parseModels(data);
          if (models.length > 0) return models;
        }
      } catch {
        // try next
      }
    }

    return FALLBACK_MODELS;
  }

  /**
   * Send a chat completion request.
   *
   * ENDPOINTS TO VERIFY: The chat completion URL below is a placeholder.
   * You MUST use Chrome DevTools to find the actual endpoint:
   * 1. Open https://chat.qwen.ai
   * 2. Open DevTools (F12) → Network tab
   * 3. Send a message
   * 4. Find the actual request URL and headers
   * 5. Update CHAT_COMPLETION_URL below
   */
  async chatCompletions(opts: ChatCompletionOptions): Promise<unknown> {
    const {
      model,
      messages,
      stream = false,
      maxTokens,
      temperature,
      topP,
      signal,
    } = opts;

    // IMPORTANT: Verify this endpoint by inspecting actual Qwen web requests!
    const CHAT_COMPLETION_URL = "https://chat.qwen.ai/api/xxdm/v1/chat/completions";

    // Build request body (OpenAI-compatible format)
    const body: Record<string, unknown> = {
      model,
      messages,
      stream,
      ...(maxTokens !== undefined ? { max_tokens: maxTokens } : {}),
      ...(temperature !== undefined ? { temperature } : {}),
      ...(topP !== undefined ? { top_p: topP } : {}),
    };

    const res = await fetch(CHAT_COMPLETION_URL, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(body),
      signal,
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Qwen API error ${res.status}: ${text}`);
    }

    if (stream) {
      return res.body!;
    }

    return res.json();
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function parseModels(data: Record<string, unknown>): QwenModel[] {
  const arr = (data.data as unknown[]) || (data.models as unknown[]) || [];
  return arr
    .map((item) => {
      const e = item as Record<string, unknown>;
      const id = String(e.id ?? e.model_id ?? "");
      if (!id) return null;
      return {
        id,
        name: String(e.name ?? id),
        apiId: `qwen/${id}`,
        input: Array.isArray(e.input) ? e.input as string[] : ["text"],
        output: Array.isArray(e.output) ? e.output as string[] : ["text"],
        contextWindow: Number(e.context_window ?? 128_000),
        maxTokens: Number(e.max_tokens ?? 8192),
        vision: Boolean(e.vision),
        searchEnabled: Boolean(e.search_enabled),
      };
    })
    .filter(Boolean) as QwenModel[];
}

// ---------------------------------------------------------------------------
// Module-level client
// ---------------------------------------------------------------------------

export const qwenClient = {
  async chatCompletions(opts: ChatCompletionOptions) {
    const client = new QwenWebClient(opts.credentials);
    return client.chatCompletions(opts);
  },

  async listModels(credentials: AuthTokens) {
    const client = new QwenWebClient(credentials);
    return client.listModels();
  },

  async validateSession(credentials: AuthTokens) {
    const client = new QwenWebClient(credentials);
    return client.validateSession();
  },
};
