/**
 * WebModel Gateway — CLI Entry Point
 *
 * Usage:
 *   npx tsx src/index.ts <command>
 *
 * Commands:
 *   chrome <provider>  — Launch Chrome + capture login tokens
 *   gateway             — Start the OpenAI-compatible gateway on :3001
 *   status             — Check token status
 *   login <provider>   — Shortcut for chrome command
 */

import { parseArgs } from "node:util";

type Command = "chrome" | "gateway" | "status" | "login";

interface ParsedCli {
  command: Command | null;
  provider: "deepseek" | "qwen" | null;
  attach: boolean;
  headless: boolean;
}

function printHelp() {
  console.log(`
WebModel Gateway — Use DeepSeek & Qwen web models locally

Usage:
  npx tsx src/index.ts <command> [options]

Commands:
  chrome <provider>   Launch Chrome in debug mode and capture login tokens
                       provider: deepseek | qwen
  gateway             Start the OpenAI-compatible gateway on localhost:3001
  status              Check saved token status
  login <provider>    Alias for: chrome <provider>

Options:
  --attach            Attach to existing Chrome instead of launching new
  --headless          Run Chrome in headless mode

Examples:
  # First time: log in to DeepSeek
  npx tsx src/index.ts chrome deepseek

  # Log in to Qwen
  npx tsx src/index.ts chrome qwen

  # Use existing Chrome (must already be running with --remote-debugging-port=9222)
  npx tsx src/index.ts chrome deepseek --attach

  # Start the API gateway
  npx tsx src/index.ts gateway

  # Check saved tokens
  npx tsx src/index.ts status
`);
}

async function runChrome(provider: "deepseek" | "qwen", attach: boolean, headless: boolean) {
  const { captureDeepSeekLogin, captureQwenLogin } = await import("./chrome/launcher.js");

  const onProgress = (msg: string) =>
    console.log(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);

  console.log(`\n=== Launching Chrome for ${provider} ===\n`);

  const result = provider === "deepseek"
    ? await captureDeepSeekLogin({ attachOnly: attach, headless, onProgress })
    : await captureQwenLogin({ attachOnly: attach, headless, onProgress });

  console.log("\n=== Login Captured ===");
  console.log(`Provider  : ${result.provider}`);
  console.log(`Page URL  : ${result.pageUrl}`);
  console.log(`User-Agent: ${result.auth.userAgent}`);
  console.log(`Cookies   : ${result.auth.cookie.slice(0, 60)}...`);
  if (result.auth.bearer) {
    console.log(`Bearer    : ${result.auth.bearer.slice(0, 20)}...`);
  }

  const { saveTokens } = await import("./auth/token-store.js");
  await saveTokens(result.auth);
  console.log("\nTokens saved to ~/.webmodel-gateway/tokens.json");

  console.log("\nYou can now start the gateway:");
  console.log("  npx tsx src/index.ts gateway\n");
}

async function runGateway() {
  const { startGateway } = await import("./gateway/server.js");
  console.log("\n=== Starting WebModel Gateway on localhost:3001 ===\n");
  await startGateway();
}

async function runStatus() {
  const { loadTokens } = await import("./auth/token-store.js");
  const store = loadTokens();

  console.log("\n=== Token Status ===\n");
  console.log(`Token file: ~/.webmodel-gateway/tokens.json`);
  console.log(`Last updated: ${store.lastUpdated}\n`);

  for (const provider of ["deepseek", "qwen"] as const) {
    const token = store[provider];
    if (token) {
      const cookieCount = token.cookie.split(";").length;
      const expiry = token.expiresAt ? new Date(token.expiresAt).toISOString() : "unknown";
      console.log(`[${provider.toUpperCase()}] ✓ Saved`);
      console.log(`  Cookies : ${cookieCount} entries`);
      console.log(`  Bearer  : ${token.bearer ? token.bearer.slice(0, 15) + "..." : "none"}`);
      console.log(`  Expires : ${expiry}`);
    } else {
      console.log(`[${provider.toUpperCase()}] ✗ Not logged in`);
      console.log(`  Run: npx tsx src/index.ts chrome ${provider}`);
    }
    console.log();
  }
}

async function main() {
  const raw = process.argv.slice(2);

  // Handle bare provider as first arg
  const subcommand = raw[0];
  if (subcommand === "--help" || subcommand === "-h" || (!subcommand)) {
    printHelp();
    return;
  }

  // Detect command
  let command: Command | null = null;
  let provider: "deepseek" | "qwen" | null = null;
  let attach = false;
  let headless = false;

  const nonFlag = raw.filter((a) => !a.startsWith("--"));
  attach = raw.includes("--attach");
  headless = raw.includes("--headless");

  if (nonFlag[0] === "chrome" || nonFlag[0] === "login") {
    command = "chrome";
    provider = nonFlag[1] as "deepseek" | "qwen" | undefined ?? null;
  } else if (nonFlag[0] === "gateway") {
    command = "gateway";
  } else if (nonFlag[0] === "status") {
    command = "status";
  } else if (nonFlag[0] === "deepseek" || nonFlag[0] === "qwen") {
    // Bare provider name means "chrome <provider>"
    command = "chrome";
    provider = nonFlag[0] as "deepseek" | "qwen";
  }

  if (!command) {
    printHelp();
    process.exit(1);
  }

  if (command === "chrome" && !provider) {
    console.error("Error: specify provider: deepseek or qwen");
    console.error("  npx tsx src/index.ts chrome <deepseek|qwen>\n");
    process.exit(1);
  }

  switch (command) {
    case "chrome":
      await runChrome(provider!, attach, headless);
      break;
    case "gateway":
      await runGateway();
      break;
    case "status":
      await runStatus();
      break;
  }
}

main().catch((err) => {
  console.error("\n[ERROR]", err.message);
  process.exit(1);
});
