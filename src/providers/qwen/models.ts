/**
 * Qwen Web Models — dynamic discovery + fallback list
 *
 * Dynamically fetches available models from the Qwen/Tongyi API at runtime.
 * Falls back to known models if discovery fails.
 */

import type { AuthTokens } from "../../chrome/launcher.js";

export interface QwenModel {
  id: string;
  name: string;
  apiId: string;
  input: string[];
  output?: string[];
  contextWindow: number;
  maxTokens: number;
  vision?: boolean;
  searchEnabled?: boolean;
}

// ---------------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------------

export async function discoverModels(credentials: AuthTokens): Promise<QwenModel[]> {
  // Try multiple discovery endpoints
  const endpoints = [
    "https://chat.qwen.ai/api/xxdm/v1/models",
    "https://dash.tongyi.com/api/xxdm/v1/models",
    "https://tongyi.aliyun.com/api/xxdm/v1/models",
  ];

  for (const url of endpoints) {
    try {
      const res = await fetch(url, {
        headers: {
          Cookie: credentials.cookie,
          "User-Agent": credentials.userAgent,
          Referer: "https://chat.qwen.ai/",
          Origin: "https://chat.qwen.ai",
        },
      });
      if (res.ok) {
        const data = await res.json() as Record<string, unknown>;
        const models = parseModels(data);
        if (models.length > 0) return models;
      }
    } catch {
      // Try next endpoint
    }
  }

  return FALLBACK_MODELS;
}

function parseModels(data: Record<string, unknown>): QwenModel[] {
  const arr = (data.data as unknown[])
    || (data.models as unknown[])
    || (data.result as unknown[])
    || [];
  return arr
    .map((item) => {
      const e = item as Record<string, unknown>;
      const id = String(e.id ?? e.model_id ?? e.name ?? "");
      if (!id) return null;
      return {
        id,
        name: String(e.name ?? e.display_name ?? id),
        apiId: `qwen/${id}`,
        input: Array.isArray(e.input) ? e.input as string[] : ["text"],
        output: Array.isArray(e.output) ? e.output as string[] : ["text"],
        contextWindow: Number(e.context_window ?? 128_000),
        maxTokens: Number(e.max_tokens ?? 8192),
        vision: Boolean(e.vision ?? e.multimodal),
        searchEnabled: Boolean(e.search_enabled),
      };
    })
    .filter(Boolean) as QwenModel[];
}

// ---------------------------------------------------------------------------
// Fallback list (from Qwen website — update regularly!)
// ---------------------------------------------------------------------------

export const FALLBACK_MODELS: QwenModel[] = [
  {
    id: "qwen-plus",
    name: "Qwen Plus",
    apiId: "qwen/qwen-plus",
    input: ["text"],
    contextWindow: 128_000,
    maxTokens: 8192,
  },
  {
    id: "qwen-turbo",
    name: "Qwen Turbo",
    apiId: "qwen/qwen-turbo",
    input: ["text"],
    contextWindow: 128_000,
    maxTokens: 8192,
  },
  {
    id: "qwen-max",
    name: "Qwen Max",
    apiId: "qwen/qwen-max",
    input: ["text"],
    contextWindow: 128_000,
    maxTokens: 8192,
  },
  {
    id: "qwen-long",
    name: "Qwen Long",
    apiId: "qwen/qwen-long",
    input: ["text"],
    contextWindow: 128_000,
    maxTokens: 8192,
  },
  {
    id: "qwen-plus-search",
    name: "Qwen Plus (Search)",
    apiId: "qwen/qwen-plus-search",
    input: ["text"],
    contextWindow: 128_000,
    maxTokens: 8192,
    searchEnabled: true,
  },
  {
    id: "qwen-vl-plus",
    name: "Qwen VL Plus",
    apiId: "qwen/qwen-vl-plus",
    input: ["text", "image"],
    contextWindow: 128_000,
    maxTokens: 8192,
    vision: true,
  },
  {
    id: "qwen-vl-max",
    name: "Qwen VL Max",
    apiId: "qwen/qwen-vl-max",
    input: ["text", "image"],
    contextWindow: 128_000,
    maxTokens: 8192,
    vision: true,
  },
  {
    id: "qwen-math-plus",
    name: "Qwen Math Plus",
    apiId: "qwen/qwen-math-plus",
    input: ["text"],
    contextWindow: 128_000,
    maxTokens: 8192,
  },
];
