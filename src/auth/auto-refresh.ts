/**
 * Token Auto-Refresh
 *
 * Detects expired tokens (401/403 responses) and automatically:
 * 1. Reopens Chrome to the login page
 * 2. Waits for the user to re-authenticate
 * 3. Saves the new tokens
 * 4. Retries the original request
 */

import { loadTokens, saveTokens } from "./token-store.js";
import { captureDeepSeekLogin, captureQwenLogin } from "../chrome/launcher.js";
import type { AuthTokens } from "../chrome/launcher.js";

export interface RefreshResult {
  success: boolean;
  credentials?: AuthTokens;
  error?: string;
}

const MAX_RETRIES = 2;

/**
 * Check if an HTTP response indicates token expiry.
 */
export function isExpiredResponse(status: number, body?: string): boolean {
  if (status === 401 || status === 403) return true;
  if (status === 400 && body?.includes("token")) return true;
  if (status === 429) return true; // Rate limit might mean expired session
  return false;
}

/**
 * Attempt to re-authenticate with the given provider.
 * Opens Chrome (or reuses existing) and waits for new tokens.
 */
export async function refreshToken(
  provider: "deepseek" | "qwen",
  onProgress = console.log,
): Promise<RefreshResult> {
  onProgress(`[AutoRefresh] Token expired for ${provider}. Starting re-authentication...`);

  try {
    const result = provider === "deepseek"
      ? await captureDeepSeekLogin({ attachOnly: true, onProgress })
      : await captureQwenLogin({ attachOnly: true, onProgress });

    if (result.auth.cookie && result.auth.cookie.length > 10) {
      await saveTokens(result.auth);
      onProgress(`[AutoRefresh] New tokens saved for ${provider}.`);
      return { success: true, credentials: result.auth };
    } else {
      return { success: false, error: "Empty cookies after re-auth" };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    onProgress(`[AutoRefresh] Re-auth failed: ${msg}`);
    return { success: false, error: msg };
  }
}

/**
 * Wrap an API call with automatic token refresh on expiry.
 */
export async function withAutoRefresh<T>(
  provider: "deepseek" | "qwen",
  apiCall: (creds: AuthTokens) => Promise<T>,
  onProgress = console.log,
): Promise<T> {
  const tokens = loadTokens()[provider];

  if (!tokens) {
    throw new Error(
      `No tokens saved for ${provider}. Run: npx tsx src/index.ts chrome ${provider}`
    );
  }

  let lastError: unknown;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await apiCall(tokens);
    } catch (err) {
      lastError = err;

      // Check if it's an expiry error
      const isExpiry = err instanceof Error && (
        err.message.includes("401") ||
        err.message.includes("403") ||
        err.message.includes("expired") ||
        err.message.includes("unauthorized") ||
        err.message.includes("invalid")
      );

      if (!isExpiry || attempt >= MAX_RETRIES) {
        throw err;
      }

      onProgress(`[AutoRefresh] Attempt ${attempt + 1} failed. Refreshing token...`);

      const refresh = await refreshToken(provider, onProgress);
      if (!refresh.success) {
        throw new Error(`Token refresh failed: ${refresh.error}`);
      }
    }
  }

  throw lastError;
}
