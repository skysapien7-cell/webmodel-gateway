/**
 * Token Store — persists auth credentials to ~/.webmodel-gateway/tokens.json
 */

import { homedir } from "node:os";
import { join } from "node:path";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import type { AuthTokens } from "../chrome/launcher.js";

const TOKEN_DIR = join(homedir(), ".webmodel-gateway");
const TOKEN_FILE = join(TOKEN_DIR, "tokens.json");

export interface TokenStore {
  deepseek?: AuthTokens;
  qwen?: AuthTokens;
  lastUpdated: string;
}

function ensureDir(): void {
  try {
    mkdirSync(TOKEN_DIR, { recursive: true });
  } catch {
    // Already exists
  }
}

export function loadTokens(): TokenStore {
  ensureDir();
  if (!existsSync(TOKEN_FILE)) {
    return { lastUpdated: new Date().toISOString() };
  }
  try {
    const raw = readFileSync(TOKEN_FILE, "utf-8");
    return JSON.parse(raw) as TokenStore;
  } catch {
    return { lastUpdated: new Date().toISOString() };
  }
}

export async function saveTokens(tokens: AuthTokens): Promise<void> {
  ensureDir();
  const store = loadTokens();
  if (tokens.provider === "deepseek") {
    store.deepseek = tokens;
  } else if (tokens.provider === "qwen") {
    store.qwen = tokens;
  }
  store.lastUpdated = new Date().toISOString();
  writeFileSync(TOKEN_FILE, JSON.stringify(store, null, 2), "utf-8");
}

export async function getToken(provider: "deepseek" | "qwen"): Promise<AuthTokens | null> {
  const store = loadTokens();
  return store[provider] ?? null;
}

export async function clearTokens(provider?: "deepseek" | "qwen"): Promise<void> {
  if (provider) {
    const store = loadTokens();
    delete store[provider];
    store.lastUpdated = new Date().toISOString();
    writeFileSync(TOKEN_FILE, JSON.stringify(store, null, 2), "utf-8");
  } else {
    if (existsSync(TOKEN_FILE)) {
      // Don't delete the file, just clear contents
      writeFileSync(TOKEN_FILE, JSON.stringify({ lastUpdated: new Date().toISOString() }, null, 2));
    }
  }
}
