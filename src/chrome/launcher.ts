/**
 * Chrome Launcher + CDP Interceptor
 *
 * Launches Chrome in debug mode (CDP port 9222) and provides:
 * - WebSocket CDP connection
 * - Cookie interception (read/filter/stream)
 * - Authorization header interception
 * - Login page navigation and session capture
 *
 * Usage:
 *   npx tsx src/chrome/launcher.ts
 *   npx tsx src/chrome/launcher.ts --attach    # Attach to existing Chrome
 */

import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import WebSocket from "ws";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AuthTokens {
  provider: "deepseek" | "qwen";
  cookie: string;          // Full cookie header string (name=value; name=value...)
  bearer?: string;         // Bearer token (if found)
  userAgent: string;
  expiresAt?: number;      // Unix timestamp (ms) when session expires
}

export interface LoginResult {
  provider: "deepseek" | "qwen";
  auth: AuthTokens;
  pageUrl: string;
}

export interface LauncherOptions {
  cdpPort?: number;         // Default: 9222
  attachOnly?: boolean;     // Don't launch Chrome, attach to existing
  headless?: boolean;
  userDataDir?: string;    // Chrome profile path (persistent session)
  onProgress?: (msg: string) => void;
}

// ---------------------------------------------------------------------------
// Chrome Path Resolution (Windows)
// ---------------------------------------------------------------------------

function findChromeWindows(): string[] {
  // Use Playwright's bundled Chromium — most reliable on Windows
  const bundled = chromium.executablePath();

  const windowsPaths = [
    bundled,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    process.env.LOCALAPPDATA + "\\Google\\Chrome\\Application\\chrome.exe",
  ];

  return windowsPaths.filter((p) => {
    try {
      fs.accessSync(p);
      return true;
    } catch {
      return false;
    }
  });
}

function findChromeMac(): string[] {
  const paths = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  ];
  return paths.filter((p) => {
    try {
      fs.accessSync(p);
      return true;
    } catch {
      return false;
    }
  });
}

function findChromeLinux(): string[] {
  const paths = [
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/snap/bin/chromium",
  ];
  return paths.filter((p) => {
    try {
      fs.accessSync(p);
      return true;
    } catch {
      return false;
    }
  });
}

function findChrome(): string {
  const platform = process.platform;
  let candidates: string[];

  if (platform === "win32") {
    candidates = findChromeWindows();
  } else if (platform === "darwin") {
    candidates = findChromeMac();
  } else {
    candidates = findChromeLinux();
  }

  if (candidates.length === 0) {
    throw new Error(
      `Chrome not found. Please install Chrome or Chromium.\n` +
      `On Windows: Download from https://www.google.com/chrome/\n` +
      `On macOS: brew install --cask google-chrome\n` +
      `On Linux: sudo apt install chromium-browser or google-chrome-stable`
    );
  }

  return candidates[0];
}

// ---------------------------------------------------------------------------
// Chrome Launch
// ---------------------------------------------------------------------------

export interface ChromeInstance {
  chromePath: string;
  cdpPort: number;
  wsUrl: string;
  context: BrowserContext;
  page: Page;
  /** Call to stop Chrome. Calls browser.close() if we launched it. */
  stop: () => Promise<void>;
}

async function getWebSocketUrl(cdpPort: number, timeout = 15000): Promise<string | null> {
  const start = Date.now();
  const debugUrl = `http://127.0.0.1:${cdpPort}/json`;

  while (Date.now() - start < timeout) {
    try {
      const res = await fetch(debugUrl);
      if (res.ok) {
        const data = (await res.json()) as Array<{ webSocketDebuggerUrl?: string }>;
        const ws = data[0]?.webSocketDebuggerUrl;
        if (ws) return ws;
      }
    } catch {
      // Chrome not ready yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

export async function launchChrome(opts: LauncherOptions = {}): Promise<ChromeInstance> {
  const {
    cdpPort = 9222,
    attachOnly = false,
    headless = false,
    userDataDir,
    onProgress = console.log,
  } = opts;

  const chromePath = findChrome();
  let wsUrl: string | null = null;
  let context: BrowserContext;
  let stopBrowser: () => Promise<void>;

  if (attachOnly) {
    onProgress(`[Chrome] Attaching to existing Chrome on port ${cdpPort}...`);
    wsUrl = await getWebSocketUrl(cdpPort, 10000);
    if (!wsUrl) {
      throw new Error(
        `Could not connect to Chrome on port ${cdpPort}. ` +
        `Make sure Chrome is running with: --remote-debugging-port=${cdpPort}`
      );
    }
    const browser = await chromium.connectOverCDP(wsUrl);
    onProgress(`[Chrome] Connected to existing Chrome.`);
    context = browser.contexts()[0] ?? (await browser.newContext());
    stopBrowser = () => browser.close();
  } else {
    // Kill any existing Chrome on this port
    await killChromeOnPort(cdpPort, onProgress);

    const profileDir = userDataDir ?? getTempProfileDir();

    onProgress(`[Chrome] Launching Chrome (port=${cdpPort}, headless=${headless})...`);
    const args = [
      `--remote-debugging-port=${cdpPort}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--disable-popup-blocking",
      "--disable-notifications",
      "--disable-infobars",
      "--disable-web-security",
      "--disable-features=IsolateOrigins,site-per-process",
      "--disable-dev-shm-usage",
    ];

    if (headless) {
      args.push("--headless=new");
    }

    context = await chromium.launchPersistentContext(chromePath, {
      executablePath: chromePath,
      args,
      userDataDir: profileDir,
    });

    wsUrl = await getWebSocketUrl(cdpPort, 10000);
    if (!wsUrl) {
      throw new Error("Failed to get Chrome WebSocket URL after launch.");
    }
    onProgress(`[Chrome] Chrome launched. WS URL: ${wsUrl}`);
    stopBrowser = () => context.close();
  }

  const page = context.pages()[0] ?? (await context.newPage());

  return {
    chromePath,
    cdpPort,
    wsUrl: wsUrl!,
    context,
    page,
    stop: stopBrowser,
  };
}

// ---------------------------------------------------------------------------
// Kill existing Chrome on port
// ---------------------------------------------------------------------------

async function killChromeOnPort(port: number, onProgress: (msg: string) => void): Promise<void> {
  if (process.platform === "win32") {
    try {
      const { execSync } = await import("node:child_process");
      execSync(`netstat -ano | findstr :${port}`, { stdio: "pipe" });
      // Try to kill process using that port
      const output = execSync(`for /f "tokens=5" %a in ('netstat -ano ^| findstr :${port}') do @echo %a`, {
        encoding: "utf-8",
      }).trim();
      const pids = output.split("\n").map((s) => s.trim()).filter(Boolean);
      for (const pid of pids) {
        try {
          execSync(`taskkill /PID ${pid} /F`, { stdio: "ignore" });
          onProgress(`[Chrome] Killed process ${pid} on port ${port}`);
        } catch {
          // Process may have already exited
        }
      }
    } catch {
      // No process on port
    }
  }
}

function getTempProfileDir(): string {
  return path.join(os.tmpdir(), `webmodel-chrome-profile-${process.pid}`);
}

// ---------------------------------------------------------------------------
// Cookie Interceptor
// ---------------------------------------------------------------------------

export interface CookieInfo {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
}

export class CookieInterceptor {
  private cookies: CookieInfo[] = [];
  private pendingResolvers: Array<(cookies: CookieInfo[]) => void> = [];
  private lastUpdate = Date.now();

  constructor(
    private page: Page,
    private context: BrowserContext,
    private urls: string[],
  ) {}

  start(): void {
    // Listen for all request headers to capture Authorization cookies
    this.page.on("request", (req) => {
      for (const url of this.urls) {
        if (req.url().includes(url)) {
          const headers = req.headers();
          // Capture Authorization header (bearer token)
          if (headers["authorization"] && !this.hasAuthHeader()) {
            const auth = headers["authorization"];
            if (auth.startsWith("Bearer ")) {
              this.emit({ name: "__bearer", value: auth.slice(7) });
            }
          }
          // Capture cookie from request headers
          if (headers["cookie"]) {
            const pairs = headers["cookie"].split(";").map((s) => s.trim());
            for (const pair of pairs) {
              const idx = pair.indexOf("=");
              if (idx > 0) {
                this.emit({
                  name: pair.slice(0, idx),
                  value: pair.slice(idx + 1),
                });
              }
            }
          }
        }
      }
    });

    // Periodically refresh cookies from browser context
    this.page.on("response", async (res) => {
      for (const url of this.urls) {
        if (res.url().includes(url) && res.ok()) {
          await this.refreshCookies();
          break;
        }
      }
    });

    // Also poll every 3 seconds to catch cookies set via JS
    setInterval(() => {
      this.refreshCookies().catch(() => {});
    }, 3000);
  }

  private async refreshCookies(): Promise<void> {
    try {
      const cookies = await this.context.cookies(this.urls);
      const updated = cookies.map((c) => ({
        name: c.name,
        value: c.value,
        domain: c.domain,
        path: c.path,
        expires: c.expires,
        httpOnly: c.httpOnly,
        secure: c.secure,
      }));
      this.cookies = updated;
      this.lastUpdate = Date.now();
    } catch {
      // Context may be closed
    }
  }

  private emit(cookie: CookieInfo): void {
    const existing = this.cookies.findIndex((c) => c.name === cookie.name);
    if (existing >= 0) {
      this.cookies[existing] = cookie;
    } else {
      this.cookies.push(cookie);
    }
    this.lastUpdate = Date.now();
    // Resolve any pending waiters
    for (const resolve of this.pendingResolvers.splice(0)) {
      resolve([...this.cookies]);
    }
  }

  private hasAuthHeader(): boolean {
    return this.cookies.some((c) => c.name === "__bearer");
  }

  getCookieString(): string {
    return this.cookies
      .filter((c) => c.name !== "__bearer")
      .map((c) => `${c.name}=${c.value}`)
      .join("; ");
  }

  getBearer(): string | undefined {
    return this.cookies.find((c) => c.name === "__bearer")?.value;
  }

  getAll(): CookieInfo[] {
    return [...this.cookies];
  }

  waitForCookies(minCount = 1, timeoutMs = 300000): Promise<CookieInfo[]> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.pendingResolvers.indexOf(resolve as never);
        if (idx >= 0) this.pendingResolvers.splice(idx, 1);
        reject(new Error(`Timeout waiting for cookies after ${timeoutMs}ms`));
      }, timeoutMs);

      if (this.cookies.length >= minCount) {
        clearTimeout(timer);
        resolve([...this.cookies]);
      } else {
        this.pendingResolvers.push((cookies) => {
          clearTimeout(timer);
          resolve(cookies);
        });
      }
    });
  }
}

// ---------------------------------------------------------------------------
// Login Capture — DeepSeek
// ---------------------------------------------------------------------------

export async function captureDeepSeekLogin(opts: LauncherOptions = {}): Promise<LoginResult> {
  const { onProgress = console.log } = opts;

  const chrome = await launchChrome({ ...opts, onProgress });

  try {
    const interceptor = new CookieInterceptor(
      chrome.page,
      chrome.context,
      ["deepseek.com", "chat.deepseek.com"],
    );
    interceptor.start();

    await chrome.page.goto("https://chat.deepseek.com", { waitUntil: "domcontentloaded" });
    const userAgent = await chrome.page.evaluate(() => navigator.userAgent);
    onProgress("[DeepSeek] Page loaded. Waiting for login...");

    // Try to detect existing session first
    const existingCookies = await chrome.context.cookies(["https://chat.deepseek.com"]);
    if (existingCookies.some((c) => c.name.includes("d_id") || c.name.includes("session"))) {
      onProgress("[DeepSeek] Found existing session, checking validity...");

      // Try to fetch user info to validate session
      const cookieStr = existingCookies.map((c) => `${c.name}=${c.value}`).join("; ");
      try {
        const res = await chrome.page.request.get("https://chat.deepseek.com/api/v0/users/current", {
          headers: { Cookie: cookieStr },
        });
        if (res.ok()) {
          const data = await res.json();
          const bearer = (data as Record<string, unknown>)?.data
            ? (data.data as Record<string, unknown>)?.biz_data
              ? ((data.data as Record<string, unknown>).biz_data as Record<string, unknown>)?.token as string
              : undefined
            : undefined;

          onProgress("[DeepSeek] Existing session is valid!");
          return {
            provider: "deepseek",
            auth: {
              provider: "deepseek",
              cookie: cookieStr,
              bearer,
              userAgent,
            },
            pageUrl: chrome.page.url(),
          };
        }
      } catch {
        onProgress("[DeepSeek] Existing session expired, need re-login.");
      }
    }

    // No valid session — wait for login
    onProgress("[DeepSeek] No valid session. Please log in to DeepSeek in the browser window...");

    // Wait for auth cookies + bearer
    const cookies = await interceptor.waitForCookies(3, 300000);

    // Extract bearer from cookies or interceptor
    let bearer = interceptor.getBearer();
    if (!bearer) {
      // Try to get from localStorage
      try {
        const ls = await chrome.page.evaluate(() => {
          const data: Record<string, string> = {};
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k) data[k] = localStorage.getItem(k) || "";
          }
          return data;
        });
        for (const [, val] of Object.entries(ls)) {
          if (val.includes("token") && val.length > 30) {
            try {
              const parsed = JSON.parse(val);
              bearer = (parsed.token as string) || (parsed.access_token as string) || bearer;
            } catch {
              if (val.length > 30 && !val.includes("<")) bearer = val;
            }
          }
        }
      } catch {
        // Ignore localStorage errors
      }
    }

    onProgress(`[DeepSeek] Login captured! Cookies: ${cookies.length}`);

    return {
      provider: "deepseek",
      auth: {
        provider: "deepseek",
        cookie: interceptor.getCookieString(),
        bearer,
        userAgent,
      },
      pageUrl: chrome.page.url(),
    };
  } finally {
    // Don't close browser — let caller decide when to stop
  }
}

// ---------------------------------------------------------------------------
// Login Capture — Qwen
// ---------------------------------------------------------------------------

export async function captureQwenLogin(opts: LauncherOptions = {}): Promise<LoginResult> {
  const { onProgress = console.log } = opts;

  const chrome = await launchChrome({ ...opts, onProgress });

  try {
    const interceptor = new CookieInterceptor(
      chrome.page,
      chrome.context,
      ["qwen.ai", "chat.qwen.ai", "tongyi.aliyun.com"],
    );
    interceptor.start();

    await chrome.page.goto("https://chat.qwen.ai", { waitUntil: "domcontentloaded" });
    const userAgent = await chrome.page.evaluate(() => navigator.userAgent);
    onProgress("[Qwen] Page loaded. Waiting for login...");

    // Try to detect existing session
    const existingCookies = await chrome.context.cookies(["https://chat.qwen.ai", "https://qwen.ai"]);
    if (existingCookies.some((c) => c.name.includes("session") || c.name.includes("token"))) {
      onProgress("[Qwen] Found existing session, checking validity...");
      const cookieStr = existingCookies.map((c) => `${c.name}=${c.value}`).join("; ");

      try {
        // Qwen may have a profile/me endpoint
        const res = await chrome.page.request.get("https://chat.qwen.ai/api/xxdm/v1/profile", {
          headers: { Cookie: cookieStr, "User-Agent": userAgent },
        });
        if (res.ok()) {
          onProgress("[Qwen] Existing session is valid!");
          return {
            provider: "qwen",
            auth: {
              provider: "qwen",
              cookie: cookieStr,
              bearer: interceptor.getBearer(),
              userAgent,
            },
            pageUrl: chrome.page.url(),
          };
        }
      } catch {
        onProgress("[Qwen] Existing session expired, need re-login.");
      }
    }

    onProgress("[Qwen] No valid session. Please log in to Qwen in the browser window...");

    const cookies = await interceptor.waitForCookies(3, 300000);

    // Try to extract bearer from requests
    let bearer = interceptor.getBearer();
    if (!bearer) {
      try {
        const ls = await chrome.page.evaluate(() => {
          const data: Record<string, string> = {};
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k) data[k] = localStorage.getItem(k) || "";
          }
          return data;
        });
        for (const [key, val] of Object.entries(ls)) {
          if (
            (key.toLowerCase().includes("token") || key.toLowerCase().includes("auth")) &&
            val.length > 20
          ) {
            bearer = val;
            break;
          }
        }
      } catch {
        // Ignore
      }
    }

    onProgress(`[Qwen] Login captured! Cookies: ${cookies.length}`);

    return {
      provider: "qwen",
      auth: {
        provider: "qwen",
        cookie: interceptor.getCookieString(),
        bearer,
        userAgent,
      },
      pageUrl: chrome.page.url(),
    };
  } finally {
    // Don't close browser
  }
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

async function main() {
  const args = process.argv.slice(2);
  const attachMode = args.includes("--attach");
  const headless = args.includes("--headless");

  const onProgress = (msg: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);

  console.log("\n=== WebModel Gateway — Chrome Launcher ===\n");
  console.log("Options:");
  console.log("  --attach    : Attach to existing Chrome instead of launching new");
  console.log("  --headless  : Launch Chrome in headless mode\n");

  const provider = args[0] as "deepseek" | "qwen" | undefined;

  if (!provider || !["deepseek", "qwen"].includes(provider)) {
    console.log("Usage: npx tsx src/chrome/launcher.ts <deepseek|qwen> [--attach] [--headless]");
    console.log("\nExamples:");
    console.log("  npx tsx src/chrome/launcher.ts deepseek");
    console.log("  npx tsx src/chrome/launcher.ts qwen --attach");
    process.exit(1);
  }

  const result = provider === "deepseek"
    ? await captureDeepSeekLogin({ attachOnly: attachMode, headless, onProgress })
    : await captureQwenLogin({ attachOnly: attachMode, headless, onProgress });

  console.log("\n=== Login Captured ===");
  console.log(`Provider: ${result.provider}`);
  console.log(`Page URL: ${result.pageUrl}`);
  console.log(`User-Agent: ${result.auth.userAgent}`);
  console.log(`Cookie (${result.auth.cookie.split(";").length} cookies): ${result.auth.cookie.slice(0, 80)}...`);
  if (result.auth.bearer) {
    console.log(`Bearer: ${result.auth.bearer.slice(0, 20)}...`);
  }

  // Save to token store
  const { saveTokens } = await import("../auth/token-store.js");
  await saveTokens(result.auth);
  console.log("\nTokens saved to ~/.webmodel-gateway/tokens.json");

  await result.auth; // just to reference
}

main().catch((err) => {
  console.error("\n[ERROR]", err.message);
  process.exit(1);
});
