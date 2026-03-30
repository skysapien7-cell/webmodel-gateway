/**
 * DeepSeek Web API Client
 * Handles: PoW challenge + solve, chat completions, session management
 */

import crypto from "node:crypto";
import type { AuthTokens } from "../../chrome/launcher.js";
import type { DiscoveredModel } from "./models.js";
import { FALLBACK_MODELS } from "./models.js";
import { solvePow } from "./pow.js";

export interface DeepSeekCredentials extends AuthTokens {}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatCompletionOptions {
  credentials: DeepSeekCredentials;
  model: string;
  messages: ChatMessage[];
  stream?: boolean;
  maxTokens?: number;
  thinkingBudget?: number;   // token budget for thinking (R1 models)
  searchEnabled?: boolean;
  preempt?: boolean;
  parentMessageId?: string | null;
  signal?: AbortSignal;
}

// ---------------------------------------------------------------------------
// API Client
// ---------------------------------------------------------------------------

export class DeepSeekWebClient {
  constructor(private credentials: DeepSeekCredentials) {}

  private fetchHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      Cookie: this.credentials.cookie,
      "User-Agent": this.credentials.userAgent,
      "Content-Type": "application/json",
      Accept: "*/*",
      Referer: "https://chat.deepseek.com/",
      Origin: "https://chat.deepseek.com",
      "x-client-platform": "web",
      "x-client-version": "1.7.0",
      "x-app-version": "20241129.1",
      "x-client-locale": "zh_CN",
      "x-client-timezone-offset": "28800",
    };
    if (this.credentials.bearer) {
      headers["Authorization"] = `Bearer ${this.credentials.bearer}`;
    }
    return headers;
  }

  async validateSession(): Promise<boolean> {
    try {
      const res = await fetch("https://chat.deepseek.com/api/v0/users/current", {
        headers: this.fetchHeaders(),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async createPowChallenge(targetPath: string): Promise<DeepSeekPowChallenge> {
    const res = await fetch("https://chat.deepseek.com/api/v0/chat/create_pow_challenge", {
      method: "POST",
      headers: this.fetchHeaders(),
      body: JSON.stringify({ target_path: targetPath }),
    });

    if (!res.ok) {
      throw new Error(`PoW challenge failed: ${res.status} ${await res.text()}`);
    }

    const data = await res.json() as DeepSeekPowResponse;
    const challenge = data.data?.biz_data?.challenge
      || data.data?.challenge
      || data.challenge;

    if (!challenge) {
      throw new Error(`PoW challenge missing in response. Keys: ${Object.keys(data)}`);
    }
    return challenge;
  }

  async createChatSession(): Promise<{ biz_id: string; chat_session_id: string; title: string }> {
    const res = await fetch("https://chat.deepseek.com/api/v0/chat_session/create", {
      method: "POST",
      headers: this.fetchHeaders(),
      body: JSON.stringify({}),
    });

    if (!res.ok) {
      throw new Error(`Create session failed: ${res.status} ${await res.text()}`);
    }

    const data = await res.json() as { data?: { biz_data?: Record<string, unknown> } };
    const bd = data.data?.biz_data ?? {};
    return {
      biz_id: String(bd.biz_id ?? ""),
      chat_session_id: String(bd.id ?? bd.chat_session_id ?? ""),
      title: String(bd.title ?? ""),
    };
  }

  async chatCompletions(opts: ChatCompletionOptions): Promise<unknown> {
    const {
      credentials: _creds,
      model,
      messages,
      stream = false,
      maxTokens,
      thinkingBudget,
      searchEnabled = true,
      preempt = false,
      parentMessageId = null,
      signal,
    } = opts;

    const c = this.credentials;
    const thinkingEnabled = model.includes("reasoner") || model.includes("reasoning");

    // Build prompt from messages
    const prompt = buildPrompt(messages, thinkingEnabled);

    // 1. Create PoW challenge
    const targetPath = "/api/v0/chat/completion";
    const challenge = await this.createPowChallenge(targetPath);

    // 2. Solve PoW
    const answer = await solvePow(challenge);
    const powResponse = Buffer.from(JSON.stringify({ ...challenge, answer, target_path: targetPath })).toString("base64");

    // 3. Send chat completion
    const url = `https://chat.deepseek.com${targetPath}`;
    const body: Record<string, unknown> = {
      chat_session_id: "",           // filled below
      parent_message_id: parentMessageId,
      prompt,
      ref_file_ids: [],
      thinking_enabled: thinkingEnabled,
      thinking_budget: thinkingBudget ?? (thinkingEnabled ? 16000 : undefined),
      search_enabled: searchEnabled,
      preempt,
    };

    const res = await fetch(url, {
      method: "POST",
      headers: {
        ...this.fetchHeaders(),
        "x-ds-pow-response": powResponse,
      },
      body: JSON.stringify(body),
      signal,
    });

    if (!res.ok) {
      throw new Error(`Chat completion failed: ${res.status} ${await res.text()}`);
    }

    if (stream) {
      return res.body!;
    }

    // Non-streaming: read full response
    const data = await res.json();
    return parseChatResponse(data, model);
  }
}

// ---------------------------------------------------------------------------
// Prompt builder
// ---------------------------------------------------------------------------

function buildPrompt(messages: ChatMessage[], thinkingEnabled: boolean): string {
  const parts: string[] = [];

  for (const m of messages) {
    if (m.role === "system") {
      parts.push(`System: ${m.content}`);
    } else if (m.role === "user") {
      parts.push(`User: ${m.content}`);
    } else {
      parts.push(`Assistant: ${m.content}`);
    }
  }

  return parts.join("\n\n");
}

// ---------------------------------------------------------------------------
// Response parsing (non-streaming)
// ---------------------------------------------------------------------------

interface DeepSeekResponse {
  id?: string;
  model?: string;
  choices?: Array<{
    message?: { role?: string; content?: string };
    finish_reason?: string;
  }>;
  error?: { message?: string };
}

function parseChatResponse(data: DeepSeekResponse, model: string): Record<string, unknown> {
  if (data.error) {
    throw new Error(`DeepSeek API error: ${data.error.message}`);
  }

  const choice = data.choices?.[0];
  const message = choice?.message;

  return {
    id: data.id ?? `deepseek-${Date.now()}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        message: {
          role: message?.role ?? "assistant",
          content: message?.content ?? "",
        },
        finish_reason: choice?.finish_reason ?? "stop",
      },
    ],
    usage: {
      prompt_tokens: 0,
      completion_tokens: 0,
      total_tokens: 0,
    },
  };
}

// ---------------------------------------------------------------------------
// Model discovery
// ---------------------------------------------------------------------------

export async function listModels(_credentials: AuthTokens): Promise<DiscoveredModel[]> {
  // Try to discover from API first
  try {
    const res = await fetch("https://chat.deepseek.com/api/v0/models", {
      headers: {
        Cookie: _credentials.cookie,
        "User-Agent": _credentials.userAgent,
        Referer: "https://chat.deepseek.com/",
      },
    });
    if (res.ok) {
      const data = await res.json() as Record<string, unknown>;
      const models = extractModels(data);
      if (models.length > 0) return models;
    }
  } catch {
    // fall through
  }

  return FALLBACK_MODELS;
}

function extractModels(data: Record<string, unknown>): DiscoveredModel[] {
  const arr = (data.data as unknown[]) || (data.models as unknown[]) || [];
  return arr
    .map((item) => {
      const e = item as Record<string, unknown>;
      const id = String(e.id ?? e.model_id ?? "");
      if (!id) return null;
      return {
        id,
        name: String(e.name ?? e.display_name ?? id),
        apiId: `deepseek/${id}`,
        reasoning: Boolean(e.reasoning ?? (typeof e.type === "string" && e.type.includes("reasoning"))),
        input: Array.isArray(e.input) ? e.input as string[] : ["text"],
        output: Array.isArray(e.output) ? e.output as string[] : ["text"],
        contextWindow: Number(e.context_window ?? 64000),
        maxTokens: Number(e.max_tokens ?? 8192),
        searchEnabled: Boolean(e.search_enabled),
        vision: Boolean(e.vision ?? e.multimodal),
      };
    })
    .filter(Boolean) as DiscoveredModel[];
}

// ---------------------------------------------------------------------------
// Module-level client for gateway
// ---------------------------------------------------------------------------

export const deepseekClient = {
  async chatCompletions(opts: ChatCompletionOptions) {
    const client = new DeepSeekWebClient(opts.credentials);
    return client.chatCompletions(opts);
  },

  async listModels(credentials: AuthTokens) {
    return listModels(credentials);
  },

  async validateSession(credentials: AuthTokens) {
    const client = new DeepSeekWebClient(credentials);
    return client.validateSession();
  },
};

// ---------------------------------------------------------------------------
// Types (inline for this file)
// ---------------------------------------------------------------------------

interface DeepSeekPowChallenge {
  algorithm: string;
  challenge: string;
  difficulty: number;
  salt: string;
  signature: string;
  expire_at?: number;
}

interface DeepSeekPowResponse {
  data?: { biz_data?: { challenge?: DeepSeekPowChallenge }; challenge?: DeepSeekPowChallenge };
  challenge?: DeepSeekPowChallenge;
}
