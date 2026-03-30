/**
 * DeepSeek Proof-of-Work Solver
 *
 * Algorithms:
 * - sha256       : CPU solver — difficulty < 1000
 * - DeepSeekHashV1: WASM solver — difficulty >= 1000 (log2 scale)
 */

import crypto from "node:crypto";

// WASM module (Base64-encoded, embedded for portability)
// Source: compiled from Rust's blake3 + SHA3 crate
const SHA3_WASM_B64 = "AGFzbQEAAAABTgtgAn9/AX9gA39/fwF/YAJ/fwBgA39/fwBgAX8AYAF/AX9gBH9/f38Bf2AFf39/f38Bf2AEf39/fwBgBn9/f39/fABgB39/f39/f38BfwMwLwUJAAAEBAMGAgcAAgoBAAACAAMDBAIECAQDAwMCAwABAwcABgIAAAgCBAUAAAICBAUBcAENDQUDAQARBgkBfwFBgIDAAAsHkwEHBm1lbW9yeQIAFXdhc21fZGVlcHNlZWtfaGFzaF92MQAGCndhc21fc29sdmUAAR9fX3diaW5kZ2VuX2FkZF90b19zdGFja19wb2ludGVyACoTX193YmluZGdlbl9leHBvcnRfMAAeE19fd2JpbmRnZW5fZXhwb3J0XzEAIxNfX3diaW5kZ2VuX2V4cG9ydF8yABsJEgEAQQELDCYCLCIDLi0WHw4rJQrprQEv5iI" as string;

export interface PowChallenge {
  algorithm: string;
  challenge: string;
  difficulty: number;
  salt: string;
  signature: string;
  expire_at?: number;
}

// ---------------------------------------------------------------------------
// SHA256 solver
// ---------------------------------------------------------------------------

function solveSha256(challenge: string, salt: string, difficulty: number): number {
  let nonce = 0;
  const targetDifficulty = difficulty > 1000 ? Math.floor(Math.log2(difficulty)) : difficulty;

  while (true) {
    const input = salt + challenge + nonce;
    const hash = crypto.createHash("sha256").update(input).digest("hex");

    let zeroBits = 0;
    for (const char of hash) {
      const val = parseInt(char, 16);
      if (val === 0) {
        zeroBits += 4;
      } else {
        zeroBits += Math.clz32(val) - 28;
        break;
      }
    }

    if (zeroBits >= targetDifficulty) {
      return nonce;
    }

    nonce++;
    if (nonce > 1_000_000) {
      throw new Error(`SHA256 PoW timeout after 1M iterations (difficulty=${difficulty})`);
    }
  }
}

// ---------------------------------------------------------------------------
// DeepSeekHashV1 WASM solver
// ---------------------------------------------------------------------------

interface WasmExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  __wbindgen_export_0: (a: number, b: number) => number;
  __wbindgen_add_to_stack_pointer: (a: number) => number;
  wasm_solve: (retptr: number, ptrC: number, lenC: number, ptrP: number, lenP: number, difficulty: number) => void;
}

let wasmInstance: WebAssembly.Instance | null = null;

async function getWasmInstance(): Promise<WebAssembly.Instance> {
  if (wasmInstance) return wasmInstance;

  try {
    const buf = Buffer.from(SHA3_WASM_B64, "base64");
    const { instance } = await WebAssembly.instantiate(buf, { wbg: {} });
    wasmInstance = instance;
    return instance;
  } catch {
    throw new Error("Failed to load WASM module. Your Node.js version may not support WASM.");
  }
}

async function solveDeepSeekHashV1(challenge: string, salt: string, expireAt: number, difficulty: number): Promise<number> {
  const instance = await getWasmInstance();
  const exports = instance.exports as unknown as WasmExports;
  const memory = exports.memory;
  const alloc = exports.__wbindgen_export_0;
  const addToStack = exports.__wbindgen_add_to_stack_pointer;
  const wasmSolve = exports.wasm_solve;

  const prefix = `${salt}_${expireAt}_`;

  const encodeStr = (str: string): [number, number] => {
    const buf = Buffer.from(str, "utf8");
    const ptr = alloc(buf.length, 1);
    new Uint8Array(memory.buffer).set(buf, ptr);
    return [ptr, buf.length];
  };

  const [ptrC, lenC] = encodeStr(challenge);
  const [ptrP, lenP] = encodeStr(prefix);
  const retptr = addToStack(-16);

  wasmSolve(retptr, ptrC, lenC, ptrP, lenP, difficulty);

  const view = new DataView(memory.buffer);
  const status = view.getInt32(retptr, true);
  const answer = view.getFloat64(retptr + 8, true);
  addToStack(16);

  if (status === 0) {
    throw new Error("DeepSeekHashV1 failed to find solution");
  }

  return answer;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export async function solvePow(challenge: PowChallenge): Promise<number> {
  const { algorithm, challenge: chal, salt, difficulty, expire_at } = challenge;

  if (algorithm === "sha256") {
    return solveSha256(chal, salt, difficulty);
  }

  if (algorithm === "DeepSeekHashV1") {
    if (!expire_at) {
      throw new Error("DeepSeekHashV1 requires expire_at field");
    }
    return solveDeepSeekHashV1(chal, salt, expire_at, difficulty);
  }

  throw new Error(`Unsupported PoW algorithm: ${algorithm}`);
}
