/**
 * DeepSeek Provider — Model List
 *
 * Scans the DeepSeek website/API at runtime to discover all available models,
 * including reasoning models, search-enabled variants, etc.
 * Falls back to known models if discovery fails.
 */

import type { AuthTokens } from "../../chrome/launcher.js";

export interface DiscoveredModel {
  id: string;                // internal id used in API calls
  name: string;              // human-readable name
  apiId: string;             // prefixed id for gateway (e.g. "deepseek/deepseek-chat")
  reasoning: boolean;
  input: string[];
  output?: string[];
  contextWindow: number;
  maxTokens: number;
  searchEnabled?: boolean;
  vision?: boolean;
  cost?: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

export async function discoverModels(credentials: AuthTokens): Promise<DiscoveredModel[]> {
  // Try to fetch model list from DeepSeek API
  try {
    const res = await fetch("https://chat.deepseek.com/api/v0/models", {
      headers: {
        Cookie: credentials.cookie,
        "User-Agent": credentials.userAgent,
        "Content-Type": "application/json",
        Referer: "https://chat.deepseek.com/",
      },
    });

    if (res.ok) {
      const data = await res.json() as Record<string, unknown>;
      // If API returns structured model list, parse it
      // (DeepSeek may not expose this, so we also use a fallback)
      const models = extractModelsFromResponse(data);
      if (models.length > 0) return models;
    }
  } catch {
    // Network error — use fallback
  }

  // Fallback: hardcoded list of all known DeepSeek web models
  return FALLBACK_MODELS;
}

function extractModelsFromResponse(data: Record<string, unknown>): DiscoveredModel[] {
  // Try common response shapes
  const arr = (data.data as unknown[]) || (data.models as unknown[]) || (data.result as unknown[]);
  if (Array.isArray(arr) && arr.length > 0) {
    return arr.map((item) => parseModelEntry(item as Record<string, unknown>)).filter(Boolean) as DiscoveredModel[];
  }
  return [];
}

function parseModelEntry(entry: Record<string, unknown>): DiscoveredModel | null {
  const id = String(entry.id ?? entry.model_id ?? entry.name ?? "");
  const name = String(entry.name ?? entry.display_name ?? id);
  if (!id) return null;

  return {
    id,
    name,
    apiId: `deepseek/${id}`,
    reasoning: Boolean(entry.reasoning ?? (typeof entry.type === "string" && entry.type.includes("reasoning"))),
    input: Array.isArray(entry.input) ? entry.input as string[] : ["text"],
    output: Array.isArray(entry.output) ? entry.output as string[] : ["text"],
    contextWindow: Number(entry.context_window ?? entry.contextWindow ?? 64000),
    maxTokens: Number(entry.max_tokens ?? entry.maxTokens ?? 8192),
    searchEnabled: Boolean(entry.search_enabled ?? entry.searchEnabled),
    vision: Boolean(entry.vision ?? entry.multimodal),
  };
}

// ---------------------------------------------------------------------------
// Known DeepSeek models (updated from DeepSeek website, 2024-2025)
// ---------------------------------------------------------------------------

export const FALLBACK_MODELS: DiscoveredModel[] = [
  // ── DeepSeek V3 family ──────────────────────────────────────────────────
  {
    id: "deepseek-chat",
    name: "DeepSeek V3",
    apiId: "deepseek/deepseek-chat",
    reasoning: false,
    input: ["text"],
    contextWindow: 64_000,
    maxTokens: 8192,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  },
  {
    id: "deepseek-chat-search",
    name: "DeepSeek V3 (Search)",
    apiId: "deepseek/deepseek-chat-search",
    reasoning: false,
    input: ["text"],
    contextWindow: 64_000,
    maxTokens: 8192,
    searchEnabled: true,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  },
  // ── DeepSeek R1 family ──────────────────────────────────────────────────
  {
    id: "deepseek-reasoner",
    name: "DeepSeek R1",
    apiId: "deepseek/deepseek-reasoner",
    reasoning: true,
    input: ["text"],
    contextWindow: 64_000,
    maxTokens: 8192,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  },
  {
    id: "deepseek-reasoner-search",
    name: "DeepSeek R1 (Search)",
    apiId: "deepseek/deepseek-reasoner-search",
    reasoning: true,
    input: ["text"],
    contextWindow: 64_000,
    maxTokens: 8192,
    searchEnabled: true,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  },
  // ── Vision models ────────────────────────────────────────────────────────
  {
    id: "deepseek-chatvision",
    name: "DeepSeek V3 Vision",
    apiId: "deepseek/deepseek-chatvision",
    reasoning: false,
    input: ["text", "image"],
    contextWindow: 64_000,
    maxTokens: 8192,
    vision: true,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  },
  {
    id: "deepseek-reasonervision",
    name: "DeepSeek R1 Vision",
    apiId: "deepseek/deepseek-reasonervision",
    reasoning: true,
    input: ["text", "image"],
    contextWindow: 64_000,
    maxTokens: 8192,
    vision: true,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  },
  // ── Lite/fast variants (if available on website) ────────────────────────
  {
    id: "deepseek-light",
    name: "DeepSeek Light",
    apiId: "deepseek/deepseek-light",
    reasoning: false,
    input: ["text"],
    contextWindow: 32_000,
    maxTokens: 4096,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  },
];